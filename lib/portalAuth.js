/**
 * Motor de autenticación independiente para Miembros del Portal Elíseos.
 *
 * Separación arquitectónica estricta:
 * - NO utiliza Firebase Authentication ni la colección `users`.
 * - Opera exclusivamente con Firebase Admin SDK (`adminDb`) sobre:
 *     - `clientes/{clienteId}` (y `atletas/{atletaId}` heredado)
 *     - `portalUserCredentials/{clienteId}` (salt + passwordHash con scrypt)
 *     - `portalUserSessions/{sessionId}` (hash SHA-256 del token)
 *     - `memberAccessAuditLogs/{auditId}` (auditoría sin secretos)
 * - Cookie propia HttpOnly `portal-user-session`, nunca aceptada como sesión administrativa.
 */

import crypto from 'node:crypto';
import { adminDb } from '../src/core/firebase/admin.js';

const SESSION_EXPIRY_DAYS = 30;
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

export const PORTAL_COLLECTIONS = {
  CREDENTIALS: 'portalUserCredentials',
  SESSIONS: 'portalUserSessions',
  AUDIT: 'memberAccessAuditLogs',
  CLIENTES: 'clientes',
  ATLETAS: 'atletas',
  CLASES: 'clases',
  SUCURSALES: 'sucursales',
};

export const PORTAL_COOKIE_NAME = 'portal-user-session';

// Rate limiter en memoria por IP+correo como primera línea contra fuerza bruta
const loginAttemptBuckets = new Map();

function getDb(dbOverride = null) {
  const svc = dbOverride || adminDb;
  if (!svc) {
    throw new Error('Firebase Admin Firestore no disponible para autenticación del portal.');
  }
  return svc;
}

export function normalizeEmail(email = '') {
  return String(email || '').trim().toLowerCase();
}

function nowPlusDays(days) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

function timestampToISO(timestamp) {
  if (!timestamp) return null;
  if (typeof timestamp === 'string') return timestamp;
  if (typeof timestamp?.toDate === 'function') return timestamp.toDate().toISOString();
  if (timestamp instanceof Date) return timestamp.toISOString();
  return null;
}

function timestampToDate(timestamp) {
  if (!timestamp) return null;
  if (timestamp instanceof Date) return timestamp;
  if (typeof timestamp?.toDate === 'function') return timestamp.toDate();
  if (typeof timestamp === 'string') {
    const parsed = new Date(timestamp);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function createSalt() {
  return crypto.randomBytes(16).toString('hex');
}

export function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), String(salt), 64).toString('hex');
}

