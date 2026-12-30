/**
 * Servicio server-only (Firebase Admin SDK) para catálogo y asignaciones de paquetes.
 * Reemplaza el uso de `lib/firebase/packagesService.js` (Client SDK) en APIs del servidor.
 * Nunca debe importarse desde componentes del navegador.
 */

import { FieldValue } from 'firebase-admin/firestore';
import { isSafeDocId, sanitizeString } from './inputValidation.js';
import {
  ALLOWED_MEMBER_COLLECTIONS,
  HttpError,
  clampPositiveInt,
  resolveMemberAdmin,
  serializeFirestoreValue,
} from './memberLookupAdmin.js';

const FORBIDDEN_PACKAGE_UPDATE_FIELDS = new Set([
  'montoPagado',
  'precioOriginal',
  'precioFinal',
  'precioTotal',
  'status',
  'activo',
  'sessionsTaken',
  'idPaquete',
  'numeroServicios',
  'userId',
  'id',
  'createdAt',
  'isMaster',
  'rol',
  'permissions',
]);

/**
 * Parsea y valida estrictamente el descuento de un paquete asignado.
 * Acepta null/'' para quitar descuento; valida 0 <= percentage <= 100.
 */
export function parseDiscountInputStrict(discountInput, packageData = null) {
  if (discountInput === null || discountInput === undefined || discountInput === '') {
    return null;
  }

  let parsed = null;

  if (typeof discountInput === 'object' && !Array.isArray(discountInput)) {
    parsed = { ...discountInput };
  } else if (typeof discountInput === 'number') {
    if (!Number.isFinite(discountInput)) {
      throw new HttpError(400, 'El porcentaje de descuento es inválido.');
    }
    parsed = { name: `${discountInput}%`, percentage: discountInput };
  } else if (typeof discountInput === 'string') {
    const trimmed = discountInput.trim();
    if (!trimmed) return null;

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new HttpError(400, 'Formato JSON de descuento inválido.');
      }
    }

    if (!parsed && !Number.isNaN(Number(trimmed))) {
      parsed = { name: `${trimmed}%`, percentage: Number(trimmed) };
    }

    if (!parsed) {
      if (packageData && Array.isArray(packageData.discounts)) {
        const found = packageData.discounts.find((d) => d?.name === trimmed);
        if (found) {
          parsed = { name: found.name, percentage: Number(found.percentage) };
        } else {
          parsed = { name: sanitizeString(trimmed, 120), percentage: 0 };
        }
      } else {
        parsed = { name: sanitizeString(trimmed, 120), percentage: 0 };
      }
    }
  } else {
    throw new HttpError(400, 'Formato de descuento no válido.');
  }

  if (!parsed || typeof parsed.percentage === 'undefined') {
    throw new HttpError(400, 'El descuento debe incluir un porcentaje válido.');
  }

  const pct = Number(parsed.percentage);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    throw new HttpError(400, 'El porcentaje de descuento debe estar entre 0 y 100.');
  }

  return {
    name: sanitizeString(parsed.name || `${pct}%`, 120),
    percentage: pct,
  };
}

function parseAssignmentDateStrict(rawDate) {
  if (rawDate instanceof Date) {
    if (Number.isNaN(rawDate.getTime())) {
      throw new HttpError(400, 'Fecha de asignación inválida.');
    }
    return rawDate;
  }
  if (typeof rawDate !== 'string' || !rawDate.trim()) {
    throw new HttpError(400, 'Fecha de asignación inválida.');
  }
  const trimmed = rawDate.trim();
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    const d = new Date(year, month - 1, day, 12, 0, 0);
    if (
      Number.isNaN(d.getTime()) ||
      d.getFullYear() !== year ||
      d.getMonth() !== month - 1 ||
      d.getDate() !== day
    ) {
      throw new HttpError(400, 'Fecha de asignación inválida.');
    }
    return d;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(400, 'Fecha de asignación inválida.');
  }
  return parsed;
}

export async function listPackagesAdmin(dbSvc) {
  const snapshot = await dbSvc.collection('packages').get();
  return snapshot.docs.map((d) => ({
    id: d.id,
    ...serializeFirestoreValue(d.data() || {}),
  }));
}

