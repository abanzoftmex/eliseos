/**
 * Motor seguro de enlaces compartidos clínicos (Elíseos).
 *
 * Seguridad:
 * - Tokens criptográficamente seguros de 192 bits (`crypto.randomBytes(24).toString('base64url')`),
 *   generados exclusivamente con CSPRNG de Node.js.
 * - Solo almacena `sha256(token)` como ID del documento en `shortUrls/{tokenHash}` (el token en claro
 *   nunca se persiste en Firestore).
 * - Expiración obligatoria (`expiresAt`, default 72h, máximo 168h).
 * - Revocación explícita (`revoked: true`, `revokedAt`, `revokedBy`) y rotación automática al re-compartir.
 * - Transición compatible con enlaces históricos v1 (sin `tokenVersion: 2`): aceptados solo dentro
 *   de una ventana de transición de 30 días desde `createdAt` y si no están revocados.
 * - Protección contra enumeración: rate limiter por IP + respuestas 404 uniformes.
 * - Minimización de datos: nunca expone `email`, `telefono`, `clienteId`, `consultaId` ni `contacto`.
 */

import crypto from 'node:crypto';
import { isSafeDocId } from './inputValidation.js';

export const DEFAULT_SHARE_TTL_HOURS = 72;
export const MIN_SHARE_TTL_HOURS = 1;
export const MAX_SHARE_TTL_HOURS = 168;
export const LEGACY_LINK_TRANSITION_DAYS = 30;
export const ALLOWED_CONSULTA_TYPES = new Set(['normal', 'atleta']);

const RATE_LIMIT_MAX_FAILURES = 20;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const UNIFORM_NOT_FOUND_ERROR = 'Enlace no encontrado, expirado o revocado.';

const shareFailureBuckets = new Map();

const DIRECT_PII_KEYS = new Set([
  'contacto',
  'contactoEmergencia',
  'email',
  'correo',
  'telefono',
  'telefonoContacto',
  'telefonoEmergencia',
  'nombreContactoEmergencia',
  'direccion',
  'curp',
  'rfc',
]);

export function generateSecureShareToken() {
  return crypto.randomBytes(24).toString('base64url');
}

export function hashShareToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function applyShareSecurityHeaders(res) {
  if (!res || typeof res.setHeader !== 'function') return;
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

export function extractClientIp(req) {
  const xff = req?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim().slice(0, 64);
  }
  return String(req?.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export function checkShareLinkRateLimit(clientKey, nowMs = Date.now()) {
  const key = String(clientKey || 'unknown');
  const bucket = shareFailureBuckets.get(key);
  if (!bucket) return { blocked: false, retryAfterSeconds: 0 };

  if (nowMs - bucket.windowStart > RATE_LIMIT_WINDOW_MS) {
    shareFailureBuckets.delete(key);
    return { blocked: false, retryAfterSeconds: 0 };
  }

  if (bucket.failures >= RATE_LIMIT_MAX_FAILURES) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((bucket.windowStart + RATE_LIMIT_WINDOW_MS - nowMs) / 1000)
    );
    return { blocked: true, retryAfterSeconds };
  }

  return { blocked: false, retryAfterSeconds: 0 };
}

export function recordShareLinkFailure(clientKey, nowMs = Date.now()) {
  const key = String(clientKey || 'unknown');
  const existing = shareFailureBuckets.get(key);
  if (!existing || nowMs - existing.windowStart > RATE_LIMIT_WINDOW_MS) {
    const next = { failures: 1, windowStart: nowMs };
    shareFailureBuckets.set(key, next);
    return next;
  }
  existing.failures += 1;
  return existing;
}

export function clearShareLinkRateLimit(clientKey) {
  if (clientKey) {
    shareFailureBuckets.delete(String(clientKey));
  } else {
    shareFailureBuckets.clear();
  }
}

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === 'function') return value.toDate();
  if (typeof value?._seconds === 'number') return new Date(value._seconds * 1000);
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function toIso(value) {
  const d = toDate(value);
  return d ? d.toISOString() : null;
}

/**
 * Elimina campos de contacto/PII directa de las respuestas clínicas antes de exponerlas
 * a través de un enlace compartido.
 */
export function sanitizeClinicalAnswersForShare(answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return {};
  }
  const clean = {};
  for (const [key, val] of Object.entries(answers)) {
    if (DIRECT_PII_KEYS.has(key)) continue;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const nested = {};
      for (const [nk, nv] of Object.entries(val)) {
        if (DIRECT_PII_KEYS.has(nk)) continue;
        nested[nk] = nv;
      }
      clean[key] = nested;
    } else {
      clean[key] = val;
    }
  }
  return clean;
}