export function verifyPassword(password, salt, passwordHash) {
  if (!password || !salt || !passwordHash) return false;
  try {
    const computed = hashPassword(password, salt);
    const a = Buffer.from(computed, 'hex');
    const b = Buffer.from(String(passwordHash), 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function createSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function buildSessionCookie(token, maxAgeSeconds = 60 * 60 * 24 * SESSION_EXPIRY_DAYS) {
  const isProd = process.env.NODE_ENV === 'production';
  return `${PORTAL_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${isProd ? '; Secure' : ''}`;
}

export function buildClearSessionCookie() {
  const isProd = process.env.NODE_ENV === 'production';
  return `${PORTAL_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isProd ? '; Secure' : ''}`;
}

/**
 * Impide que respuestas autenticadas o de error del portal sean almacenadas en caché.
 */
export function applyPortalNoStoreHeaders(res) {
  if (!res || typeof res.setHeader !== 'function') return;
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
}

export function getCookieValue(req, cookieName) {
  const rawCookie = req?.headers?.cookie || '';
  const chunks = rawCookie.split(';').map((chunk) => chunk.trim());

  for (const chunk of chunks) {
    if (!chunk) continue;
    const [name, ...rest] = chunk.split('=');
    if (name === cookieName) return decodeURIComponent(rest.join('='));
  }

  return null;
}

export function isMemberRecordActive(memberData) {
  if (!memberData || typeof memberData !== 'object') return false;
  if (memberData.activo === false) return false;
  if (String(memberData.status || 'active').toLowerCase() === 'inactive') return false;
  if (memberData.portalAccessEnabled === false) return false;
  return true;
}

/**
 * Busca todos los registros de miembros en `clientes` y `atletas` que coincidan
 * con el correo normalizado (detecta duplicados históricos para evitar ambigüedad).
 */
export async function findAllPortalUsersByEmail(emailInput, dbOverride = null) {
  const normalized = normalizeEmail(emailInput);
  if (!normalized) return [];

  const dbSvc = getDb(dbOverride);
  const matches = [];
  const seenKeys = new Set();

  for (const collectionName of [PORTAL_COLLECTIONS.CLIENTES, PORTAL_COLLECTIONS.ATLETAS]) {
    const colRef = dbSvc.collection(collectionName);
    const queries = [
      colRef.where('emailLower', '==', normalized).limit(5).get().catch(() => ({ docs: [] })),
      colRef.where('email', '==', normalized).limit(5).get().catch(() => ({ docs: [] })),
    ];

    const rawTrimmed = String(emailInput || '').trim();
    if (rawTrimmed && rawTrimmed !== normalized) {
      queries.push(colRef.where('email', '==', rawTrimmed).limit(5).get().catch(() => ({ docs: [] })));
    }

    const snapshots = await Promise.all(queries);
    for (const snap of snapshots) {
      for (const d of snap.docs || []) {
        const key = `${collectionName}:${d.id}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const data = d.data() || {};
        if (normalizeEmail(data.email || data.emailLower) !== normalized) continue;
        const fullName = `${data.nombre || ''} ${data.apellidoPaterno || ''} ${data.apellidoMaterno || ''}`.trim();
        matches.push({
          userId: d.id,
          userType: collectionName === PORTAL_COLLECTIONS.CLIENTES ? 'cliente' : 'atleta',
          collectionName,
          data,
          normalizedEmail: normalized,
          fullName: fullName || data.nombre || 'Miembro',
        });
      }
    }
  }

  return matches;
}

/**
 * Busca un miembro único por correo. Si existen duplicados históricos con el mismo
 * correo, retorna `{ ambiguous: true, matches }` en vez de elegir uno arbitrariamente.
 */
export async function findPortalUserByEmail(emailInput, dbOverride = null) {
  const matches = await findAllPortalUsersByEmail(emailInput, dbOverride);
  if (matches.length === 0) return null;
  if (matches.length > 1) {
    return {
      ambiguous: true,
      matches,
    };
  }
  return matches[0];
}

export async function getMemberById(userId, dbOverride = null) {
  if (!userId) return null;
  const dbSvc = getDb(dbOverride);

  const clienteSnap = await dbSvc.collection(PORTAL_COLLECTIONS.CLIENTES).doc(String(userId)).get();
  if (clienteSnap.exists) {
    return {
      collectionName: PORTAL_COLLECTIONS.CLIENTES,
      userType: 'cliente',
      id: clienteSnap.id,
      data: clienteSnap.data() || {},
    };
  }

  const atletaSnap = await dbSvc.collection(PORTAL_COLLECTIONS.ATLETAS).doc(String(userId)).get();
  if (atletaSnap.exists) {
    return {
      collectionName: PORTAL_COLLECTIONS.ATLETAS,
      userType: 'atleta',
      id: atletaSnap.id,
      data: atletaSnap.data() || {},
    };
  }

  return null;
}

export async function getPortalCredentials(userId, dbOverride = null) {
  if (!userId) return null;
  const dbSvc = getDb(dbOverride);
  const snapshot = await dbSvc
    .collection(PORTAL_COLLECTIONS.CREDENTIALS)
    .doc(String(userId))
    .get();
  if (!snapshot.exists) return null;
  return snapshot.data() || null;
}

/**
 * Construye el documento de credenciales con salt individual y hash scrypt
 * sin conservar nunca la contraseña original.
 */
export function buildPortalCredentialsDoc({ userId, email, password, actor = null, isReset = false }) {
  const salt = createSalt();
  const passwordHash = hashPassword(password, salt);
  const nowIso = new Date().toISOString();

  return {
    userId: String(userId),
    email: normalizeEmail(email),
    salt,
    passwordHash,
    algorithm: 'scrypt',
    active: true,
    failedAttempts: 0,
    lockedUntil: null,
    passwordUpdatedAt: nowIso,
    passwordUpdatedBy: actor?.uid || null,
    passwordUpdatedByEmail: actor?.email || null,
    ...(isReset ? {} : { createdAt: nowIso, createdBy: actor?.uid || null }),
    updatedAt: nowIso,
  };
}

export async function upsertPortalCredentials({ userId, email, password, actor = null, isReset = false }, dbOverride = null) {
  const dbSvc = getDb(dbOverride);
  const credRef = dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(String(userId));
  const payload = buildPortalCredentialsDoc({ userId, email, password, actor, isReset });
  await credRef.set(payload, { merge: true });
  return {
    userId: String(userId),
    email: payload.email,
    active: true,
    passwordUpdatedAt: payload.passwordUpdatedAt,
  };
}

/**
 * Protección contra fuerza bruta (en memoria + respaldo persistente en credenciales).
 */
export function checkMemoryRateLimit(key) {
  const now = Date.now();
  const bucket = loginAttemptBuckets.get(key);
  if (!bucket) return { blocked: false, retryAfterSeconds: 0 };

  if (bucket.lockedUntil && bucket.lockedUntil > now) {
    return {
      blocked: true,
      retryAfterSeconds: Math.ceil((bucket.lockedUntil - now) / 1000),
    };
  }

  if (now - bucket.firstAttemptAt > LOCKOUT_MINUTES * 60 * 1000) {
    loginAttemptBuckets.delete(key);
    return { blocked: false, retryAfterSeconds: 0 };
  }

  return { blocked: false, retryAfterSeconds: 0 };
}

export function recordMemoryLoginFailure(key) {
  const now = Date.now();
  const bucket = loginAttemptBuckets.get(key) || {
    attempts: 0,
    firstAttemptAt: now,
    lockedUntil: null,
  };

  if (now - bucket.firstAttemptAt > LOCKOUT_MINUTES * 60 * 1000) {
    bucket.attempts = 0;
    bucket.firstAttemptAt = now;
    bucket.lockedUntil = null;
  }

  bucket.attempts += 1;
  if (bucket.attempts >= MAX_LOGIN_ATTEMPTS) {
    bucket.lockedUntil = now + LOCKOUT_MINUTES * 60 * 1000;
  }

  loginAttemptBuckets.set(key, bucket);
  return bucket;
}

export function clearMemoryLoginFailures(key) {
  loginAttemptBuckets.delete(key);
}

export async function recordCredentialLoginFailure(userId, currentCred = null, dbOverride = null) {
  const dbSvc = getDb(dbOverride);
  const now = Date.now();
  const attempts = Number(currentCred?.failedAttempts || 0) + 1;
  const lockedUntil =
    attempts >= MAX_LOGIN_ATTEMPTS
      ? new Date(now + LOCKOUT_MINUTES * 60 * 1000).toISOString()
      : null;

  await dbSvc
    .collection(PORTAL_COLLECTIONS.CREDENTIALS)
    .doc(String(userId))
    .set(
      {
        failedAttempts: attempts,
        lockedUntil,
        updatedAt: new Date(now).toISOString(),
      },
      { merge: true }
    );
}

export async function recordCredentialLoginSuccess(userId, dbOverride = null) {
  const dbSvc = getDb(dbOverride);
  const nowIso = new Date().toISOString();
  await dbSvc
    .collection(PORTAL_COLLECTIONS.CREDENTIALS)
    .doc(String(userId))
    .set(
      {
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: nowIso,
        updatedAt: nowIso,
      },
      { merge: true }
    );
}

export async function createPortalSession(userId, dbOverride = null) {
  const dbSvc = getDb(dbOverride);
  const token = createSessionToken();
  const tokenHash = hashSessionToken(token);
  const nowIso = new Date().toISOString();
  const expiresAt = nowPlusDays(SESSION_EXPIRY_DAYS).toISOString();
  const sessionRef = dbSvc.collection(PORTAL_COLLECTIONS.SESSIONS).doc();

  await sessionRef.set({
    userId: String(userId),
    tokenHash,
    createdAt: nowIso,
    expiresAt,
    active: true,
    lastSeenAt: nowIso,
    updatedAt: nowIso,
  });

  return {
    sessionId: sessionRef.id,
    token,
    expiresAt,
  };
}

/**
 * Revoca todas las sesiones activas de un miembro (al cambiar contraseña, suspender o eliminar)
 * y marca `revokedBefore` en credenciales para impedir la reutilización de sesiones previas.
 */
export async function revokeAllPortalSessionsForUser(userId, reason = 'admin_revoked', dbOverride = null) {
  if (!userId) return 0;
  const dbSvc = getDb(dbOverride);
  const cleanUserId = String(userId);
  const snap = await dbSvc
    .collection(PORTAL_COLLECTIONS.SESSIONS)
    .where('userId', '==', cleanUserId)
    .get();

  const nowIso = new Date().toISOString();
  let revokedCount = 0;

  for (const docSnap of snap.docs || []) {
    const data = docSnap.data() || {};
    if (data.active !== false) {
      await docSnap.ref.update({
        active: false,
        revokedAt: nowIso,
        revokedReason: reason,
        updatedAt: nowIso,
      });
      revokedCount += 1;
    }
  }

  // Marca temporal de revocación global en credenciales (defensa contra carreras/caché)
  try {
    const credRef = dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanUserId);
    const credSnap = await credRef.get();
    if (credSnap.exists) {
      await credRef.update({
        revokedBefore: nowIso,
        updatedAt: nowIso,
      });
    }
  } catch (_) {
    // No bloquear si el miembro no tenía documento de credenciales
  }

  return revokedCount;
}

/**
 * Valida detalladamente la sesión del portal desde la cookie HttpOnly `portal-user-session`.
 * - Rechaza cualquier sesión administrativa (`eliseos_session` / `auth-token` nunca se leen aquí).
 * - Comprueba revocación explícita, expiración, marca temporal `revokedBefore`/`passwordUpdatedAt`,
 *   y estado real del miembro y sus credenciales en cada solicitud.
 */
export async function validatePortalSession(req, dbOverride = null) {
  const token = getCookieValue(req, PORTAL_COOKIE_NAME);
  if (!token) {
    return { valid: false, reason: 'missing_token', hadCookie: false, session: null };
  }

  const dbSvc = getDb(dbOverride);
  const tokenHash = hashSessionToken(token);
  const snap = await dbSvc
    .collection(PORTAL_COLLECTIONS.SESSIONS)
    .where('tokenHash', '==', tokenHash)
    .limit(1)
    .get();

  if (snap.empty) {
    return { valid: false, reason: 'session_not_found', hadCookie: true, session: null };
  }

  const sessionDoc = snap.docs[0];
  const sessionData = sessionDoc.data() || {};

  if (sessionData.active !== true || sessionData.revokedAt || sessionData.closedAt) {
    return { valid: false, reason: 'session_revoked', hadCookie: true, session: null };
  }

  const expiresAt = timestampToDate(sessionData.expiresAt);
  const now = new Date();
  if (!expiresAt || expiresAt <= now) {
    await sessionDoc.ref.update({
      active: false,
      revokedReason: 'expired',
      updatedAt: now.toISOString(),
    });
    return { valid: false, reason: 'session_expired', hadCookie: true, session: null };
  }

  // Verificar estado real de la ficha del miembro y de sus credenciales
  const [member, credentials] = await Promise.all([
    getMemberById(sessionData.userId, dbSvc),
    getPortalCredentials(sessionData.userId, dbSvc),
  ]);

  if (
    !member ||
    !isMemberRecordActive(member.data) ||
    !credentials ||
    credentials.active === false ||
    !credentials.passwordHash ||
    !credentials.salt
  ) {
    await sessionDoc.ref.update({
      active: false,
      revokedAt: now.toISOString(),
      revokedReason: 'account_inactive_or_revoked',
      updatedAt: now.toISOString(),
    });
    return { valid: false, reason: 'account_inactive_or_revoked', hadCookie: true, session: null };
  }

  // Verificar que la sesión no haya sido emitida antes de una revocación global o rotación de contraseña
  const sessionCreatedAt = timestampToDate(sessionData.createdAt);
  const revokedBefore = timestampToDate(credentials.revokedBefore);
  const passwordUpdatedAt = timestampToDate(credentials.passwordUpdatedAt);

  if (
    sessionCreatedAt &&
    ((revokedBefore && revokedBefore > sessionCreatedAt) ||
      (passwordUpdatedAt && passwordUpdatedAt > sessionCreatedAt))
  ) {
    await sessionDoc.ref.update({
      active: false,
      revokedAt: now.toISOString(),
      revokedReason: 'credentials_rotated',
      updatedAt: now.toISOString(),
    });
    return { valid: false, reason: 'session_revoked', hadCookie: true, session: null };
  }

  await sessionDoc.ref.update({
    lastSeenAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });

  return {
    valid: true,
    reason: 'valid',
    hadCookie: true,
    session: {
      id: sessionDoc.id,
      ...sessionData,
      userId: String(sessionData.userId),
      userType: member.userType,
      collectionName: member.collectionName,
    },
  };
}

/**
 * Compatibilidad: retorna el objeto de sesión o `null`.
 */
export async function getSessionFromRequest(req, dbOverride = null) {
  const result = await validatePortalSession(req, dbOverride);
  return result.valid ? result.session : null;
}

/**
 * Helper fail-closed para APIs del Portal de Atletas:
 * aplica `Cache-Control: no-store`, valida la sesión y limpia cookies revocadas/inválidas.
 */
export async function requirePortalSession(req, res, dbOverride = null) {
  applyPortalNoStoreHeaders(res);
  const validation = await validatePortalSession(req, dbOverride);
  if (!validation.valid || !validation.session?.userId) {
    if (validation.hadCookie && res && typeof res.setHeader === 'function') {
      res.setHeader('Set-Cookie', buildClearSessionCookie());
    }
    res.status(401).json({ error: 'Sesión no válida' });
    return null;
  }
  return validation.session;
}

export async function closeSessionFromRequest(req, dbOverride = null) {
  const token = getCookieValue(req, PORTAL_COOKIE_NAME);
  if (!token) return;

  const dbSvc = getDb(dbOverride);
  const tokenHash = hashSessionToken(token);
  const snap = await dbSvc
    .collection(PORTAL_COLLECTIONS.SESSIONS)
    .where('tokenHash', '==', tokenHash)
    .limit(1)
    .get();

  if (!snap.empty) {
    const nowIso = new Date().toISOString();
    await snap.docs[0].ref.update({
      active: false,
      closedAt: nowIso,
      updatedAt: nowIso,
    });
  }
}

export async function logMemberAccessAudit(
  { action, clienteId, actor = null, details = {} },
  dbOverride = null
) {
  const dbSvc = getDb(dbOverride);
  const nowIso = new Date().toISOString();
  await dbSvc.collection(PORTAL_COLLECTIONS.AUDIT).doc().set({
    action,
    clienteId: String(clienteId || ''),
    actorUid: actor?.uid || null,
    actorEmail: actor?.email || null,
    actorName: actor?.nombre || actor?.email || null,
    details,
    timestamp: nowIso,
  });
}

async function getSucursalNames(userData, dbSvc) {
  const sucursalesIds = Array.isArray(userData?.sucursales)
    ? userData.sucursales
    : userData?.sucursal
      ? [userData.sucursal]
      : [];

  if (sucursalesIds.length === 0) return [];

  const names = await Promise.all(
    sucursalesIds.map(async (sucursalId) => {
      if (typeof sucursalId === 'string' && sucursalId.length > 25) return sucursalId;
      const sucursalDoc = await dbSvc
        .collection(PORTAL_COLLECTIONS.SUCURSALES)
        .doc(String(sucursalId))
        .get();
      if (sucursalDoc.exists) {
        const data = sucursalDoc.data() || {};
        return data.name || data.nombre || String(sucursalId);
      }
      return String(sucursalId);
    })
  );

  return names;
}

async function getUserPackagesData(userId, collectionName, dbSvc) {
  const ref = dbSvc.collection(collectionName).doc(String(userId)).collection('paquetesAsignados');
  let snapshot;
  try {
    snapshot = await ref.orderBy('fechaAsignacion', 'desc').get();
  } catch {
    snapshot = await ref.get();
  }

  const rawPackages = (snapshot.docs || []).map((packageDoc) => ({
    id: packageDoc.id,
    ...(packageDoc.data() || {}),
  }));

  const missingPkgIds = Array.from(
    new Set(
      rawPackages
        .filter((pkg) => pkg.validityDays === undefined && pkg.idPaquete)
        .map((pkg) => String(pkg.idPaquete))
    )
  );
  const catalogValidityMap = {};
  await Promise.all(
    missingPkgIds.map(async (pkgId) => {
      try {
        const snap = await dbSvc.collection('packages').doc(pkgId).get();
        if (snap.exists) {
          const v = snap.data()?.validityDays;
          const n = Number(v);
          catalogValidityMap[pkgId] = Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
        }
      } catch {
        // Ignorar fallo individual de catálogo
      }
    })
  );

  return rawPackages.map((pkg) => {
    let validityDays = null;
    if (pkg.validityDays !== undefined) {
      const n = Number(pkg.validityDays);
      validityDays = Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
    } else if (pkg.idPaquete && String(pkg.idPaquete) in catalogValidityMap) {
      validityDays = catalogValidityMap[String(pkg.idPaquete)];
    }

    return {
      id: pkg.id,
      idPaquete: pkg.idPaquete || null,
      nombre: pkg.nombre || 'Paquete',
      descripcion: pkg.descripcion || '',
      tipo: pkg.tipo || null,
      precioFinal: pkg.precioFinal || null,
      precioOriginal: pkg.precioOriginal || null,
      descuento: pkg.descuento || null,
      status: pkg.status || null,
      activo: pkg.activo ?? null,
      validityDays,
      numeroServicios: pkg.numeroServicios || 0,
      sessionsTaken: pkg.sessionsTaken ? pkg.sessionsTaken.length : 0,
      fechaAsignacion: timestampToISO(pkg.fechaAsignacion),
      sucursalId: pkg.sucursalId || null,
    };
  });
}

async function getUserActivitiesData(userId, collectionName, dbSvc) {
  const ref = dbSvc.collection(collectionName).doc(String(userId)).collection('clasesAsignadas');
  let snapshot;

  try {
    snapshot = await ref.orderBy('fechaAsignacion', 'desc').limit(20).get();
  } catch {
    try {
      snapshot = await ref.get();
    } catch {
      return [];
    }
  }

  const activities = await Promise.all(
    (snapshot.docs || []).map(async (activityDoc) => {
      const activity = activityDoc.data() || {};
      let classData = null;

      if (activity.idClase) {
        try {
          const classDoc = await dbSvc
            .collection(PORTAL_COLLECTIONS.CLASES)
            .doc(String(activity.idClase))
            .get();
          if (classDoc.exists) {
            const data = classDoc.data() || {};
            classData = {
              nombre: data.nombre || 'Actividad',
              tipo: data.tipo || null,
              instructor: data.instructor || null,
              modoProgramacion: data.modoProgramacion || 'recurrente',
              diasSemana: Array.isArray(data.diasSemana) ? data.diasSemana : [],
              horaInicio: data.horaInicio || null,
              fechaEspecifica: data.fechaEspecifica || null,
              horaEspecifica: data.horaEspecifica || null,
              fechasEspecificas: Array.isArray(data.fechasEspecificas) ? data.fechasEspecificas : [],
              ubicacion: data.ubicacion || null,
            };
          }
        } catch {
          // Class doc fetch failed, skip
        }
      }

      return {
        id: activityDoc.id,
        idClase: activity.idClase || null,
        nombre: activity.nombre || null,
        estado: activity.estado || null,
        origenRegistro: activity.origenRegistro || null,
        fechaAsignacion: timestampToISO(activity.fechaAsignacion),
        fechaAsignacionString: activity.fechaAsignacionString || null,
        fechaEvaluacion: activity.fechaEvaluacion || null,
        classData,
      };
    })
  );

  const filtered = activities.filter((activity) => Boolean(activity.classData));
  filtered.sort((a, b) => (b.fechaAsignacion || '').localeCompare(a.fechaAsignacion || ''));
  return filtered;
}

export async function getPortalDashboardData(userId, dbOverride = null) {
  const dbSvc = getDb(dbOverride);
  const user = await getMemberById(userId, dbSvc);
  if (!user) return null;

  const userData = user.data || {};
  const fullName = `${userData.nombre || ''} ${userData.apellidoPaterno || ''} ${userData.apellidoMaterno || ''}`.trim();

  const [sucursales, packages, activities] = await Promise.all([
    getSucursalNames(userData, dbSvc),
    getUserPackagesData(userId, user.collectionName, dbSvc),
    getUserActivitiesData(userId, user.collectionName, dbSvc),
  ]);

  return {
    user: {
      id: String(userId),
      type: user.userType,
      name: fullName || userData.nombre || 'Miembro',
      ocupacion: userData.ocupacion || userData.deporte || 'Sin especificar',
      status: userData.status || 'active',
      foto: userData.foto || null,
      email: userData.email || 'Sin email',
      telefonoContacto: userData.telefonoContacto || userData.telefono || 'Sin telefono',
      telefonoEmergencia: userData.telefonoEmergencia || 'Sin telefono',
      nombreContactoEmergencia: userData.nombreContactoEmergencia || null,
      fechaNacimiento: userData.fechaNacimiento || null,
      edad: userData.edad || null,
      genero: userData.genero || null,
      ladoDominante: userData.ladoDominante || null,
      responsable: userData.responsable || null,
      sucursales,
      deporte: userData.deporte || null,
      categoria: userData.categoria || null,
      plataformaFitness: userData.plataformaFitness || null,
    },
    packages,
    activities,
  };
}
