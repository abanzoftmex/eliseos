/**
 * Servicio server-only (Firebase Admin SDK) para clases, inscripciones y sesiones específicas.
 * Reemplaza el uso de `lib/firebase/classesService.js` y `lib/domain/activity/service.js`
 * en APIs del servidor. Nunca debe importarse desde componentes del navegador.
 */

import { FieldValue } from 'firebase-admin/firestore';
import { isSafeDocId, sanitizeString } from './inputValidation.js';
import {
  ALLOWED_MEMBER_COLLECTIONS,
  ALLOWED_USER_TYPES,
  HttpError,
  clampPositiveInt,
  isValidHttpUrl,
  resolveMemberAdmin,
  serializeFirestoreValue,
} from './memberLookupAdmin.js';

export const ALLOWED_CLASS_TYPES = new Set(['grupal', 'personalizado', 'sesion']);
export const ALLOWED_MODO_PROG = new Set(['recurrente', 'especifica']);
export const ALLOWED_PAYMENT_MODES = new Set(['custom', 'package', 'free', 'incluido']);

/**
 * Normaliza estructura histórica de clases al formato actual (función pura).
 */
export function normalizeClassData(classData) {
  if (!classData) return null;
  if (classData.modoProgramacion) return classData;

  const normalized = { ...classData };
  if (Array.isArray(classData.diasSemana) && classData.diasSemana.length > 0) {
    normalized.modoProgramacion = 'recurrente';
  } else if (classData.fechaEspecifica) {
    normalized.modoProgramacion = 'especifica';
    normalized.fechasEspecificas = [
      {
        fecha: classData.fechaEspecifica,
        hora: classData.horaEspecifica || '00:00',
      },
    ];
  } else {
    normalized.modoProgramacion = 'recurrente';
    normalized.diasSemana = normalized.diasSemana || [];
  }
  return normalized;
}

function sanitizeStringArray(arr, maxItems = 30, maxLen = 120) {
  if (!Array.isArray(arr)) return [];
  return arr
    .slice(0, maxItems)
    .map((item) => sanitizeString(item, maxLen))
    .filter(Boolean);
}

function sanitizeFechasEspecificas(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .slice(0, 60)
    .filter((item) => item && typeof item === 'object' && typeof item.fecha === 'string' && item.fecha.trim())
    .map((item) => ({
      fecha: sanitizeString(item.fecha, 32),
      hora: sanitizeString(item.hora || '00:00', 16),
    }));
}

function isValidDateString(val) {
  if (typeof val !== 'string' || !val.trim()) return false;
  const trimmed = val.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    return !Number.isNaN(dt.getTime()) && dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  }
  return !Number.isNaN(new Date(trimmed).getTime());
}

export async function listClassesAdmin(filters = {}, dbSvc) {
  const cleanTipo = filters.tipo ? sanitizeString(filters.tipo, 32) : null;
  const cleanStatus = filters.status ? sanitizeString(filters.status, 32) : null;
  const cleanInstructor = filters.instructor ? sanitizeString(filters.instructor, 120) : null;
  const cleanLimit = filters.limit ? clampPositiveInt(filters.limit, 100, 1, 500) : null;

  let docs = [];
  try {
    let ref = dbSvc.collection('clases');
    if (cleanTipo) ref = ref.where('tipo', '==', cleanTipo);
    if (cleanStatus) ref = ref.where('status', '==', cleanStatus);
    if (cleanInstructor) ref = ref.where('instructor', '==', cleanInstructor);
    ref = ref.orderBy('nombre', 'asc');
    if (cleanLimit) ref = ref.limit(cleanLimit);
    const snap = await ref.get();
    docs = snap.docs;
  } catch {
    const snap = await dbSvc.collection('clases').get();
    docs = snap.docs;
  }

  let classes = docs.map((d) =>
    normalizeClassData({
      id: d.id,
      ...serializeFirestoreValue(d.data() || {}),
    })
  );

  if (cleanTipo) classes = classes.filter((c) => c.tipo === cleanTipo);
  if (cleanStatus) classes = classes.filter((c) => c.status === cleanStatus);
  if (cleanInstructor) classes = classes.filter((c) => c.instructor === cleanInstructor);
  classes.sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || '')));
  if (cleanLimit) classes = classes.slice(0, cleanLimit);

  return classes;
}