export async function getUserPackagesAdmin(userId, dbSvc) {
  const member = await resolveMemberAdmin(userId, dbSvc);
  if (!member) {
    throw new HttpError(404, 'Usuario no encontrado');
  }

  const { collectionName, userType, data: userData } = member;
  const { passwordHash: _ph, salt: _s, ...safeUserData } = userData;

  const user = {
    id: member.userId,
    name: `${userData.nombre || ''} ${userData.apellidoPaterno || ''} ${userData.apellidoMaterno || ''}`.trim(),
    email: userData.email || 'Sin email',
    telefono: userData.telefono || userData.telefonoContacto || 'Sin teléfono',
    ocupacion: userData.ocupacion || (userType === 'atleta' ? userData.deporte : 'Sin especificar'),
    foto: userData.foto || null,
    type: userType,
    ...serializeFirestoreValue(safeUserData),
  };

  let snap;
  try {
    snap = await dbSvc
      .collection(collectionName)
      .doc(member.userId)
      .collection('paquetesAsignados')
      .orderBy('fechaAsignacion', 'desc')
      .get();
  } catch {
    snap = await dbSvc
      .collection(collectionName)
      .doc(member.userId)
      .collection('paquetesAsignados')
      .get();
  }

  const packages = snap.docs
    .map((d) => ({
      id: d.id,
      ...serializeFirestoreValue(d.data() || {}),
    }))
    .sort((a, b) => String(b.fechaAsignacion || '').localeCompare(String(a.fechaAsignacion || '')));

  return { user, userType, packages };
}

export async function updateAssignedPackageAdmin(userId, assignmentId, rawBody, actor, dbSvc) {
  if (!isSafeDocId(userId) || !isSafeDocId(assignmentId)) {
    throw new HttpError(400, 'ID de usuario y paquete son requeridos y deben ser válidos');
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new HttpError(400, 'Cuerpo de solicitud inválido');
  }

  for (const key of Object.keys(rawBody)) {
    if (FORBIDDEN_PACKAGE_UPDATE_FIELDS.has(key)) {
      throw new HttpError(400, `El campo "${key}" no puede modificarse desde este endpoint.`);
    }
  }

  const hasFecha = rawBody.fechaAsignacion !== undefined && rawBody.fechaAsignacion !== '';
  const hasDescuento = rawBody.descuento !== undefined;

  if (!hasFecha && !hasDescuento) {
    throw new HttpError(400, 'No hay datos válidos para actualizar');
  }

  const parsedFecha = hasFecha ? parseAssignmentDateStrict(rawBody.fechaAsignacion) : null;

  const member = await resolveMemberAdmin(userId.trim(), dbSvc);
  if (!member) {
    throw new HttpError(404, 'Usuario no encontrado');
  }

  const assignmentRef = dbSvc
    .collection(member.collectionName)
    .doc(member.userId)
    .collection('paquetesAsignados')
    .doc(assignmentId.trim());

  await dbSvc.runTransaction(async (tx) => {
    const snap = await tx.get(assignmentRef);
    if (!snap.exists) {
      throw new HttpError(404, 'Paquete asignado no encontrado');
    }

    const currentData = snap.data() || {};
    const updates = {
      updatedAt: FieldValue.serverTimestamp(),
      updatedByUid: actor?.uid || null,
    };

    if (parsedFecha) {
      updates.fechaAsignacion = parsedFecha;
    }

    if (hasDescuento) {
      const parsedDiscount = parseDiscountInputStrict(rawBody.descuento, currentData);
      const precioOriginal = Number(currentData.precioOriginal || 0);

      if (parsedDiscount && parsedDiscount.percentage > 0) {
        const discountAmount = Math.round(((precioOriginal * parsedDiscount.percentage) / 100) * 100) / 100;
        const precioFinal = Math.max(0, Math.round((precioOriginal - discountAmount) * 100) / 100);
        updates.descuento = parsedDiscount.name;
        updates.descuentoNombre = parsedDiscount.name;
        updates.descuentoPorcentaje = parsedDiscount.percentage;
        updates.descuentoAplicado = {
          name: parsedDiscount.name,
          percentage: parsedDiscount.percentage,
          amount: discountAmount,
        };
        updates.precioFinal = precioFinal;
        updates.precioTotal = precioFinal;
      } else {
        updates.descuento = null;
        updates.descuentoNombre = null;
        updates.descuentoPorcentaje = null;
        updates.descuentoAplicado = null;
        updates.precioFinal = precioOriginal;
        updates.precioTotal = precioOriginal;
      }
    }

    tx.update(assignmentRef, updates);
  });

  return { success: true, message: 'Paquete actualizado correctamente' };
}

