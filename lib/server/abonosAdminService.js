/**
 * Servicio server-only (Firebase Admin SDK) para validación y rechazo atómico
 * de abonos en cargos y clases asignadas.
 * Nunca debe importarse desde componentes del navegador.
 */

import { FieldValue } from 'firebase-admin/firestore';
import { roundMoney } from '../finance/cargoPaymentUtils.js';
import { sanitizeString } from './inputValidation.js';
import { HttpError } from './memberLookupAdmin.js';

/**
 * Valida o rechaza un abono de cargo dentro de una transacción atómica de Firestore.
 * Garantiza idempotencia, prevención de doble conteo y trazabilidad de actor.
 */
export async function validateOrRejectCargoAbonoAdmin(
  { userId, userType, cargoId, abonoId, action, reason = '', actor },
  dbSvc
) {
  const userCollection = userType === 'atleta' ? 'atletas' : 'clientes';
  const cargoRef = dbSvc.collection(userCollection).doc(userId).collection('cargos').doc(cargoId);

  return dbSvc.runTransaction(async (tx) => {
    const snap = await tx.get(cargoRef);
    if (!snap.exists) {
      throw new HttpError(404, 'Cargo no encontrado');
    }

    const data = snap.data() || {};
    if (data.estatus === 'cancelado') {
      throw new HttpError(409, 'No se puede procesar un abono de un cargo cancelado');
    }

    const abonos = Array.isArray(data.abonosReportados) ? data.abonosReportados : [];
    const targetIdx = abonos.findIndex((a) => String(a?.id || '') === String(abonoId));
    if (targetIdx === -1) {
      throw new HttpError(404, 'Abono no encontrado');
    }

    const target = abonos[targetIdx];
    const currentState = target.estado || 'pendiente';

    // Idempotencia y protección contra transiciones conflictivas
    if (action === 'validate') {
      if (currentState === 'validado') {
        return {
          success: true,
          idempotent: true,
          isPaid: Boolean(data.isPaid),
          totalValidado: roundMoney(data.totalValidado || 0),
          estatus: data.estatus || 'pendiente',
        };
      }
      if (currentState === 'rechazado') {
        throw new HttpError(409, 'El abono ya fue rechazado previamente');
      }
      if (currentState !== 'pendiente') {
        throw new HttpError(409, 'El estado actual del abono no permite validarlo');
      }
    } else if (action === 'reject') {
      if (currentState === 'rechazado') {
        return {
          success: true,
          idempotent: true,
          isPaid: Boolean(data.isPaid),
          totalValidado: roundMoney(data.totalValidado || 0),
          estatus: data.estatus || 'pendiente',
        };
      }
      if (currentState === 'validado') {
        throw new HttpError(409, 'El abono ya fue validado y no puede rechazarse');
      }
      if (currentState !== 'pendiente') {
        throw new HttpError(409, 'El estado actual del abono no permite rechazarlo');
      }
    }

    const nowIso = new Date().toISOString();
    const actorUid = actor?.uid || null;
    const actorName = actor?.nombre || actor?.email || 'Administrador';
    const cleanReason = sanitizeString(reason, 500);

    const nuevosAbonos = abonos.map((a, idx) => {
      if (idx !== targetIdx) return a;
      if (action === 'validate') {
        return {
          ...a,
          estado: 'validado',
          fechaValidacion: nowIso,
          validadoPorUid: actorUid,
          validadoPorNombre: actorName,
        };
      }
      return {
        ...a,
        estado: 'rechazado',
        razon: cleanReason,
        fechaRechazo: nowIso,
        rechazadoPorUid: actorUid,
        rechazadoPorNombre: actorName,
      };
    });

    // Recálculo limpio desde el arreglo completo (imposible duplicar montos)
    const totalValidado = roundMoney(
      nuevosAbonos
        .filter((a) => a?.estado === 'validado')
        .reduce((acc, a) => acc + roundMoney(a?.monto || 0), 0)
    );
    const totalPendiente = roundMoney(
      nuevosAbonos
        .filter((a) => a?.estado === 'pendiente')
        .reduce((acc, a) => acc + roundMoney(a?.monto || 0), 0)
    );
    const totalReportado = roundMoney(totalValidado + totalPendiente);

    const monto = roundMoney(data.monto || 0);
    const isPaid = monto > 0 && totalValidado >= monto;
    const hayPendientes = nuevosAbonos.some((a) => a?.estado === 'pendiente');

    let estatus = 'pendiente';
    if (isPaid) estatus = 'pagado';
    else if (totalValidado > 0) estatus = 'parcial';

    const updates = {
      abonosReportados: nuevosAbonos,
      totalValidado,
      totalReportado,
      montoPagado: totalValidado,
      estatus,
      isPaid,
      paymentPendingValidation: hayPendientes,
      updatedAt: FieldValue.serverTimestamp(),
      updatedByUid: actorUid,
    };

    if (isPaid && !data.fechaPago) {
      updates.fechaPago = FieldValue.serverTimestamp();
    }

    tx.update(cargoRef, updates);

    return {
      success: true,
      isPaid,
      totalValidado,
      estatus,
    };
  });
}

