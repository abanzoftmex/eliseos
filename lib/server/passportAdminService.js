/**
 * Servicio server-only (Firebase Admin SDK) para Pasaporte Deportivo del Portal de Atletas.
 * Reemplaza el uso de `lib/firebase/passportService.js` (Client SDK) en APIs del servidor.
 * Nunca debe importarse desde componentes del navegador.
 */

import { FieldValue } from 'firebase-admin/firestore';
import { isSafeDocId, sanitizeString } from './inputValidation.js';
import { HttpError, isValidHttpUrl, resolveMemberAdmin } from './memberLookupAdmin.js';
import {
  PASSPORT_DEFAULT_YEAR,
  PASSPORT_MONTHS,
  PASSPORT_QUARTERS,
  CONSTANCY_STAMP_TYPES,
  EXPERIENCE_STAMP_TYPES,
  MONTHLY_REWARDS_BY_QUARTER,
  QUARTERLY_REWARDS,
  BODY_COMPOSITION_PERIODS,
  MAX_ANNUAL_STAMPS,
} from '../domain/passportConstants.js';

export function getPassportId(userId, year = PASSPORT_DEFAULT_YEAR) {
  return `${String(userId).trim()}_${Number(year)}`;
}

export function validatePassportYear(rawYear) {
  if (rawYear === undefined || rawYear === null || rawYear === '') {
    return { valid: true, year: PASSPORT_DEFAULT_YEAR };
  }
  const n = Number(rawYear);
  if (!Number.isInteger(n) || n < 2024 || n > 2100) {
    return { valid: false, error: 'Año de pasaporte inválido (debe ser un entero entre 2024 y 2100).' };
  }
  return { valid: true, year: n };
}

