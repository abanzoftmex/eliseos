/**
 * Servicio server-only (Firebase Admin SDK) para endpoints de reportes/catálogos
 * de integración: cuentas-por-cobrar, planes, productos y ventas.
 * Nunca debe importarse desde componentes del navegador.
 */

import { roundMoney } from '../finance/cargoPaymentUtils.js';
import { isSafeDocId, sanitizeString } from './inputValidation.js';
import {
  ALLOWED_MEMBER_COLLECTIONS,
  HttpError,
  clampPositiveInt,
  resolveMemberAdmin,
  serializeFirestoreValue,
} from './memberLookupAdmin.js';

const TIPO_PLAN_MAP = {
  'clase grupal': 'grupal',
  'entrenamiento personalizado': 'personalizado',
  'sesión de rehabilitación/masaje': 'sesion',
  grupal: 'grupal',
  personalizado: 'personalizado',
  sesion: 'sesion',
};

function parseQueryDateStrict(raw, fieldName) {
  if (!raw) return null;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new HttpError(400, `Parámetro ${fieldName} inválido.`);
  }
  const trimmed = raw.trim();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    const dt = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
    if (
      Number.isNaN(dt.getTime()) ||
      dt.getUTCFullYear() !== y ||
      dt.getUTCMonth() !== m - 1 ||
      dt.getUTCDate() !== d
    ) {
      throw new HttpError(400, `Fecha inválida en ${fieldName}.`);
    }
    return dt;
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) {
    throw new HttpError(400, `Fecha inválida en ${fieldName}.`);
  }
  return dt;
}

export function validateDateRangeQuery({ startDate, endDate } = {}) {
  const start = parseQueryDateStrict(startDate, 'startDate');
  const end = parseQueryDateStrict(endDate, 'endDate');
  if (end) {
    end.setUTCHours(23, 59, 59, 999);
  }
  if (start && end && start > end) {
    throw new HttpError(400, 'startDate no puede ser posterior a endDate.');
  }
  return { start, end };
}