export async function createClassAdmin(rawBody, actor, dbSvc) {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new HttpError(400, 'Cuerpo de solicitud inválido');
  }

  const nombre = sanitizeString(rawBody.nombre, 160);
  if (!nombre) {
    throw new HttpError(400, 'El nombre de la clase es requerido');
  }

  const instructor = sanitizeString(rawBody.instructor, 120);
  if (!instructor) {
    throw new HttpError(400, 'El instructor es requerido');
  }

  const tipo = rawBody.tipo ? sanitizeString(rawBody.tipo, 32) : 'grupal';
  if (!ALLOWED_CLASS_TYPES.has(tipo)) {
    throw new HttpError(400, 'Tipo de clase no válido. Valores permitidos: grupal, personalizado, sesion');
  }

  const modoProgramacion = rawBody.modoProgramacion
    ? sanitizeString(rawBody.modoProgramacion, 32)
    : 'recurrente';
  if (!ALLOWED_MODO_PROG.has(modoProgramacion)) {
    throw new HttpError(400, 'Modo de programación no válido. Valores permitidos: recurrente, especifica');
  }

  const diasSemana = sanitizeStringArray(rawBody.diasSemana, 7, 20);
  const fechasEspecificas = sanitizeFechasEspecificas(rawBody.fechasEspecificas);
  const fechaHora = rawBody.fechaHora ? sanitizeString(rawBody.fechaHora, 64) : null;

  if (!fechaHora && fechasEspecificas.length === 0 && diasSemana.length === 0) {
    throw new HttpError(400, 'La fecha y hora o el horario de programación son requeridos');
  }

  const precio = rawBody.precio !== undefined ? Number(rawBody.precio) : 0;
  if (!Number.isFinite(precio) || precio < 0) {
    throw new HttpError(400, 'El precio debe ser un número mayor o igual a 0');
  }

  const duracion = rawBody.duracion !== undefined ? Number(rawBody.duracion) : 60;
  if (!Number.isFinite(duracion) || duracion <= 0 || duracion > 600) {
    throw new HttpError(400, 'La duración debe estar entre 1 y 600 minutos');
  }

  const defaultMax = tipo === 'grupal' ? 20 : 1;
  const maxParticipantes =
    rawBody.maxParticipantes !== undefined && Number(rawBody.maxParticipantes) > 0
      ? Math.min(500, Math.floor(Number(rawBody.maxParticipantes)))
      : defaultMax;

  let imageUrl = null;
  if (rawBody.imageUrl) {
    if (!isValidHttpUrl(rawBody.imageUrl)) {
      throw new HttpError(400, 'La URL de imagen no es válida');
    }
    imageUrl = rawBody.imageUrl.trim();
  }

  const clienteAsignadoRaw =
    (tipo === 'personalizado' || tipo === 'sesion') && rawBody.clienteAsignado
      ? String(rawBody.clienteAsignado).trim()
      : null;

  if (clienteAsignadoRaw && !isSafeDocId(clienteAsignadoRaw)) {
    throw new HttpError(400, 'Identificador de clienteAsignado inválido');
  }

  const classRef = dbSvc.collection('clases').doc();
  const basePayload = {
    id: classRef.id,
    nombre,
    tipo,
    instructor,
    ...(fechaHora ? { fechaHora } : {}),
    duracion,
    precio,
    maxParticipantes,
    ubicacion: sanitizeString(rawBody.ubicacion, 160),
    descripcion: sanitizeString(rawBody.descripcion, 2000),
    equipamientoNecesario: sanitizeStringArray(rawBody.equipamientoNecesario, 30, 120),
    modoProgramacion,
    ...(modoProgramacion === 'recurrente'
      ? {
          diasSemana,
          horaInicio: rawBody.horaInicio ? sanitizeString(rawBody.horaInicio, 16) : null,
        }
      : {
          fechasEspecificas,
        }),
    ...(rawBody.fechaEspecifica ? { fechaEspecifica: sanitizeString(rawBody.fechaEspecifica, 32) } : {}),
    ...(rawBody.horaEspecifica ? { horaEspecifica: sanitizeString(rawBody.horaEspecifica, 16) } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(tipo === 'personalizado'
      ? {
          clienteAsignado: clienteAsignadoRaw,
          objetivos: Array.isArray(rawBody.objetivos)
            ? sanitizeStringArray(rawBody.objetivos, 20, 200)
            : sanitizeString(rawBody.objetivos, 1000),
          plan: sanitizeString(rawBody.plan, 1000),
        }
      : {}),
    ...(tipo === 'sesion'
      ? {
          tipoSesion: sanitizeString(rawBody.tipoSesion || 'masaje', 64),
          clienteAsignado: clienteAsignadoRaw,
          notas: sanitizeString(rawBody.notas, 1000),
        }
      : {}),
    status: 'programada',
    participantesActuales: clienteAsignadoRaw ? 1 : 0,
    createdByUid: actor?.uid || null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (clienteAsignadoRaw) {
    await dbSvc.runTransaction(async (tx) => {
      const cliRef = dbSvc.collection('clientes').doc(clienteAsignadoRaw);
      const atlRef = dbSvc.collection('atletas').doc(clienteAsignadoRaw);
      const [cliSnap, atlSnap] = await Promise.all([tx.get(cliRef), tx.get(atlRef)]);
      const targetCol = cliSnap.exists ? 'clientes' : atlSnap.exists ? 'atletas' : null;
      if (!targetCol) {
        throw new HttpError(404, 'Cliente asignado no encontrado');
      }

      const assignmentRef = dbSvc.collection(targetCol).doc(clienteAsignadoRaw).collection('clasesAsignadas').doc();
      const assignmentPayload = {
        idClase: classRef.id,
        fechaAsignacion: FieldValue.serverTimestamp(),
        estado: 'activa',
        notas: sanitizeString(rawBody.notas, 1000),
        createdByUid: actor?.uid || null,
        ...(modoProgramacion === 'especifica' && fechasEspecificas.length > 0
          ? { fechaEspecifica: fechasEspecificas[0].fecha }
          : {}),
      };

      tx.set(classRef, basePayload);
      tx.set(assignmentRef, assignmentPayload);
    });
  } else {
    await classRef.set(basePayload);
  }

  return {
    classId: classRef.id,
    class: {
      ...basePayload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };
}

/**
 * Agenda una sesión específica para un usuario de forma 100% atómica:
 * crea clase + asignación + (si aplica) descuenta sesión del paquete en una sola transacción.
 */
export async function scheduleSpecificSessionAdmin({ userId, userType, sessionData }, actor, dbSvc) {
  if (!isSafeDocId(userId) || typeof userType !== 'string' || !ALLOWED_USER_TYPES.has(userType.trim())) {
    throw new HttpError(400, 'Parámetros userId o userType inválidos');
  }
  if (!sessionData || typeof sessionData !== 'object' || Array.isArray(sessionData)) {
    throw new HttpError(400, 'sessionData debe ser un objeto válido');
  }

  const cleanUserId = userId.trim();
  const cleanUserType = userType.trim();
  const userCollection = cleanUserType === 'cliente' ? 'clientes' : 'atletas';

  const tipo = sessionData.tipo ? sanitizeString(sessionData.tipo, 32) : 'sesion';
  if (!ALLOWED_CLASS_TYPES.has(tipo)) {
    throw new HttpError(400, 'Tipo de clase no válido');
  }

  const fechaEspecifica = sanitizeString(sessionData.fechaEspecifica, 32);
  if (!fechaEspecifica || !isValidDateString(fechaEspecifica)) {
    throw new HttpError(400, 'fechaEspecifica es requerida y debe ser una fecha válida');
  }

  const paymentMode = sessionData.paymentMode ? sanitizeString(sessionData.paymentMode, 32) : 'custom';
  if (!ALLOWED_PAYMENT_MODES.has(paymentMode)) {
    throw new HttpError(400, 'Modo de pago no válido');
  }

  const packageId = sessionData.packageId ? String(sessionData.packageId).trim() : null;
  if (paymentMode === 'package' && !isSafeDocId(packageId)) {
    throw new HttpError(400, 'packageId válido es requerido cuando paymentMode es "package"');
  }

  const precio = sessionData.precio !== undefined ? Number(sessionData.precio) : 0;
  if (!Number.isFinite(precio) || precio < 0) {
    throw new HttpError(400, 'El precio debe ser un número mayor o igual a 0');
  }

  const duracion = sessionData.duracion !== undefined ? Number(sessionData.duracion) : 60;
  if (!Number.isFinite(duracion) || duracion <= 0 || duracion > 600) {
    throw new HttpError(400, 'La duración debe estar entre 1 y 600 minutos');
  }

  const horaEspecifica = sanitizeString(sessionData.horaEspecifica || '09:00', 16);
  const fechasEspecificas =
    Array.isArray(sessionData.fechasEspecificas) && sessionData.fechasEspecificas.length > 0
      ? sanitizeFechasEspecificas(sessionData.fechasEspecificas)
      : [{ fecha: fechaEspecifica, hora: horaEspecifica }];

  const classRef = dbSvc.collection('clases').doc();
  const assignmentRef = dbSvc.collection(userCollection).doc(cleanUserId).collection('clasesAsignadas').doc();
  const userRef = dbSvc.collection(userCollection).doc(cleanUserId);

  await dbSvc.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) {
      throw new HttpError(404, 'Usuario no encontrado');
    }

    let pkgRef = null;
    let currentSessions = [];

    if (paymentMode === 'package' && packageId) {
      pkgRef = dbSvc.collection(userCollection).doc(cleanUserId).collection('paquetesAsignados').doc(packageId);
      const pkgSnap = await tx.get(pkgRef);
      if (!pkgSnap.exists) {
        throw new HttpError(404, 'Paquete asignado no encontrado');
      }
      const pkgData = pkgSnap.data() || {};
      if (pkgData.activo === false || pkgData.status === 'cancelled' || pkgData.status === 'expired') {
        throw new HttpError(400, 'El paquete seleccionado no está activo');
      }
      currentSessions = Array.isArray(pkgData.sessionsTaken) ? pkgData.sessionsTaken : [];
      const totalSessions = Number(pkgData.numeroServicios || 0);
      if (currentSessions.length >= totalSessions) {
        throw new HttpError(400, 'No hay sesiones disponibles en este paquete');
      }
    }

    // Proyección estricta por allowlist (server fuerza status, cupo, clienteAsignado y auditoría)
    const classPayload = {
      id: classRef.id,
      tipo,
      nombre: sanitizeString(sessionData.nombre || 'Sesión personalizada', 160),
      descripcion: sanitizeString(sessionData.descripcion, 2000),
      instructor: sanitizeString(sessionData.instructor, 120),
      precio,
      duracion,
      ubicacion: sanitizeString(sessionData.ubicacion, 160),
      modoProgramacion: 'especifica',
      fechaEspecifica,
      horaEspecifica,
      fechasEspecificas,
      objetivos: Array.isArray(sessionData.objetivos)
        ? sanitizeStringArray(sessionData.objetivos, 20, 200)
        : sanitizeString(sessionData.objetivos, 1000),
      plan: sanitizeString(sessionData.plan, 1000),
      tipoSesion: sanitizeString(sessionData.tipoSesion || 'fisioterapia', 64),
      notas: sanitizeString(sessionData.notas, 1000),
      clienteAsignado: cleanUserId,
      status: 'programada',
      participantesActuales: 1,
      maxParticipantes: 1,
      createdByUid: actor?.uid || null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    const assignmentPayload = {
      idClase: classRef.id,
      fechaAsignacion: FieldValue.serverTimestamp(),
      fechaAsignacionString: fechaEspecifica,
      fechaEspecifica,
      fechaEvaluacion: fechaEspecifica,
      estado: 'activa',
      notas: sanitizeString(sessionData.notas, 1000),
      paymentMode,
      packageId: paymentMode === 'package' ? packageId : null,
      precio,
      isPaid: Boolean(sessionData.isPaid),
      source: 'manual_admin',
      createdByUid: actor?.uid || null,
      updatedAt: FieldValue.serverTimestamp(),
    };

    tx.set(classRef, classPayload);
    tx.set(assignmentRef, assignmentPayload);

    if (pkgRef) {
      tx.update(pkgRef, {
        sessionsTaken: [
          ...currentSessions,
          {
            classId: classRef.id,
            date: fechaEspecifica,
            recordedAt: new Date().toISOString(),
          },
        ],
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });

  return { success: true, classId: classRef.id, assignmentId: assignmentRef.id };
}

export async function getClassWithParticipantsAdmin(classId, queryOpts = {}, dbSvc) {
  if (!isSafeDocId(classId)) {
    throw new HttpError(400, 'ID de clase inválido o requerido');
  }
  const cleanClassId = classId.trim();

  const classSnap = await dbSvc.collection('clases').doc(cleanClassId).get();
  if (!classSnap.exists) {
    throw new HttpError(404, 'Clase no encontrada', {
      classId: cleanClassId,
      timestamp: new Date().toISOString(),
    });
  }

  const classData = normalizeClassData({
    id: classSnap.id,
    ...serializeFirestoreValue(classSnap.data() || {}),
  });

  const allUsers = [];
  const assignmentsSnap = await dbSvc
    .collectionGroup('clasesAsignadas')
    .where('idClase', '==', cleanClassId)
    .get();

  for (const assignmentDoc of assignmentsSnap.docs) {
    const userRef = assignmentDoc.ref?.parent?.parent;
    const parentCol = userRef?.parent?.id;
    if (!userRef || !ALLOWED_MEMBER_COLLECTIONS.has(parentCol)) continue;

    const userSnap = await userRef.get();
    if (!userSnap.exists) continue;

    const userData = userSnap.data() || {};
    const assignmentData = assignmentDoc.data() || {};
    allUsers.push({
      id: userSnap.id,
      name: `${userData.nombre || ''} ${userData.apellidoPaterno || ''} ${userData.apellidoMaterno || ''}`.trim(),
      email: userData.email || 'Sin email',
      telefono: userData.telefonoContacto || userData.telefono || userData.celular || null,
      type: parentCol === 'clientes' ? 'Cliente' : 'Atleta',
      assignedAt: serializeFirestoreValue(assignmentData.fechaAsignacion) || null,
      estado: assignmentData.estado || 'activa',
      notas: assignmentData.notas || '',
      assignmentId: assignmentDoc.id,
      packageAssignmentId: assignmentData.packageAssignmentId || null,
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
      case 'estado':
        aValue = String(a.estado || '').toLowerCase();
        bValue = String(b.estado || '').toLowerCase();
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
    class: classData,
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

/**
 * Agrega participantes a una clase de forma atómica (anti-sobrecupo, anti-duplicado
 * y descuento atómico de sesión de paquete en la misma transacción).
 */
export async function addParticipantsToClassAdmin(classId, { usuarios, fechaAsignacion, notas }, actor, dbSvc) {
  if (!isSafeDocId(classId)) {
    throw new HttpError(400, 'ID de clase inválido o requerido');
  }
  if (!Array.isArray(usuarios) || usuarios.length === 0) {
    throw new HttpError(400, 'Debe proporcionar al menos un usuario');
  }
  if (usuarios.length > 100) {
    throw new HttpError(400, 'Máximo 100 participantes por solicitud');
  }

  const cleanClassId = classId.trim();
  const cleanFecha = fechaAsignacion ? sanitizeString(fechaAsignacion, 32) : null;
  if (cleanFecha && !isValidDateString(cleanFecha)) {
    throw new HttpError(400, 'fechaAsignacion inválida');
  }
  const cleanNotas = sanitizeString(notas, 1000);

  const classRef = dbSvc.collection('clases').doc(cleanClassId);
  const initialClassSnap = await classRef.get();
  if (!initialClassSnap.exists) {
    throw new HttpError(404, 'Clase no encontrada');
  }

  const results = [];
  const errors = [];
  const seenUserIds = new Set();

  for (const usuario of usuarios) {
    const rawUserId = usuario?.userId;
    const rawUserType = usuario?.userType;
    const rawPkgId = usuario?.packageAssignmentId || null;

    if (!isSafeDocId(rawUserId) || typeof rawUserType !== 'string' || !ALLOWED_USER_TYPES.has(rawUserType.trim())) {
      errors.push({ userId: rawUserId || null, error: 'Datos de usuario inválidos o incompletos' });
      continue;
    }

    const cleanUserId = rawUserId.trim();
    const cleanUserType = rawUserType.trim();

    if (seenUserIds.has(cleanUserId)) {
      errors.push({ userId: cleanUserId, error: 'Usuario duplicado en la misma solicitud' });
      continue;
    }
    seenUserIds.add(cleanUserId);

    if (rawPkgId && !isSafeDocId(rawPkgId)) {
      errors.push({ userId: cleanUserId, error: 'packageAssignmentId inválido' });
      continue;
    }
    const cleanPkgId = rawPkgId ? rawPkgId.trim() : null;
    const userCollection = cleanUserType === 'cliente' ? 'clientes' : 'atletas';

    try {
      const assignmentId = await dbSvc.runTransaction(async (tx) => {
        const userRef = dbSvc.collection(userCollection).doc(cleanUserId);
        const existingQuery = userRef.collection('clasesAsignadas').where('idClase', '==', cleanClassId);
        const cupoRef = cleanFecha ? dbSvc.collection('cuposPorFecha').doc(`${cleanClassId}_${cleanFecha}`) : null;
        const pkgRef = cleanPkgId ? userRef.collection('paquetesAsignados').doc(cleanPkgId) : null;

        // TODAS las lecturas antes de cualquier escritura
        const [cSnap, uSnap, existingSnap, cupoSnap, pkgSnap] = await Promise.all([
          tx.get(classRef),
          tx.get(userRef),
          tx.get(existingQuery),
          cupoRef ? tx.get(cupoRef) : Promise.resolve(null),
          pkgRef ? tx.get(pkgRef) : Promise.resolve(null),
        ]);

        if (!cSnap.exists) {
          throw new HttpError(404, 'Clase no encontrada');
        }
        if (!uSnap.exists) {
          throw new HttpError(404, 'Usuario no encontrado');
        }

        const cData = cSnap.data() || {};
        const duplicate = existingSnap.docs.some((d) => {
          const dData = d.data() || {};
          if (dData.estado === 'cancelada') return false;
          if (cleanFecha) {
            return (dData.fechaEspecifica || dData.fechaAsignacionString || null) === cleanFecha;
          }
          return true;
        });
        if (duplicate) {
          throw new HttpError(409, 'El usuario ya está inscrito en esta clase');
        }

        const maxParticipants = Number(cData.maxParticipantes || 0);
        const currentParticipants = Number(cData.participantesActuales || 0);
        const currentCupoFecha = cupoSnap?.exists ? Number(cupoSnap.data()?.ocupados || 0) : 0;

        if (maxParticipants > 0) {
          const countToCheck = cleanFecha ? currentCupoFecha : currentParticipants;
          if (countToCheck >= maxParticipants) {
            throw new HttpError(400, `Esta clase ha alcanzado su límite de ${maxParticipants} participantes.`);
          }
        }

        let currentSessions = [];
        if (pkgRef) {
          if (!pkgSnap || !pkgSnap.exists) {
            throw new HttpError(404, 'Paquete asignado no encontrado');
          }
          const pkgData = pkgSnap.data() || {};
          if (pkgData.activo === false || pkgData.status === 'cancelled' || pkgData.status === 'expired') {
            throw new HttpError(400, 'El paquete seleccionado no está activo');
          }
          currentSessions = Array.isArray(pkgData.sessionsTaken) ? pkgData.sessionsTaken : [];
          const totalSessions = Number(pkgData.numeroServicios || 0);
          if (currentSessions.length >= totalSessions) {
            throw new HttpError(400, 'No hay sesiones disponibles en este paquete');
          }
        }

        const newAssignmentRef = userRef.collection('clasesAsignadas').doc();
        const assignmentPayload = {
          idClase: cleanClassId,
          fechaAsignacion: FieldValue.serverTimestamp(),
          estado: 'activa',
          notas: cleanNotas,
          packageAssignmentId: cleanPkgId,
          ...(cleanFecha ? { fechaEspecifica: cleanFecha, fechaAsignacionString: cleanFecha } : {}),
          createdByUid: actor?.uid || null,
          updatedAt: FieldValue.serverTimestamp(),
        };

        tx.set(newAssignmentRef, assignmentPayload);
        tx.update(classRef, {
          participantesActuales: currentParticipants + 1,
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (cupoRef) {
          tx.set(
            cupoRef,
            {
              classId: cleanClassId,
              fecha: cleanFecha,
              ocupados: currentCupoFecha + 1,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        }

        if (pkgRef) {
          tx.update(pkgRef, {
            sessionsTaken: [
              ...currentSessions,
              {
                classId: cleanClassId,
                date: cleanFecha || new Date().toISOString(),
                recordedAt: new Date().toISOString(),
              },
            ],
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        return newAssignmentRef.id;
      });

      results.push({ userId: cleanUserId, assignmentId, success: true });
    } catch (err) {
      errors.push({
        userId: cleanUserId,
        error: err instanceof HttpError ? err.message : 'Error al asignar participante',
      });
    }
  }

  return {
    added: results,
    errors,
    totalAdded: results.length,
    totalErrors: errors.length,
  };
}

export async function removeParticipantFromClassAdmin(classId, assignmentId, dbSvc) {
  if (!isSafeDocId(classId) || !isSafeDocId(assignmentId)) {
    throw new HttpError(400, 'ID de clase y ID de asignación requeridos y válidos');
  }
  const cleanClassId = classId.trim();
  const cleanAssignmentId = assignmentId.trim();

  const snap = await dbSvc
    .collectionGroup('clasesAsignadas')
    .where('idClase', '==', cleanClassId)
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

  const classRef = dbSvc.collection('clases').doc(cleanClassId);

  await dbSvc.runTransaction(async (tx) => {
    const [asigSnap, classSnap] = await Promise.all([tx.get(targetRef), tx.get(classRef)]);
    if (!asigSnap.exists) {
      throw new HttpError(404, 'Asignación no encontrada');
    }
    const asigData = asigSnap.data() || {};
    if (String(asigData.idClase || '') !== cleanClassId) {
      throw new HttpError(404, 'La asignación no corresponde a la clase especificada');
    }

    const fecha = asigData.fechaEspecifica || asigData.fechaAsignacionString || null;
    const cupoRef = fecha ? dbSvc.collection('cuposPorFecha').doc(`${cleanClassId}_${fecha}`) : null;
    const cupoSnap = cupoRef ? await tx.get(cupoRef) : null;

    tx.delete(targetRef);

    if (classSnap.exists) {
      const currentCount = Number(classSnap.data()?.participantesActuales || 0);
      tx.update(classRef, {
        participantesActuales: Math.max(0, currentCount - 1),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    if (cupoRef && cupoSnap?.exists) {
      const currentCupo = Number(cupoSnap.data()?.ocupados || 0);
      tx.update(cupoRef, {
        ocupados: Math.max(0, currentCupo - 1),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });

  return { success: true, message: 'Usuario eliminado de la clase exitosamente' };
}