function serializeValue(val) {
  if (val === null || val === undefined) return val;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.map(serializeValue);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

/**
 * Obtiene o inicializa el Pasaporte de un miembro usando exclusivamente Firebase Admin SDK.
 */
export async function getOrCreatePassportAdmin(
  userId,
  year = PASSPORT_DEFAULT_YEAR,
  userInfo = {},
  dbSvc
) {
  if (!isSafeDocId(userId)) {
    throw new Error('Identificador de usuario inválido.');
  }
  const yearCheck = validatePassportYear(year);
  if (!yearCheck.valid) {
    throw new Error(yearCheck.error);
  }
  const cleanUserId = userId.trim();
  const validYear = yearCheck.year;
  const passportId = getPassportId(cleanUserId, validYear);
  const passportRef = dbSvc.collection('pasaportes').doc(passportId);

  const passportSnap = await passportRef.get();
  let passportData = null;

  if (!passportSnap.exists) {
    const nowIso = new Date().toISOString();
    passportData = {
      id: passportId,
      userId: cleanUserId,
      userType: userInfo.userType === 'atleta' ? 'atleta' : 'cliente',
      userName: sanitizeString(userInfo.userName || 'Atleta', 120),
      year: validYear,
      status: 'activo',
      fechaInicio: `${validYear}-01-01`,
      fotoInicioUrl: userInfo.foto || null,
      fotosPostura: {
        frenteUrl: userInfo.foto || null,
        ladoUrl: null,
        espaldaUrl: null,
        updatedAt: null,
      },
      fotosCierre: {
        frenteUrl: null,
        ladoUrl: null,
        espaldaUrl: null,
        updatedAt: null,
      },
      fechaFin: null,
      fotoFinUrl: null,
      totalSellos: 0,
      sellosConstancia: 0,
      sellosExperiencia: 0,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    await passportRef.set(passportData);
    passportData = { ...passportData, createdAt: nowIso, updatedAt: nowIso };
  } else {
    passportData = serializeValue(passportSnap.data() || {});
  }

  const [sellosSnap, recompensasSnap, composicionSnap] = await Promise.all([
    passportRef.collection('sellos').get(),
    passportRef.collection('recompensas').get(),
    passportRef.collection('composicionCorporal').get(),
  ]);

  const sellosMap = {};
  let countConstancia = 0;
  let countExperiencia = 0;

  for (const docSnap of sellosSnap.docs || []) {
    const data = serializeValue(docSnap.data() || {});
    sellosMap[docSnap.id] = { id: docSnap.id, ...data };
    if (data.categoria === 'constancia' && data.obtenido !== false) countConstancia += 1;
    if (data.categoria === 'experiencia' && data.obtenido !== false) countExperiencia += 1;
  }

  const totalSellos = countConstancia + countExperiencia;

  if (
    passportData.totalSellos !== totalSellos ||
    passportData.sellosConstancia !== countConstancia ||
    passportData.sellosExperiencia !== countExperiencia
  ) {
    passportData.totalSellos = totalSellos;
    passportData.sellosConstancia = countConstancia;
    passportData.sellosExperiencia = countExperiencia;
    await passportRef.update({
      totalSellos,
      sellosConstancia: countConstancia,
      sellosExperiencia: countExperiencia,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  const recompensasMap = {};
  for (const docSnap of recompensasSnap.docs || []) {
    recompensasMap[docSnap.id] = { id: docSnap.id, ...serializeValue(docSnap.data() || {}) };
  }

  const composicionMap = {};
  for (const docSnap of composicionSnap.docs || []) {
    composicionMap[docSnap.id] = { id: docSnap.id, ...serializeValue(docSnap.data() || {}) };
  }

  const mesesEstado = PASSPORT_MONTHS.map((m) => {
    const stamps = {};
    let sellosMesCount = 0;

    Object.keys(CONSTANCY_STAMP_TYPES).forEach((k) => {
      const stampType = CONSTANCY_STAMP_TYPES[k].id;
      const stampDocId = `${m.id}_${stampType}`;
      const obtenido = Boolean(sellosMap[stampDocId]?.obtenido);
      stamps[stampType] = {
        ...CONSTANCY_STAMP_TYPES[k],
        docId: stampDocId,
        obtenido,
        detalles: sellosMap[stampDocId] || null,
      };
      if (obtenido) sellosMesCount += 1;
    });

    const mesCompleto = sellosMesCount === 4;
    const recompensaId = `mensual_${m.id}`;
    const recompensaData = recompensasMap[recompensaId] || null;

    return {
      ...m,
      sellos: stamps,
      sellosObtenidosCount: sellosMesCount,
      mesCompleto,
      recompensaMensual: {
        docId: recompensaId,
        desbloqueada: mesCompleto,
        opciones: MONTHLY_REWARDS_BY_QUARTER[m.trimestre] || [],
        seleccionada: recompensaData,
      },
      composicionCorporal: composicionMap[m.id] || null,
    };
  });

  const trimestresEstado = PASSPORT_QUARTERS.map((q) => {
    const expStamps = {};
    let expCount = 0;

    Object.keys(EXPERIENCE_STAMP_TYPES).forEach((k) => {
      const stampType = EXPERIENCE_STAMP_TYPES[k].id;
      const stampDocId = `${q.id}_${stampType}`;
      const obtenido = Boolean(sellosMap[stampDocId]?.obtenido);
      expStamps[stampType] = {
        ...EXPERIENCE_STAMP_TYPES[k],
        docId: stampDocId,
        obtenido,
        detalles: sellosMap[stampDocId] || null,
      };
      if (obtenido) expCount += 1;
    });

    const recompensaData = recompensasMap[`trimestral_${q.id}`] || null;
    const metaAlcanzada = totalSellos >= q.metaAcumulada;

    return {
      ...q,
      sellosExperiencia: expStamps,
      sellosExperienciaCount: expCount,
      metaAlcanzada,
      recompensaTrimestral: {
        docId: `trimestral_${q.id}`,
        desbloqueada: metaAlcanzada,
        metaSellos: q.metaAcumulada,
        opciones: QUARTERLY_REWARDS[q.id]?.opciones || [],
        seleccionada: recompensaData,
      },
    };
  });

  let proximaRecompensa = null;
  for (const q of PASSPORT_QUARTERS) {
    if (totalSellos < q.metaAcumulada) {
      proximaRecompensa = {
        trimestre: q.id,
        nombre: q.nombre,
        metaSellos: q.metaAcumulada,
        sellosFaltantes: q.metaAcumulada - totalSellos,
      };
      break;
    }
  }

  return {
    passport: {
      ...passportData,
      porcentajeProgreso: Math.min(100, Math.round((totalSellos / MAX_ANNUAL_STAMPS) * 100)),
      proximaRecompensa,
    },
    meses: mesesEstado,
    trimestres: trimestresEstado,
    composiciones: composicionMap,
    sellosRaw: sellosMap,
    recompensasRaw: recompensasMap,
  };
}

/**
 * Permite al miembro elegir una recompensa desbloqueada en su propio pasaporte.
 * Valida elegibilidad, opción permitida en catálogo y ejecuta en transacción atómica.
 */
export async function selectRewardAdmin(
  userId,
  year = PASSPORT_DEFAULT_YEAR,
  { tipo, periodo, opcionId, opcionTitulo },
  dbSvc
) {
  if (!isSafeDocId(userId)) {
    throw new Error('Identificador de usuario inválido.');
  }
  const yearCheck = validatePassportYear(year);
  if (!yearCheck.valid) {
    throw new Error(yearCheck.error);
  }
  const cleanTipo = sanitizeString(tipo, 32);
  const cleanPeriodo = sanitizeString(periodo, 32);
  const cleanOpcionId = sanitizeString(opcionId, 128);

  if (!cleanTipo || !cleanPeriodo || !cleanOpcionId) {
    throw new Error('Faltan parámetros requeridos para elegir la recompensa.');
  }

  const passportState = await getOrCreatePassportAdmin(userId.trim(), yearCheck.year, {}, dbSvc);
  const passportId = getPassportId(userId.trim(), yearCheck.year);
  const rewardDocId = `${cleanTipo}_${cleanPeriodo}`;

  let allowedOptions = [];
  if (cleanTipo === 'mensual') {
    const mesObj = passportState.meses.find((m) => m.id === cleanPeriodo);
    if (!mesObj) throw new Error('Mes inválido.');
    if (!mesObj.mesCompleto) {
      throw new Error(`Aún no has completado los 4 sellos requeridos para ${mesObj.nombre}.`);
    }
    allowedOptions = mesObj.recompensaMensual?.opciones || [];
  } else if (cleanTipo === 'trimestral') {
    const triObj = passportState.trimestres.find((t) => t.id === cleanPeriodo);
    if (!triObj) throw new Error('Trimestre inválido.');
    if (!triObj.metaAlcanzada) {
      throw new Error(`Aún no alcanzas la meta de ${triObj.metaAcumulada} sellos para este trimestre.`);
    }
    allowedOptions = triObj.recompensaTrimestral?.opciones || [];
  } else {
    throw new Error('Tipo de recompensa no reconocido.');
  }

  const matchedOption = allowedOptions.find((opt) => opt.id === cleanOpcionId);
  if (!matchedOption) {
    throw new Error('La opción de recompensa seleccionada no es válida para este periodo.');
  }

  const rewardRef = dbSvc
    .collection('pasaportes')
    .doc(passportId)
    .collection('recompensas')
    .doc(rewardDocId);

  const nowIso = new Date().toISOString();
  const rewardData = {
    id: rewardDocId,
    tipo: cleanTipo,
    periodo: cleanPeriodo,
    opcionElegida: matchedOption.id,
    opcionTitulo: sanitizeString(opcionTitulo || matchedOption.titulo || matchedOption.id, 160),
    fechaEleccion: nowIso,
    estado: 'solicitada', // Forzado siempre en servidor
    updatedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
  };

  await dbSvc.runTransaction(async (tx) => {
    const currentSnap = await tx.get(rewardRef);
    if (currentSnap.exists && currentSnap.data()?.estado === 'entregada') {
      throw new Error('Esta recompensa ya fue entregada y no puede ser modificada.');
    }
    tx.set(rewardRef, rewardData, { merge: true });
  });

  return {
    success: true,
    reward: {
      ...rewardData,
      updatedAt: nowIso,
      createdAt: nowIso,
    },
  };
}

const VALID_CONSTANCY_TYPES = new Set(Object.values(CONSTANCY_STAMP_TYPES).map((s) => s.id));
const VALID_EXPERIENCE_TYPES = new Set(Object.values(EXPERIENCE_STAMP_TYPES).map((s) => s.id));
const VALID_MONTH_TO_QUARTER = new Map(PASSPORT_MONTHS.map((m) => [m.id, m.trimestre]));
const VALID_QUARTER_IDS = new Set(PASSPORT_QUARTERS.map((q) => q.id));
const VALID_STAMP_ORIGINS = new Set(['manual', 'automatico']);

/**
 * Asigna un sello al pasaporte de forma atómica (Admin SDK), validando enums y evitando duplicados.
 */
export async function assignStampAdmin(
  userId,
  year = PASSPORT_DEFAULT_YEAR,
  stampPayload = {},
  adminInfo = {},
  dbSvc
) {
  if (!isSafeDocId(userId)) {
    throw new HttpError(400, 'Identificador de usuario inválido.');
  }
  const yearCheck = validatePassportYear(year);
  if (!yearCheck.valid) {
    throw new HttpError(400, yearCheck.error);
  }

  const cleanUserId = userId.trim();
  const validYear = yearCheck.year;

  const member = await resolveMemberAdmin(cleanUserId, dbSvc);
  if (!member) {
    throw new HttpError(404, 'Usuario no encontrado.');
  }

  const categoria = sanitizeString(stampPayload.categoria, 32);
  const tipo = sanitizeString(stampPayload.tipo, 64);
  const periodo = sanitizeString(stampPayload.periodo, 32);
  const trimestre = sanitizeString(stampPayload.trimestre, 16);
  const origen = stampPayload.origen ? sanitizeString(stampPayload.origen, 32) : 'manual';
  const evidencia = sanitizeString(stampPayload.evidencia, 1000);

  if (!categoria || !tipo || !periodo || !trimestre) {
    throw new HttpError(400, 'Faltan campos requeridos (categoria, tipo, periodo, trimestre).');
  }
  if (!VALID_STAMP_ORIGINS.has(origen)) {
    throw new HttpError(400, 'Origen de sello no válido (valores permitidos: manual, automatico).');
  }

  if (categoria === 'constancia') {
    if (!VALID_CONSTANCY_TYPES.has(tipo)) {
      throw new HttpError(400, `Tipo de sello de constancia no válido: ${tipo}`);
    }
    const expectedQuarter = VALID_MONTH_TO_QUARTER.get(periodo);
    if (!expectedQuarter) {
      throw new HttpError(400, `Periodo mensual no válido: ${periodo}`);
    }
    if (trimestre !== expectedQuarter) {
      throw new HttpError(400, `El trimestre ${trimestre} no corresponde al mes ${periodo} (${expectedQuarter}).`);
    }
  } else if (categoria === 'experiencia') {
    if (!VALID_EXPERIENCE_TYPES.has(tipo)) {
      throw new HttpError(400, `Tipo de sello de experiencia no válido: ${tipo}`);
    }
    if (!VALID_QUARTER_IDS.has(periodo) || trimestre !== periodo) {
      throw new HttpError(400, `Periodo/trimestre de experiencia no válido: ${periodo}`);
    }
  } else {
    throw new HttpError(400, 'Categoría de sello no válida (valores permitidos: constancia, experiencia).');
  }

  // Asegurar que el documento base de pasaporte exista
  await getOrCreatePassportAdmin(
    cleanUserId,
    validYear,
    {
      userType: member.userType,
      userName: `${member.data.nombre || ''} ${member.data.apellidoPaterno || ''}`.trim() || 'Atleta',
      foto: member.data.foto || null,
    },
    dbSvc
  );

  const passportId = getPassportId(cleanUserId, validYear);
  const stampDocId = `${periodo}_${tipo}`;
  const passportRef = dbSvc.collection('pasaportes').doc(passportId);
  const stampRef = passportRef.collection('sellos').doc(stampDocId);
  const nowIso = new Date().toISOString();

  const stampDocData = {
    id: stampDocId,
    categoria,
    tipo,
    periodo,
    trimestre,
    obtenido: true,
    fechaAsignacion: nowIso,
    asignadoPorId: adminInfo.id || 'admin',
    asignadoPorNombre: sanitizeString(adminInfo.name || adminInfo.email || 'Administrador', 120),
    asignadoPorRol: sanitizeString(adminInfo.role || 'staff', 64),
    origen,
    evidencia,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await dbSvc.runTransaction(async (tx) => {
    const [pSnap, sSnap] = await Promise.all([tx.get(passportRef), tx.get(stampRef)]);
    if (sSnap.exists && sSnap.data()?.obtenido !== false) {
      throw new HttpError(409, `El sello ${tipo} para el periodo ${periodo} ya ha sido otorgado previamente.`);
    }

    const pData = pSnap.exists ? pSnap.data() || {} : {};
    const nextConstancia = Number(pData.sellosConstancia || 0) + (categoria === 'constancia' ? 1 : 0);
    const nextExperiencia = Number(pData.sellosExperiencia || 0) + (categoria === 'experiencia' ? 1 : 0);

    tx.set(stampRef, stampDocData);
    tx.update(passportRef, {
      sellosConstancia: nextConstancia,
      sellosExperiencia: nextExperiencia,
      totalSellos: nextConstancia + nextExperiencia,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  const updatedPassport = await getOrCreatePassportAdmin(cleanUserId, validYear, {}, dbSvc);
  return {
    success: true,
    stamp: { ...stampDocData, createdAt: nowIso, updatedAt: nowIso },
    passportSummary: updatedPassport.passport,
  };
}

/**
 * Revoca un sello del pasaporte de forma atómica (Admin SDK).
 */
export async function revokeStampAdmin(
  userId,
  year = PASSPORT_DEFAULT_YEAR,
  stampDocId,
  dbSvc
) {
  if (!isSafeDocId(userId)) {
    throw new HttpError(400, 'Identificador de usuario inválido.');
  }
  if (!isSafeDocId(stampDocId)) {
    throw new HttpError(400, 'Identificador de sello (stampDocId) inválido o requerido.');
  }
  const yearCheck = validatePassportYear(year);
  if (!yearCheck.valid) {
    throw new HttpError(400, yearCheck.error);
  }

  const cleanUserId = userId.trim();
  const cleanStampId = stampDocId.trim();
  const passportId = getPassportId(cleanUserId, yearCheck.year);
  const passportRef = dbSvc.collection('pasaportes').doc(passportId);
  const stampRef = passportRef.collection('sellos').doc(cleanStampId);

  await dbSvc.runTransaction(async (tx) => {
    const [pSnap, sSnap] = await Promise.all([tx.get(passportRef), tx.get(stampRef)]);
    if (!sSnap.exists) {
      throw new HttpError(404, 'El sello no existe.');
    }
    const sData = sSnap.data() || {};
    const pData = pSnap.exists ? pSnap.data() || {} : {};
    const nextConstancia = Math.max(
      0,
      Number(pData.sellosConstancia || 0) - (sData.categoria === 'constancia' ? 1 : 0)
    );
    const nextExperiencia = Math.max(
      0,
      Number(pData.sellosExperiencia || 0) - (sData.categoria === 'experiencia' ? 1 : 0)
    );

    tx.delete(stampRef);
    if (pSnap.exists) {
      tx.update(passportRef, {
        sellosConstancia: nextConstancia,
        sellosExperiencia: nextExperiencia,
        totalSellos: nextConstancia + nextExperiencia,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });

  const updatedPassport = await getOrCreatePassportAdmin(cleanUserId, yearCheck.year, {}, dbSvc);
  return {
    success: true,
    message: 'Sello revocado exitosamente',
    passportSummary: updatedPassport.passport,
  };
}

function parseOptionalMetric(rawValue, label, min, max) {
  if (rawValue === undefined || rawValue === null || rawValue === '') return null;
  const n = Number(rawValue);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new HttpError(400, `Valor inválido para ${label} (debe estar entre ${min} y ${max}).`);
  }
  return n;
}

/**
 * Registra o actualiza medición de composición corporal (InBody) con validación de rangos (Admin SDK).
 */
export async function recordBodyCompositionAdmin(
  userId,
  year = PASSPORT_DEFAULT_YEAR,
  period,
  biometrics = {},
  adminInfo = {},
  dbSvc
) {
  if (!isSafeDocId(userId)) {
    throw new HttpError(400, 'Identificador de usuario inválido.');
  }
  const yearCheck = validatePassportYear(year);
  if (!yearCheck.valid) {
    throw new HttpError(400, yearCheck.error);
  }
  const cleanPeriod = sanitizeString(period, 32);
  if (!BODY_COMPOSITION_PERIODS.includes(cleanPeriod)) {
    throw new HttpError(
      400,
      `El periodo ${cleanPeriod || '(vacío)'} no es válido para composición corporal. Periodos válidos: ${BODY_COMPOSITION_PERIODS.join(', ')}.`
    );
  }

  const cleanUserId = userId.trim();
  const member = await resolveMemberAdmin(cleanUserId, dbSvc);
  if (!member) {
    throw new HttpError(404, 'Usuario no encontrado.');
  }

  const peso = parseOptionalMetric(biometrics.peso, 'peso', 10, 400);
  const altura = parseOptionalMetric(biometrics.altura, 'altura', 0.5, 260);
  let imc = parseOptionalMetric(biometrics.imc, 'imc', 5, 100);
  const grasaCorporal = parseOptionalMetric(biometrics.grasaCorporal, 'grasaCorporal', 1, 80);
  const musculoEsqueletico = parseOptionalMetric(biometrics.musculoEsqueletico, 'musculoEsqueletico', 1, 100);
  const grasaVisceral = parseOptionalMetric(biometrics.grasaVisceral, 'grasaVisceral', 1, 60);
  const metabolismoBasal = parseOptionalMetric(biometrics.metabolismoBasal, 'metabolismoBasal', 300, 10000);
  const edadCorporal = parseOptionalMetric(biometrics.edadCorporal, 'edadCorporal', 5, 120);

  if (!imc && peso && altura && altura > 0) {
    const alturaM = altura > 3 ? altura / 100 : altura;
    imc = Number((peso / (alturaM * alturaM)).toFixed(1));
  }

  const fechaMedicion = biometrics.fechaMedicion
    ? sanitizeString(biometrics.fechaMedicion, 32)
    : new Date().toISOString().slice(0, 10);
  if (fechaMedicion && !/^\d{4}-\d{2}-\d{2}/.test(fechaMedicion)) {
    throw new HttpError(400, 'Formato de fechaMedicion inválido (usa YYYY-MM-DD).');
  }

  await getOrCreatePassportAdmin(
    cleanUserId,
    yearCheck.year,
    {
      userType: member.userType,
      userName: `${member.data.nombre || ''} ${member.data.apellidoPaterno || ''}`.trim() || 'Atleta',
      foto: member.data.foto || null,
    },
    dbSvc
  );

  const passportId = getPassportId(cleanUserId, yearCheck.year);
  const compRef = dbSvc
    .collection('pasaportes')
    .doc(passportId)
    .collection('composicionCorporal')
    .doc(cleanPeriod);

  const nowIso = new Date().toISOString();
  const compData = {
    id: cleanPeriod,
    periodo: cleanPeriod,
    fechaMedicion,
    registradoPorId: adminInfo.id || 'admin',
    registradoPorNombre: sanitizeString(adminInfo.name || adminInfo.email || 'Coach', 120),
    registradoPorRol: sanitizeString(adminInfo.role || 'staff', 64),
    peso,
    imc,
    grasaCorporal,
    musculoEsqueletico,
    grasaVisceral,
    metabolismoBasal,
    edadCorporal,
    notas: sanitizeString(biometrics.notas, 1000),
    updatedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
  };

  await compRef.set(compData, { merge: true });
  return {
    success: true,
    data: { ...compData, updatedAt: nowIso, createdAt: nowIso },
  };
}

/**
 * Marca una recompensa como entregada de forma atómica e idempotente (Admin SDK).
 */
export async function markRewardDeliveredAdmin(
  userId,
  year = PASSPORT_DEFAULT_YEAR,
  rewardDocId,
  deliveryInfo = {},
  adminInfo = {},
  dbSvc
) {
  if (!isSafeDocId(userId) || !isSafeDocId(rewardDocId)) {
    throw new HttpError(400, 'ID de usuario o rewardDocId inválido.');
  }
  const yearCheck = validatePassportYear(year);
  if (!yearCheck.valid) {
    throw new HttpError(400, yearCheck.error);
  }

  const passportId = getPassportId(userId.trim(), yearCheck.year);
  const cleanRewardId = rewardDocId.trim();
  const rewardRef = dbSvc
    .collection('pasaportes')
    .doc(passportId)
    .collection('recompensas')
    .doc(cleanRewardId);

  return dbSvc.runTransaction(async (tx) => {
    const snap = await tx.get(rewardRef);
    if (!snap.exists) {
      throw new HttpError(404, 'El registro de recompensa no existe.');
    }

    const current = snap.data() || {};
    if (current.estado === 'entregada') {
      return { success: true, idempotent: true, rewardId: cleanRewardId };
    }

    tx.update(rewardRef, {
      estado: 'entregada',
      entregadaPorId: adminInfo.id || 'admin',
      entregadaPorNombre: sanitizeString(adminInfo.name || adminInfo.email || 'Staff', 120),
      entregadaPorRol: sanitizeString(adminInfo.role || 'staff', 64),
      fechaEntrega: new Date().toISOString(),
      notasEntrega: sanitizeString(deliveryInfo.notas, 500),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return { success: true, rewardId: cleanRewardId };
  });
}

function validateOptionalPhotoUrl(value, fieldName) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (!isValidHttpUrl(value)) {
    throw new HttpError(400, `URL inválida para ${fieldName}. Solo se permiten URLs http/https.`);
  }
  return value.trim();
}

/**
 * Actualiza fotos de postura e inicio/cierre de año con allowlist estricta y validación de URLs.
 */
export async function updatePassportPhotosAdmin(
  userId,
  year = PASSPORT_DEFAULT_YEAR,
  photoPayload = {},
  dbSvc
) {
  if (!isSafeDocId(userId)) {
    throw new HttpError(400, 'Identificador de usuario inválido.');
  }
  const yearCheck = validatePassportYear(year);
  if (!yearCheck.valid) {
    throw new HttpError(400, yearCheck.error);
  }
  if (!photoPayload || typeof photoPayload !== 'object' || Array.isArray(photoPayload)) {
    throw new HttpError(400, 'Datos de fotos inválidos.');
  }

  const cleanUserId = userId.trim();
  const member = await resolveMemberAdmin(cleanUserId, dbSvc);
  if (!member) {
    throw new HttpError(404, 'Usuario no encontrado.');
  }

  // Validar todas las URLs permitidas antes de tocar Firestore
  const nestedPostura =
    photoPayload.fotosPostura && typeof photoPayload.fotosPostura === 'object' && !Array.isArray(photoPayload.fotosPostura)
      ? {
          ...(photoPayload.fotosPostura.frenteUrl !== undefined
            ? { frenteUrl: validateOptionalPhotoUrl(photoPayload.fotosPostura.frenteUrl, 'fotosPostura.frenteUrl') }
            : {}),
          ...(photoPayload.fotosPostura.ladoUrl !== undefined
            ? { ladoUrl: validateOptionalPhotoUrl(photoPayload.fotosPostura.ladoUrl, 'fotosPostura.ladoUrl') }
            : {}),
          ...(photoPayload.fotosPostura.espaldaUrl !== undefined
            ? { espaldaUrl: validateOptionalPhotoUrl(photoPayload.fotosPostura.espaldaUrl, 'fotosPostura.espaldaUrl') }
            : {}),
        }
      : {};

  const nestedCierre =
    photoPayload.fotosCierre && typeof photoPayload.fotosCierre === 'object' && !Array.isArray(photoPayload.fotosCierre)
      ? {
          ...(photoPayload.fotosCierre.frenteUrl !== undefined
            ? { frenteUrl: validateOptionalPhotoUrl(photoPayload.fotosCierre.frenteUrl, 'fotosCierre.frenteUrl') }
            : {}),
          ...(photoPayload.fotosCierre.ladoUrl !== undefined
            ? { ladoUrl: validateOptionalPhotoUrl(photoPayload.fotosCierre.ladoUrl, 'fotosCierre.ladoUrl') }
            : {}),
          ...(photoPayload.fotosCierre.espaldaUrl !== undefined
            ? { espaldaUrl: validateOptionalPhotoUrl(photoPayload.fotosCierre.espaldaUrl, 'fotosCierre.espaldaUrl') }
            : {}),
        }
      : {};

  const frenteUrl = validateOptionalPhotoUrl(photoPayload.frenteUrl, 'frenteUrl');
  const ladoUrl = validateOptionalPhotoUrl(photoPayload.ladoUrl, 'ladoUrl');
  const espaldaUrl = validateOptionalPhotoUrl(photoPayload.espaldaUrl, 'espaldaUrl');
  const fotoInicioUrl = validateOptionalPhotoUrl(photoPayload.fotoInicioUrl, 'fotoInicioUrl');
  const cierreFrenteUrl = validateOptionalPhotoUrl(photoPayload.cierreFrenteUrl, 'cierreFrenteUrl');
  const cierreLadoUrl = validateOptionalPhotoUrl(photoPayload.cierreLadoUrl, 'cierreLadoUrl');
  const cierreEspaldaUrl = validateOptionalPhotoUrl(photoPayload.cierreEspaldaUrl, 'cierreEspaldaUrl');
  const fotoFinUrl = validateOptionalPhotoUrl(photoPayload.fotoFinUrl, 'fotoFinUrl');

  await getOrCreatePassportAdmin(
    cleanUserId,
    yearCheck.year,
    {
      userType: member.userType,
      userName: `${member.data.nombre || ''} ${member.data.apellidoPaterno || ''}`.trim() || 'Atleta',
      foto: member.data.foto || null,
    },
    dbSvc
  );

  const passportId = getPassportId(cleanUserId, yearCheck.year);
  const passportRef = dbSvc.collection('pasaportes').doc(passportId);

  return dbSvc.runTransaction(async (tx) => {
    const snap = await tx.get(passportRef);
    const currentData = snap.exists ? snap.data() || {} : {};
    const nowIso = new Date().toISOString();

    const updatedFotosPostura = {
      frenteUrl: currentData.fotosPostura?.frenteUrl ?? currentData.fotoInicioUrl ?? null,
      ladoUrl: currentData.fotosPostura?.ladoUrl ?? null,
      espaldaUrl: currentData.fotosPostura?.espaldaUrl ?? null,
      ...nestedPostura,
      updatedAt: nowIso,
    };
    if (frenteUrl !== undefined) updatedFotosPostura.frenteUrl = frenteUrl;
    if (ladoUrl !== undefined) updatedFotosPostura.ladoUrl = ladoUrl;
    if (espaldaUrl !== undefined) updatedFotosPostura.espaldaUrl = espaldaUrl;

    const updatedFotosCierre = {
      frenteUrl: currentData.fotosCierre?.frenteUrl ?? currentData.fotoFinUrl ?? null,
      ladoUrl: currentData.fotosCierre?.ladoUrl ?? null,
      espaldaUrl: currentData.fotosCierre?.espaldaUrl ?? null,
      ...nestedCierre,
      updatedAt: nowIso,
    };
    if (cierreFrenteUrl !== undefined) updatedFotosCierre.frenteUrl = cierreFrenteUrl;
    if (cierreLadoUrl !== undefined) updatedFotosCierre.ladoUrl = cierreLadoUrl;
    if (cierreEspaldaUrl !== undefined) updatedFotosCierre.espaldaUrl = cierreEspaldaUrl;

    const toUpdate = {
      fotosPostura: updatedFotosPostura,
      fotosCierre: updatedFotosCierre,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (updatedFotosPostura.frenteUrl !== undefined) {
      toUpdate.fotoInicioUrl = updatedFotosPostura.frenteUrl;
    }
    if (fotoInicioUrl !== undefined) {
      toUpdate.fotoInicioUrl = fotoInicioUrl;
      updatedFotosPostura.frenteUrl = fotoInicioUrl;
    }

    if (updatedFotosCierre.frenteUrl !== undefined) {
      toUpdate.fotoFinUrl = updatedFotosCierre.frenteUrl;
    }
    if (fotoFinUrl !== undefined && !updatedFotosCierre.frenteUrl) {
      toUpdate.fotoFinUrl = fotoFinUrl;
      updatedFotosCierre.frenteUrl = fotoFinUrl;
    }

    if (photoPayload.fechaInicio !== undefined) {
      toUpdate.fechaInicio = photoPayload.fechaInicio ? sanitizeString(photoPayload.fechaInicio, 32) : null;
    }
    if (photoPayload.fechaFin !== undefined) {
      toUpdate.fechaFin = photoPayload.fechaFin ? sanitizeString(photoPayload.fechaFin, 32) : null;
    }

    tx.update(passportRef, toUpdate);

    return {
      success: true,
      fotosPostura: updatedFotosPostura,
      fotosCierre: updatedFotosCierre,
    };
  });
}

/**
 * Calcula asistencias del mes para sugerencia de sello de constancia (Admin SDK).
 */
export async function calculateMonthlyAttendanceCandidateAdmin(
  userId,
  year = PASSPORT_DEFAULT_YEAR,
  monthNumber = 1,
  dbSvc
) {
  try {
    const cleanUserId = String(userId).trim();
    const numYear = Number(year);
    const numMonth = Number(monthNumber);
    const monthIndex = numMonth - 1;
    const startOfMonth = new Date(numYear, monthIndex, 1, 0, 0, 0);
    const endOfMonth = new Date(numYear, monthIndex + 1, 0, 23, 59, 59);

    const startStr = `${numYear}-${String(numMonth).padStart(2, '0')}-01`;
    const endStr = `${numYear}-${String(numMonth).padStart(2, '0')}-${String(endOfMonth.getDate()).padStart(2, '0')}`;

    let asistenciasClases = 0;
    for (const col of ['clientes', 'atletas']) {
      try {
        const snap = await dbSvc
          .collection(col)
          .doc(cleanUserId)
          .collection('clasesAsignadas')
          .where('estado', '==', 'asistida')
          .get();
        for (const d of snap.docs) {
          const data = d.data() || {};
          const f = data.fechaAsignacionString || data.fechaEspecifica;
          if (f && f >= startStr && f <= endStr) {
            asistenciasClases += 1;
          }
        }
      } catch {
        // continuar
      }
    }

    let accesosCount = 0;
    try {
      const snap = await dbSvc.collection('accesos').where('userId', '==', cleanUserId).get();
      for (const d of snap.docs) {
        const data = d.data() || {};
        const ts =
          typeof data.timestamp?.toDate === 'function'
            ? data.timestamp.toDate()
            : data.timestamp
            ? new Date(data.timestamp)
            : null;
        if (ts && ts >= startOfMonth && ts <= endOfMonth) {
          accesosCount += 1;
        }
      }
    } catch {
      // continuar
    }

    const totalAsistencias = Math.max(asistenciasClases, accesosCount);
    const target = 12;

    return {
      monthNumber: numMonth,
      asistenciasClases,
      accesosCount,
      totalCalculado: totalAsistencias,
      metaRequerida: target,
      cumpleRequisito: totalAsistencias >= target,
    };
  } catch (error) {
    console.error('Error calculando asistencias:', error?.message);
    return { totalCalculado: 0, metaRequerida: 12, cumpleRequisito: false };
  }
}