function toDateSafe(val) {
  if (!val) return new Date();
  if (typeof val?.toDate === 'function') return val.toDate();
  if (val instanceof Date) return val;
  const parsed = new Date(val);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Cuentas por cobrar (paquetes asignados con saldo pendiente, excluyendo cancelados).
 */
export async function getCuentasPorCobrarAdmin({ clienteId } = {}, dbSvc) {
  let cleanClienteId = null;
  if (clienteId !== undefined && clienteId !== null && String(clienteId).trim() !== '') {
    if (!isSafeDocId(clienteId)) {
      throw new HttpError(400, 'clienteId inválido.');
    }
    cleanClienteId = String(clienteId).trim();
  }

  const cuentasExpandidas = [];
  const usuariosCache = new Map();

  const loadMemberSummary = async (userCollection, userId) => {
    const cacheKey = `${userCollection}_${userId}`;
    if (!usuariosCache.has(cacheKey)) {
      const snap = await dbSvc.collection(userCollection).doc(userId).get();
      if (snap.exists) {
        const u = snap.data() || {};
        usuariosCache.set(cacheKey, {
          id: userId,
          nombre: `${u.nombre || ''} ${u.apellidoPaterno || ''} ${u.apellidoMaterno || ''}`.trim() || u.nombre || 'Sin nombre',
          email: u.email || null,
        });
      } else {
        usuariosCache.set(cacheKey, {
          id: userId,
          nombre: 'Usuario no encontrado',
          email: null,
        });
      }
    }
    return usuariosCache.get(cacheKey);
  };

  let entries = [];
  if (cleanClienteId) {
    const member = await resolveMemberAdmin(cleanClienteId, dbSvc);
    if (member) {
      const snap = await dbSvc
        .collection(member.collectionName)
        .doc(member.userId)
        .collection('paquetesAsignados')
        .get();
      entries = snap.docs.map((d) => ({
        doc: d,
        userId: member.userId,
        userCollection: member.collectionName,
      }));
    }
  } else {
    const snap = await dbSvc.collectionGroup('paquetesAsignados').get();
    for (const d of snap.docs) {
      const userRef = d.ref?.parent?.parent;
      const userCollection = userRef?.parent?.id;
      if (!userRef || !ALLOWED_MEMBER_COLLECTIONS.has(userCollection)) continue;
      entries.push({ doc: d, userId: userRef.id, userCollection });
    }
  }

  const now = new Date();
  for (const { doc: paqueteDoc, userId, userCollection } of entries) {
    const data = paqueteDoc.data() || {};
    if (data.status === 'cancelled') continue;

    const precioTotal = roundMoney(data.precioFinal ?? data.precio ?? data.precioOriginal ?? 0);
    const montoPagado = roundMoney(data.montoPagado !== undefined ? Number(data.montoPagado) : 0);
    const saldoPendiente = Math.max(0, roundMoney(precioTotal - montoPagado));

    if (saldoPendiente <= 0) continue;

    const userData = await loadMemberSummary(userCollection, userId);
    const fechaAsignacion = toDateSafe(data.fechaAsignacion);
    const fechaFormateada = fechaAsignacion.toISOString().split('T')[0];
    const diasDesdeAsignacion = Math.floor((now - fechaAsignacion) / (1000 * 60 * 60 * 24));
    const diasVencido = Math.max(0, diasDesdeAsignacion - 30);

    cuentasExpandidas.push({
      id: `${userId}_${paqueteDoc.id}`,
      clienteId: userId,
      clienteNombre: userData.nombre,
      clienteEmail: userData.email,
      paqueteId: paqueteDoc.id,
      paqueteNombre: data.nombre || 'Sin nombre',
      fechaVenta: fechaFormateada,
      totalVenta: precioTotal,
      pagado: montoPagado,
      saldo: saldoPendiente,
      diasVencido,
      status: data.status || 'active',
      tipo: data.tipo || null,
    });
  }

  cuentasExpandidas.sort((a, b) => b.saldo - a.saldo);

  const totalPorCobrar = roundMoney(cuentasExpandidas.reduce((sum, c) => sum + c.totalVenta, 0));
  const totalCobrado = roundMoney(cuentasExpandidas.reduce((sum, c) => sum + c.pagado, 0));
  const saldoPendiente = roundMoney(cuentasExpandidas.reduce((sum, c) => sum + c.saldo, 0));

  return {
    cuentas: cuentasExpandidas,
    totales: { totalPorCobrar, totalCobrado, saldoPendiente },
    filtros: { clienteId: cleanClienteId },
  };
}

/**
 * Ventas POS expandidas por item (compartido por `/api/ventas` y `/api/ventas/general`).
 */
export async function getVentasExpandedAdmin(filters = {}, dbSvc) {
  const { start, end } = validateDateRangeQuery({
    startDate: filters.startDate,
    endDate: filters.endDate,
  });

  const validateOptionalId = (val, name) => {
    if (val === undefined || val === null || String(val).trim() === '') return null;
    if (!isSafeDocId(val)) throw new HttpError(400, `${name} inválido.`);
    return String(val).trim();
  };

  const clienteId = validateOptionalId(filters.clienteId, 'clienteId');
  const productoId = validateOptionalId(filters.productoId, 'productoId');
  const planId = validateOptionalId(filters.planId, 'planId');
  const tipoProducto = filters.tipoProducto ? sanitizeString(filters.tipoProducto, 80) : null;
  const tipoPlan = filters.tipoPlan ? sanitizeString(filters.tipoPlan, 80) : null;
  const limitValue = filters.limit !== undefined ? clampPositiveInt(filters.limit, 1000, 1, 1000) : null;

  let docs;
  try {
    const snap = await dbSvc.collection('ventas').orderBy('createdAt', 'desc').get();
    docs = snap.docs;
  } catch {
    const snap = await dbSvc.collection('ventas').get();
    docs = snap.docs.sort(
      (a, b) => toDateSafe(b.data()?.createdAt || b.data()?.date) - toDateSafe(a.data()?.createdAt || a.data()?.date)
    );
  }

  let ventasExpandidas = [];
  for (const d of docs) {
    const data = d.data() || {};
    const ventaDate = toDateSafe(data.createdAt || data.date);
    const fechaFormateada = ventaDate.toISOString().split('T')[0];

    const clienteNombre = data.client
      ? `${data.client.nombre || ''} ${data.client.apellidoPaterno || ''} ${data.client.apellidoMaterno || ''}`.trim() ||
        'Venta de Mostrador'
      : 'Venta de Mostrador';

    const isPending = data.paymentMethod === 'paga_despues' && data.isPaid === false;
    const estado = typeof data.estatus === 'string' ? data.estatus : isPending ? 'pendiente' : 'pagado';
    const pagado = typeof data.isPaid === 'boolean' ? data.isPaid : estado === 'pagado';

    const items = Array.isArray(data.items) ? data.items : [];
    items.forEach((item, index) => {
      const cantidad = Number(item?.quantity ?? item?.cantidad ?? 1) || 1;
      const precioUnitario = roundMoney(item?.price ?? item?.precio ?? 0);
      const total = roundMoney(precioUnitario * cantidad);

      ventasExpandidas.push({
        id: `${d.id}_${index}`,
        ventaId: d.id,
        fecha: fechaFormateada,
        clienteNombre,
        clienteId: data.client?.id || null,
        productoNombre: item?.name || item?.nombre || 'Sin nombre',
        productoId: item?.id || null,
        tipoProducto: item?.tipo || 'Sin categoría',
        cantidad,
        precioUnitario,
        total,
        estado,
        pagado,
        sucursalId: data.sucursalId || null,
        transactionExternalId: data.transactionExternalId || null,
        _ventaDate: ventaDate,
      });
    });
  }

  if (start || end) {
    ventasExpandidas = ventasExpandidas.filter((v) => {
      if (start && v._ventaDate < start) return false;
      if (end && v._ventaDate > end) return false;
      return true;
    });
  }
  if (clienteId) {
    ventasExpandidas = ventasExpandidas.filter((v) => v.clienteId === clienteId);
  }
  if (productoId) {
    ventasExpandidas = ventasExpandidas.filter((v) => v.productoId === productoId);
  }
  if (tipoProducto) {
    ventasExpandidas = ventasExpandidas.filter(
      (v) => String(v.tipoProducto || '').toLowerCase() === tipoProducto.toLowerCase()
    );
  }
  if (planId) {
    ventasExpandidas = ventasExpandidas.filter((v) => v.productoId === planId);
  }
  if (tipoPlan) {
    ventasExpandidas = ventasExpandidas.filter(
      (v) => String(v.tipoPlan || '').toLowerCase() === tipoPlan.toLowerCase()
    );
  }

  const ventasFinal = limitValue ? ventasExpandidas.slice(0, limitValue) : ventasExpandidas;
  const totalVentas = roundMoney(ventasFinal.reduce((sum, v) => sum + v.total, 0));
  const cantidadVentas = ventasFinal.length;
  const promedioVenta = cantidadVentas > 0 ? roundMoney(totalVentas / cantidadVentas) : 0;

  const cleaned = ventasFinal.map(({ _ventaDate, ...rest }) => rest);

  return {
    ventas: cleaned,
    totales: { totalVentas, cantidadVentas, promedioVenta },
    filtros: {
      startDate: filters.startDate || null,
      endDate: filters.endDate || null,
      clienteId,
      productoId,
      tipoProducto,
      planId,
      tipoPlan,
      ...(limitValue ? { limit: limitValue } : {}),
    },
  };
}

/**
 * Ventas/asignaciones de planes y paquetes (`/api/ventas/planes`).
 */
export async function getVentasPlanesAdmin(filters = {}, dbSvc) {
  const { start, end } = validateDateRangeQuery({
    startDate: filters.startDate,
    endDate: filters.endDate,
  });

  const validateOptionalId = (val, name) => {
    if (val === undefined || val === null || String(val).trim() === '') return null;
    if (!isSafeDocId(val)) throw new HttpError(400, `${name} inválido.`);
    return String(val).trim();
  };

  const clienteId = validateOptionalId(filters.clienteId, 'clienteId');
  const planId = validateOptionalId(filters.planId, 'planId');
  const tipoPlan = filters.tipoPlan ? sanitizeString(filters.tipoPlan, 80) : null;
  const limitValue = clampPositiveInt(filters.limit, 1000, 1, 1000);

  const usuariosCache = new Map();
  const loadMemberSummary = async (userCollection, userId) => {
    const cacheKey = `${userCollection}_${userId}`;
    if (!usuariosCache.has(cacheKey)) {
      const snap = await dbSvc.collection(userCollection).doc(userId).get();
      if (snap.exists) {
        const u = snap.data() || {};
        usuariosCache.set(cacheKey, {
          id: userId,
          nombre: `${u.nombre || ''} ${u.apellidoPaterno || ''} ${u.apellidoMaterno || ''}`.trim() || u.nombre || 'Sin nombre',
          collection: userCollection,
          plataformaFitness: u.plataformaFitness || null,
        });
      } else {
        usuariosCache.set(cacheKey, {
          id: userId,
          nombre: 'Usuario no encontrado',
          collection: userCollection,
          plataformaFitness: null,
        });
      }
    }
    return usuariosCache.get(cacheKey);
  };

  let entries = [];
  if (clienteId) {
    const member = await resolveMemberAdmin(clienteId, dbSvc);
    if (member) {
      const snap = await dbSvc
        .collection(member.collectionName)
        .doc(member.userId)
        .collection('paquetesAsignados')
        .get();
      entries = snap.docs.map((d) => ({
        doc: d,
        userId: member.userId,
        userCollection: member.collectionName,
      }));
    }
  } else {
    const snap = await dbSvc.collectionGroup('paquetesAsignados').get();
    for (const d of snap.docs) {
      const userRef = d.ref?.parent?.parent;
      const userCollection = userRef?.parent?.id;
      if (!userRef || !ALLOWED_MEMBER_COLLECTIONS.has(userCollection)) continue;
      entries.push({ doc: d, userId: userRef.id, userCollection });
    }
  }

  let ventasPlanes = [];
  for (const { doc: docSnap, userId, userCollection } of entries) {
    const data = docSnap.data() || {};
    const fechaAsignacion = toDateSafe(data.fechaAsignacion);
    const fechaFormateada = fechaAsignacion.toISOString().split('T')[0];
    const userData = await loadMemberSummary(userCollection, userId);

    const precioTotal = roundMoney(data.precioFinal ?? data.precio ?? data.precioOriginal ?? 0);
    const montoPagado = roundMoney(data.montoPagado !== undefined ? Number(data.montoPagado) : 0);
    const saldoPendiente = Math.max(0, roundMoney(precioTotal - montoPagado));
    const estaPagado = precioTotal > 0 ? montoPagado >= precioTotal : true;
    const estado = estaPagado ? 'pagado' : montoPagado > 0 ? 'parcial' : 'pendiente';

    ventasPlanes.push({
      id: docSnap.id,
      fecha: fechaFormateada,
      clienteNombre: userData.nombre,
      clienteId: userData.id,
      clientePlataforma: userData.plataformaFitness,
      productoNombre: data.nombre || 'Plan sin nombre',
      productoId: data.idPaquete || docSnap.id,
      tipoProducto: data.tipo || 'Plan',
      cantidad: 1,
      precioUnitario: precioTotal,
      total: precioTotal,
      montoPagado,
      saldo: saldoPendiente,
      estado,
      pagado: estaPagado,
      sucursalId: data.sucursalId || null,
      transactionExternalId: data.transactionExternalId || null,
      status: data.status || 'active',
      _fechaAsignacion: fechaAsignacion,
    });
  }

  if (start || end) {
    ventasPlanes = ventasPlanes.filter((v) => {
      if (start && v._fechaAsignacion < start) return false;
      if (end && v._fechaAsignacion > end) return false;
      return true;
    });
  }
  if (planId) {
    ventasPlanes = ventasPlanes.filter((v) => v.productoId === planId);
  }
  if (tipoPlan) {
    const tipoPlanNormalizado = TIPO_PLAN_MAP[tipoPlan.toLowerCase()] || tipoPlan.toLowerCase();
    ventasPlanes = ventasPlanes.filter((v) => {
      const tp = String(v.tipoProducto || '').toLowerCase();
      return tp === tipoPlanNormalizado || tp === tipoPlan.toLowerCase();
    });
  }

  const ventasLimitadas = ventasPlanes.slice(0, limitValue);
  const totalVentas = roundMoney(ventasLimitadas.reduce((sum, v) => sum + v.total, 0));
  const cantidadVentas = ventasLimitadas.length;
  const promedioVenta = cantidadVentas > 0 ? roundMoney(totalVentas / cantidadVentas) : 0;

  const cleaned = ventasLimitadas.map(({ _fechaAsignacion, ...rest }) => rest);

  return {
    ventas: cleaned,
    totales: { totalVentas, cantidadVentas, promedioVenta },
    filtros: {
      startDate: filters.startDate || null,
      endDate: filters.endDate || null,
      clienteId,
      planId,
      tipoPlan,
      limit: limitValue,
    },
  };
}

export async function listPlanesIntegrationAdmin(dbSvc) {
  const snapshot = await dbSvc.collection('packages').get();
  const planes = snapshot.docs.map((d) => {
    const data = d.data() || {};
    const validityDays = data.validityDays ?? null;
    return {
      id: d.id,
      nombre: data.nombre || data.name || '',
      descripcion: data.descripcion || data.description || '',
      tipo: data.tipo || 'grupal',
      precio: roundMoney(data.precio ?? data.price ?? 0),
      sesiones: Number(data.sesiones ?? data.sessions ?? data.numeroServicios ?? 0) || 0,
      validityDays,
      duracion: data.duracion || (validityDays ? `${validityDays} días` : 'Sin vencimiento'),
      imageUrl: data.imageUrl || null,
      isActive: data.isActive !== false,
      createdAt: serializeFirestoreValue(data.createdAt) || null,
      updatedAt: serializeFirestoreValue(data.updatedAt) || null,
    };
  });

  planes.sort((a, b) => a.nombre.toLowerCase().localeCompare(b.nombre.toLowerCase()));
  return planes;
}

export async function listProductosIntegrationAdmin(dbSvc) {
  const snapshot = await dbSvc.collection('productos').get();
  const productos = snapshot.docs.map((d) => {
    const data = d.data() || {};
    return {
      id: d.id,
      nombre: data.name || data.nombre || '',
      descripcion: data.descripcion || data.description || '',
      tipo: data.tipo || '',
      precio: Math.max(0, roundMoney(data.precio ?? data.price ?? 0)),
      inventarioInicial: Math.max(0, Number(data.inventarioInicial || 0) || 0),
      inventarioActual: Math.max(0, Number(data.inventarioActual || 0) || 0),
      imageUrl: data.imageUrl || null,
      sucursalId: data.sucursalId || null,
      isActive: data.isActive !== false,
      createdAt: serializeFirestoreValue(data.createdAt) || null,
      updatedAt: serializeFirestoreValue(data.updatedAt) || null,
    };
  });

  productos.sort((a, b) => a.nombre.toLowerCase().localeCompare(b.nombre.toLowerCase()));
  return productos;
}

export async function listProductoTiposIntegrationAdmin(dbSvc) {
  const snapshot = await dbSvc.collection('productos').get();
  const tiposSet = new Set();
  for (const d of snapshot.docs) {
    const data = d.data() || {};
    tiposSet.add(data.tipo || 'Sin categoría');
  }
  return Array.from(tiposSet).sort((a, b) => a.localeCompare(b));
}