export async function getPackageUsersAdmin(packageId, queryOpts = {}, dbSvc) {
  if (!isSafeDocId(packageId)) {
    throw new HttpError(400, 'ID de paquete inválido o requerido');
  }
  const cleanPkgId = packageId.trim();

  const packageRef = dbSvc.collection('packages').doc(cleanPkgId);
  const packageDoc = await packageRef.get();
  if (!packageDoc.exists) {
    throw new HttpError(404, 'Paquete no encontrado', {
      packageId: cleanPkgId,
      timestamp: new Date().toISOString(),
    });
  }

  const packageData = {
    id: packageDoc.id,
    ...serializeFirestoreValue(packageDoc.data() || {}),
  };

  const assignmentsSnap = await dbSvc
    .collectionGroup('paquetesAsignados')
    .where('idPaquete', '==', cleanPkgId)
    .get();

  const allUsers = [];
  for (const assignmentDoc of assignmentsSnap.docs) {
    const userRef = assignmentDoc.ref?.parent?.parent;
    const parentCol = userRef?.parent?.id;
    if (!userRef || !ALLOWED_MEMBER_COLLECTIONS.has(parentCol)) continue;

    const userSnap = await userRef.get();
    if (!userSnap.exists) continue;

    const userData = userSnap.data() || {};
    const assignmentData = assignmentDoc.data() || {};
    const assignedAtIso = serializeFirestoreValue(assignmentData.fechaAsignacion) || null;

    allUsers.push({
      id: userSnap.id,
      name: `${userData.nombre || ''} ${userData.apellidoPaterno || ''} ${userData.apellidoMaterno || ''}`.trim(),
      email: userData.email || 'Sin email',
      type: parentCol === 'clientes' ? 'Cliente' : 'Atleta',
      assignedAt: assignedAtIso,
      discount: assignmentData.descuento ?? null,
      discountPorcentaje: assignmentData.descuentoPorcentaje ?? null,
      originalPrice: assignmentData.precioOriginal ?? null,
      finalPrice: assignmentData.precioFinal ?? null,
      assignmentId: assignmentDoc.id,
    });
  }

  const search = sanitizeString(queryOpts.search, 120);
  const sortBy = sanitizeString(queryOpts.sortBy || 'name', 32) || 'name';
  const sortOrder = queryOpts.sortOrder === 'desc' ? 'desc' : 'asc';
  const itemsPerPage = clampPositiveInt(queryOpts.limit, 10, 1, 100);
  const currentPage = clampPositiveInt(queryOpts.page, 1, 1, 10000);

  let filteredUsers = allUsers;
  if (search) {
    const lowerSearch = search.toLowerCase();
    filteredUsers = allUsers.filter(
      (u) =>
        u.name.toLowerCase().includes(lowerSearch) ||
        u.email.toLowerCase().includes(lowerSearch) ||
        u.type.toLowerCase().includes(lowerSearch)
    );
  }

  filteredUsers.sort((a, b) => {
    let aValue;
    let bValue;
    switch (sortBy) {
      case 'email':
        aValue = a.email.toLowerCase();
        bValue = b.email.toLowerCase();
        break;
      case 'type':
        aValue = a.type.toLowerCase();
        bValue = b.type.toLowerCase();
        break;
      case 'assignedAt':
        aValue = a.assignedAt ? new Date(a.assignedAt).getTime() : 0;
        bValue = b.assignedAt ? new Date(b.assignedAt).getTime() : 0;
        break;
      case 'finalPrice':
        aValue = Number(a.finalPrice || 0);
        bValue = Number(b.finalPrice || 0);
        break;
      case 'name':
      default:
        aValue = a.name.toLowerCase();
        bValue = b.name.toLowerCase();
        break;
    }
    if (sortOrder === 'desc') return aValue > bValue ? -1 : aValue < bValue ? 1 : 0;
    return aValue < bValue ? -1 : aValue > bValue ? 1 : 0;
  });

  const totalUsers = filteredUsers.length;
  const totalPages = Math.ceil(totalUsers / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedUsers = filteredUsers.slice(startIndex, startIndex + itemsPerPage);

  return {
    users: paginatedUsers,
    package: packageData,
    pagination: {
      currentPage,
      totalPages,
      totalItems: totalUsers,
      itemsPerPage,
      hasNextPage: currentPage < totalPages,
      hasPrevPage: currentPage > 1,
    },
    filters: {
      search,
      sortBy,
      sortOrder,
    },
  };
}

export async function removePackageAssignmentAdmin(packageId, assignmentId, dbSvc) {
  if (!isSafeDocId(packageId) || !isSafeDocId(assignmentId)) {
    throw new HttpError(400, 'ID de paquete y ID de asignación requeridos y válidos');
  }

  const cleanPkgId = packageId.trim();
  const cleanAssignmentId = assignmentId.trim();

  // Propagar cualquier error real de Firestore (no convertir en 404 silencioso)
  const snap = await dbSvc
    .collectionGroup('paquetesAsignados')
    .where('idPaquete', '==', cleanPkgId)
    .get();

  let targetRef = null;
  for (const d of snap.docs) {
    const parentCol = d.ref?.parent?.parent?.parent?.id;
    if (d.id === cleanAssignmentId && ALLOWED_MEMBER_COLLECTIONS.has(parentCol)) {
      targetRef = d.ref;
      break;
    }
  }

  if (!targetRef) {
    throw new HttpError(404, 'Asignación no encontrada');
  }

  await dbSvc.runTransaction(async (tx) => {
    const currentSnap = await tx.get(targetRef);
    if (!currentSnap.exists) {
      throw new HttpError(404, 'Asignación no encontrada');
    }
    if (String(currentSnap.data()?.idPaquete || '') !== cleanPkgId) {
      throw new HttpError(404, 'La asignación no corresponde al paquete especificado');
    }
    tx.delete(targetRef);
  });

  return { success: true, message: 'Usuario eliminado del paquete exitosamente' };
}