function clampTtlHours(ttlHours) {
  const parsed = Number(ttlHours);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_SHARE_TTL_HOURS;
  return Math.min(MAX_SHARE_TTL_HOURS, Math.max(MIN_SHARE_TTL_HOURS, Math.floor(parsed)));
}

/**
 * Crea un enlace clínico seguro v2 con token CSPRNG y expiración.
 * Revoca enlaces previos activos de la misma consulta (rotación limpia).
 */
export async function createClinicalShareLink(
  { consultaId, type = 'normal', ttlHours = DEFAULT_SHARE_TTL_HOURS, actor, baseUrl = '' },
  dbSvc
) {
  if (!isSafeDocId(consultaId)) {
    return { status: 400, body: { error: 'Se requiere un consultaId válido' } };
  }
  const cleanConsultaId = consultaId.trim();

  const cleanType =
    type === undefined || type === null || type === '' ? 'normal' : String(type).trim();
  if (!ALLOWED_CONSULTA_TYPES.has(cleanType)) {
    return {
      status: 400,
      body: { error: 'Tipo de consulta inválido. Valores permitidos: normal | atleta' },
    };
  }

  const consultaSnap = await dbSvc.collection('consultas').doc(cleanConsultaId).get();
  if (!consultaSnap.exists) {
    return { status: 404, body: { error: 'Consulta no encontrada.' } };
  }
  const consultaData = consultaSnap.data() || {};

  const now = new Date();
  const nowIso = now.toISOString();
  const effectiveTtlHours = clampTtlHours(ttlHours);
  const expiresAt = new Date(now.getTime() + effectiveTtlHours * 60 * 60 * 1000).toISOString();

  // Revocar enlaces previos activos para esta consulta (evita acumulación de tokens vigentes)
  const existingSnap = await dbSvc
    .collection('shortUrls')
    .where('consultaId', '==', cleanConsultaId)
    .get();

  for (const prevDoc of existingSnap.docs || []) {
    const prevData = prevDoc.data() || {};
    if (prevData.revoked !== true) {
      await prevDoc.ref.update({
        revoked: true,
        revokedAt: nowIso,
        revokedBy: actor?.uid || null,
        revokedReason: 'rotated',
      });
    }
  }

  const rawToken = generateSecureShareToken();
  const tokenHash = hashShareToken(rawToken);

  const shortUrlDoc = {
    consultaId: cleanConsultaId,
    clienteId: consultaData.clienteId || null,
    type: cleanType,
    tokenVersion: 2,
    expiresAt,
    revoked: false,
    revokedAt: null,
    revokedBy: null,
    createdBy: actor?.uid || null,
    createdAt: nowIso,
    views: 0,
  };

  await dbSvc.collection('shortUrls').doc(tokenHash).set(shortUrlDoc);

  const rutaTipo = cleanType === 'atleta' ? 'citas-deportivas' : 'citas';
  const cleanBaseUrl = String(baseUrl || '').replace(/\/+$/, '');
  const shortUrl = `${cleanBaseUrl}/f/${rutaTipo}/${rawToken}`;

  return {
    status: 200,
    body: {
      shortCode: rawToken,
      shortUrl,
      expiresAt,
      existing: false,
    },
  };
}

/**
 * Revoca todos los enlaces compartidos asociados a una consulta sin eliminar el historial clínico.
 */
export async function revokeClinicalShareLinks({ consultaId, actor }, dbSvc) {
  if (!isSafeDocId(consultaId)) {
    return { status: 400, body: { error: 'Se requiere un consultaId válido' } };
  }
  const cleanConsultaId = consultaId.trim();

  const existingSnap = await dbSvc
    .collection('shortUrls')
    .where('consultaId', '==', cleanConsultaId)
    .get();

  const docs = existingSnap.docs || [];
  if (docs.length === 0) {
    return { status: 404, body: { error: 'No se encontró un link compartido para esta consulta' } };
  }

  const nowIso = new Date().toISOString();
  let revokedCount = 0;

  for (const docSnap of docs) {
    const data = docSnap.data() || {};
    if (data.revoked !== true) {
      await docSnap.ref.update({
        revoked: true,
        revokedAt: nowIso,
        revokedBy: actor?.uid || null,
        revokedReason: 'manual_revocation',
      });
      revokedCount += 1;
    }
  }

  if (revokedCount === 0) {
    return { status: 404, body: { error: 'No se encontró un link activo para esta consulta' } };
  }

  return {
    status: 200,
    body: {
      success: true,
      message: 'Link revocado correctamente',
      revokedCount,
      deletedCount: revokedCount,
    },
  };
}

/**
 * Resuelve y valida un enlace clínico compartido (v2 por hash o v1 en ventana de transición).
 * Nunca revela si el token no existía, expiró o fue revocado (error 404 uniforme).
 */