/**
 * Valida o rechaza un abono de clase asignada dentro de una transacción atómica de Firestore.
 * Todas las lecturas (asignación y clase) ocurren antes de cualquier escritura.
 */
export async function validateOrRejectClaseAbonoAdmin(
  { userId, userType, assignmentId, abonoId, action, reason = '', actor },
  dbSvc
) {
  const userCollection = userType === 'atleta' ? 'atletas' : 'clientes';
  const assignmentRef = dbSvc
    .collection(userCollection)
    .doc(userId)
    .collection('clasesAsignadas')
    .doc(assignmentId);

  return dbSvc.runTransaction(async (tx) => {
    const snap = await tx.get(assignmentRef);
    if (!snap.exists) {
      throw new HttpError(404, 'Actividad no encontrada');
    }

    const data = snap.data() || {};
    let precio = Number(data.precio || data.price || 0);
    if (precio <= 0 && data.idClase) {
      const classSnap = await tx.get(dbSvc.collection('clases').doc(String(data.idClase)));
      if (classSnap.exists) {
        precio = Number(classSnap.data()?.precio || 0);
      }
    }

    const abonos = Array.isArray(data.abonosReportados) ? data.abonosReportados : [];
    const targetIdx = abonos.findIndex((a) => String(a?.id || '') === String(abonoId));
    if (targetIdx === -1) {
      throw new HttpError(404, 'Abono no encontrado');
    }

    const target = abonos[targetIdx];
    const currentState = target.estado || 'pendiente';

    if (action === 'validate') {
      if (currentState === 'validado') {
        return {
          success: true,
          idempotent: true,
          isPaid: Boolean(data.isPaid),
          totalValidado: roundMoney(data.totalValidado || 0),
        };
      }
      if (currentState === 'rechazado') {
        throw new HttpError(409, 'El abono ya fue rechazado previamente');
      }
      if (currentState !== 'pendiente') {
        throw new HttpError(409, 'El estado actual del abono no permite validarlo');
      }
    } else if (action === 'reject') {
      if (currentState === 'rechazado') {
        return {
          success: true,
          idempotent: true,
          isPaid: Boolean(data.isPaid),
          totalValidado: roundMoney(data.totalValidado || 0),
        };
      }
      if (currentState === 'validado') {
        throw new HttpError(409, 'El abono ya fue validado y no puede rechazarse');
      }
      if (currentState !== 'pendiente') {
        throw new HttpError(409, 'El estado actual del abono no permite rechazarlo');
      }
    }

    const nowIso = new Date().toISOString();
    const actorUid = actor?.uid || null;
    const actorName = actor?.nombre || actor?.email || 'Administrador';
    const cleanReason = sanitizeString(reason, 500);

    const nuevosAbonos = abonos.map((a, idx) => {
      if (idx !== targetIdx) return a;
      if (action === 'validate') {
        return {
          ...a,
          estado: 'validado',
          fechaValidacion: nowIso,
          validadoPorUid: actorUid,
          validadoPorNombre: actorName,
        };
      }
      return {
        ...a,
        estado: 'rechazado',
        motivoRechazo: cleanReason,
        fechaRechazo: nowIso,
        rechazadoPorUid: actorUid,
        rechazadoPorNombre: actorName,
      };
    });

    const totalValidado = roundMoney(
      nuevosAbonos
        .filter((a) => a?.estado === 'validado')
        .reduce((acc, a) => acc + roundMoney(a?.monto || 0), 0)
    );
    const totalPendiente = roundMoney(
      nuevosAbonos
        .filter((a) => a?.estado === 'pendiente')
        .reduce((acc, a) => acc + roundMoney(a?.monto || 0), 0)
    );
    const totalReportado = roundMoney(totalValidado + totalPendiente);
    const isPaid = precio > 0 ? totalValidado >= roundMoney(precio) : false;

    tx.update(assignmentRef, {
      abonosReportados: nuevosAbonos,
      totalValidado,
      totalReportado,
      isPaid,
      paymentPendingValidation: nuevosAbonos.some((a) => a?.estado === 'pendiente'),
      updatedAt: FieldValue.serverTimestamp(),
      updatedByUid: actorUid,
    });

    return {
      success: true,
      isPaid,
      totalValidado,
    };
  });
}