export async function resolveClinicalShareLink(
  { code, clientIp = 'unknown', now = new Date() },
  dbSvc
) {
  const nowMs = now.getTime();
  const rate = checkShareLinkRateLimit(clientIp, nowMs);
  if (rate.blocked) {
    return {
      ok: false,
      status: 429,
      reason: 'rate_limited',
      retryAfterSeconds: rate.retryAfterSeconds,
      body: { error: 'Demasiados intentos. Intenta nuevamente más tarde.' },
    };
  }

  const failUniform = (reason) => {
    recordShareLinkFailure(clientIp, nowMs);
    return {
      ok: false,
      status: 404,
      reason,
      body: { error: UNIFORM_NOT_FOUND_ERROR },
    };
  };

  if (!isSafeDocId(code)) {
    return failUniform('invalid_format');
  }
  const cleanCode = code.trim();

  // 1. Buscar primero por hash (tokens seguros v2)
  const tokenHash = hashShareToken(cleanCode);
  let linkSnap = await dbSvc.collection('shortUrls').doc(tokenHash).get();
  let isLegacy = false;

  // 2. Fallback de transición exclusivamente para enlaces históricos v1 (tokenVersion !== 2)
  if (!linkSnap.exists) {
    const legacySnap = await dbSvc.collection('shortUrls').doc(cleanCode).get();
    if (legacySnap.exists && legacySnap.data()?.tokenVersion !== 2) {
      linkSnap = legacySnap;
      isLegacy = true;
    }
  }

  if (!linkSnap.exists) {
    return failUniform('not_found');
  }

  const linkData = linkSnap.data() || {};

  // 3. Verificar revocación
  if (linkData.revoked === true) {
    return failUniform('revoked');
  }

  // 4. Verificar expiración (v2 explícita o v1 ventana de transición de 30 días)
  let effectiveExpiresAt = null;
  if (linkData.expiresAt) {
    const expDate = toDate(linkData.expiresAt);
    if (!expDate || expDate.getTime() <= nowMs) {
      return failUniform('expired');
    }
    effectiveExpiresAt = expDate.toISOString();
  } else {
    const createdDate = toDate(linkData.createdAt);
    if (!createdDate) {
      return failUniform('legacy_missing_created_at');
    }
    const legacyExpiryMs = createdDate.getTime() + LEGACY_LINK_TRANSITION_DAYS * 24 * 60 * 60 * 1000;
    if (nowMs >= legacyExpiryMs) {
      return failUniform('legacy_expired');
    }
    effectiveExpiresAt = new Date(legacyExpiryMs).toISOString();
  }

  // 5. Validar existencia y consistencia del recurso clínico asociado
  if (!isSafeDocId(linkData.consultaId)) {
    return failUniform('invalid_consulta_ref');
  }
  const consultaSnap = await dbSvc.collection('consultas').doc(linkData.consultaId).get();
  if (!consultaSnap.exists) {
    return failUniform('resource_not_found');
  }

  const consultaData = consultaSnap.data() || {};
  if (linkData.clienteId && consultaData.clienteId && linkData.clienteId !== consultaData.clienteId) {
    return failUniform('resource_mismatch');
  }

  // 6. Cargar únicamente nombre visible y foto del paciente (nunca email/teléfono/IDs)
  let paciente = {
    nombreDisplay: 'Miembro',
    foto: null,
  };
  const ownerId = consultaData.clienteId || linkData.clienteId || null;
  if (ownerId && isSafeDocId(String(ownerId))) {
    try {
      let memberSnap = await dbSvc.collection('clientes').doc(String(ownerId)).get();
      if (!memberSnap.exists) {
        memberSnap = await dbSvc.collection('atletas').doc(String(ownerId)).get();
      }
      if (memberSnap.exists) {
        const md = memberSnap.data() || {};
        const fullName = [md.nombre, md.apellidoPaterno, md.apellidoMaterno]
          .filter(Boolean)
          .join(' ')
          .trim();
        paciente = {
          nombreDisplay: fullName || md.nombre || 'Miembro',
          foto: md.foto || null,
        };
      }
    } catch (_) {
      // Continuar con nombre genérico si no se puede leer la ficha
    }
  }

  // 7. Incrementar contador de vistas sin exponer el token
  const nextViews = Number(linkData.views || 0) + 1;
  try {
    await linkSnap.ref.update({
      views: nextViews,
      lastAccessedAt: now.toISOString(),
    });
  } catch (_) {
    // No bloquear la lectura si falla el contador
  }

  const resolvedType = ALLOWED_CONSULTA_TYPES.has(linkData.type)
    ? linkData.type
    : consultaData.type === 'atleta'
    ? 'atleta'
    : 'normal';

  return {
    ok: true,
    status: 200,
    body: {
      type: resolvedType,
      expiresAt: effectiveExpiresAt,
      legacyTransition: isLegacy,
      views: nextViews,
      consulta: {
        type: resolvedType,
        fechaEvaluacion: consultaData.fechaEvaluacion || consultaData.answers?.fechaEvaluacion || null,
        answers: sanitizeClinicalAnswersForShare(consultaData.answers || {}),
        createdAt: toIso(consultaData.createdAt),
        updatedAt: toIso(consultaData.updatedAt),
      },
      paciente,
    },
  };
}

function serializeForSsr(val) {
  if (val === null || val === undefined) return val;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.map(serializeForSsr);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = serializeForSsr(v);
    }
    return out;
  }
  return val;
}

/**
 * Loader SSR autorizado para `/compartir/consulta/[consultaId]`.
 * - Cero acceso anónimo: exige sesión interna con `clientes.clinical.view` (o MASTER),
 *   o sesión válida del Portal de Atletas del propio titular (`consulta.clienteId === portalSession.userId`).
 */
export async function loadAuthorizedConsultaForShare(context, deps = {}) {
  const { req, res, params } = context || {};
  applyShareSecurityHeaders(res);

  const consultaId = params?.consultaId;
  if (!isSafeDocId(consultaId)) {
    if (res) res.statusCode = 400;
    return {
      props: {
        unauthorized: false,
        statusCode: 400,
        error: 'Identificador de consulta inválido.',
        consulta: null,
        cliente: null,
      },
    };
  }
  const cleanConsultaId = consultaId.trim();

  const verifyInternal =
    deps.verifyServerSession || (await import('./authSession.js')).verifyServerSession;
  const validatePortal =
    deps.validatePortalSession || (await import('../portalAuth.js')).validatePortalSession;
  const dbSvc = deps.adminDb || (await import('../../src/core/firebase/admin.js')).adminDb;

  if (!dbSvc) {
    if (res) res.statusCode = 500;
    return {
      props: {
        unauthorized: false,
        statusCode: 500,
        error: 'Servicio de base de datos no disponible.',
        consulta: null,
        cliente: null,
      },
    };
  }

  const internalSession = await verifyInternal(req);
  const internalUser = internalSession?.authenticated ? internalSession.user : null;
  const staffHasClinicalPerm = Boolean(
    internalUser &&
      (internalUser.isMaster === true ||
        internalUser.permissions?.['clientes.clinical.view'] === true)
  );

  let portalUserId = null;
  if (!staffHasClinicalPerm) {
    const portalValidation = await validatePortal(req, dbSvc);
    if (portalValidation?.valid && portalValidation?.session?.userId) {
      portalUserId = String(portalValidation.session.userId);
    }
  }

  if (!internalUser && !portalUserId) {
    if (res) res.statusCode = 401;
    return {
      props: {
        unauthorized: true,
        statusCode: 401,
        error: 'Debes iniciar sesión para consultar esta ficha clínica.',
        consulta: null,
        cliente: null,
      },
    };
  }

  if (!staffHasClinicalPerm && !portalUserId) {
    if (res) res.statusCode = 403;
    return {
      props: {
        unauthorized: true,
        statusCode: 403,
        error: 'No tienes permisos clínicos para consultar esta ficha.',
        consulta: null,
        cliente: null,
      },
    };
  }

  const consultaSnap = await dbSvc.collection('consultas').doc(cleanConsultaId).get();
  if (!consultaSnap.exists) {
    if (res) res.statusCode = 404;
    return {
      props: {
        unauthorized: false,
        statusCode: 404,
        error: 'Consulta no encontrada.',
        consulta: null,
        cliente: null,
      },
    };
  }

  const consultaData = consultaSnap.data() || {};

  if (!staffHasClinicalPerm && String(consultaData.clienteId || '') !== String(portalUserId)) {
    if (res) res.statusCode = 403;
    return {
      props: {
        unauthorized: true,
        statusCode: 403,
        error: 'No tienes autorización para consultar la ficha de otro miembro.',
        consulta: null,
        cliente: null,
      },
    };
  }

  let cliente = null;
  if (consultaData.clienteId && isSafeDocId(String(consultaData.clienteId))) {
    try {
      let clienteSnap = await dbSvc.collection('clientes').doc(String(consultaData.clienteId)).get();
      if (!clienteSnap.exists) {
        clienteSnap = await dbSvc.collection('atletas').doc(String(consultaData.clienteId)).get();
      }
      if (clienteSnap.exists) {
        const cd = clienteSnap.data() || {};
        cliente = {
          nombre: `${cd.nombre || ''} ${cd.apellidoPaterno || ''} ${cd.apellidoMaterno || ''}`.trim(),
        };
      }
    } catch (_) {
      cliente = null;
    }
  }

  return {
    props: {
      unauthorized: false,
      statusCode: 200,
      error: null,
      consulta: serializeForSsr({ id: consultaSnap.id, ...consultaData }),
      cliente,
    },
  };
}
