/**
 * Autenticación segura de servidor basada en Firebase Admin SDK.
 * - Verifica session cookie HttpOnly `eliseos_session` o header `Authorization: Bearer <idToken>`.
 * - Comprueba firma, expiración y revocación (`checkRevoked = true`) en servidor.
 * - Nunca confía en cookies manipulables como `auth-role` o `auth-token`.
 * - Nunca otorga privilegios MASTER por coincidencia de correo ni `rol === 'admin'`.
 */

import { adminAuth, adminDb } from '../../src/core/firebase/admin.js';
import { resolveEffectivePermissions } from '../permissions/resolver.js';
import { isVerifiedMasterIdentity } from './masterAccounts.js';

export const SESSION_COOKIE_NAME = 'eliseos_session';
export const SESSION_MAX_AGE_SECONDS = 5 * 24 * 60 * 60; // 5 días

export function serializeCookie(name, value, maxAgeSeconds, { httpOnly = true } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'SameSite=Lax',
  ];
  if (httpOnly) parts.push('HttpOnly');
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookies() {
  return [
    serializeCookie(SESSION_COOKIE_NAME, '', 0, { httpOnly: true }),
    serializeCookie('auth-token', '', 0, { httpOnly: false }),
    serializeCookie('auth-role', '', 0, { httpOnly: false }),
  ];
}

export function parseCookiesFromHeader(cookieHeader = '') {
  const parsed = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return parsed;
  cookieHeader.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!key) return;
    try {
      parsed[key] = decodeURIComponent(rawVal);
    } catch {
      parsed[key] = rawVal;
    }
  });
  return parsed;
}

function getRequestCookies(req) {
  if (req?.cookies && typeof req.cookies === 'object' && Object.keys(req.cookies).length > 0) {
    return req.cookies;
  }
  return parseCookiesFromHeader(req?.headers?.cookie || '');
}

export function hasAnyAuthRelatedCookie(req) {
  const cookies = getRequestCookies(req);
  return Boolean(
    cookies?.[SESSION_COOKIE_NAME] ||
      cookies?.['auth-token'] ||
      cookies?.['auth-role']
  );
}

function extractSessionToken(req) {
  const cookies = getRequestCookies(req);
  const sessionCookie = cookies?.[SESSION_COOKIE_NAME];
  if (typeof sessionCookie === 'string' && sessionCookie.trim()) {
    return { type: 'session', token: sessionCookie.trim() };
  }

  const authHeader = req?.headers?.authorization || req?.headers?.Authorization || '';
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return { type: 'bearer', token: bearer };
    }
  }

  return null;
}

/**
 * Construye el contexto de usuario autenticado a partir de un token decodificado por Admin SDK.
 */
export async function buildAuthenticatedUserFromClaims(
  decodedToken,
  { dbSvc = adminDb } = {}
) {
  if (!decodedToken?.uid || !dbSvc) return null;

  const userSnap = await dbSvc.collection('users').doc(decodedToken.uid).get();
  if (!userSnap.exists) {
    return null;
  }

  const userDoc = userSnap.data() || {};
  if (userDoc.activo === false) {
    return null;
  }

  // MASTER se identifica por Custom Claim confiable (o campo espejo en servidor validado contra los 8 UIDs verificados)
  const email = decodedToken.email || userDoc.email || '';
  const hasMasterClaim = decodedToken.isMaster === true;
  const hasVerifiedMirror =
    userDoc.isMaster === true && isVerifiedMasterIdentity(decodedToken.uid, email);
  const isMaster = hasMasterClaim || hasVerifiedMirror;

  const permissions = resolveEffectivePermissions({ userDoc, isMaster });

  return {
    uid: decodedToken.uid,
    email,
    nombre: userDoc.nombre || decodedToken.name || email,
    isMaster,
    activo: true,
    rol: userDoc.rol || 'personal',
    role: userDoc.role || 'personal',
    permissionTemplate: userDoc.permissionTemplate || null,
    permissionModelVersion: userDoc.permissionModelVersion || 1,
    directorioId: userDoc.directorioId || null,
    permissions,
    userDoc,
  };
}

/**
 * Verifica criptográficamente la sesión interna en servidor y devuelve estado y motivo exacto.
 * - Comprueba expiración y revocación (`checkRevoked = true`).
 * - Rechaza cookies legacy (`auth-token`, `auth-role`) y cookies de portal (`portal-user-session`).
 */
export async function verifyServerSession(
  req,
  { authSvc = adminAuth, dbSvc = adminDb } = {}
) {
  if (!authSvc || !dbSvc) {
    console.error('[authSession] Firebase Admin SDK no está inicializado.');
    return { authenticated: false, user: null, reason: 'auth_service_unavailable' };
  }

  const cookies = getRequestCookies(req);
  const extracted = extractSessionToken(req);

  if (!extracted) {
    if (cookies?.['auth-token'] || cookies?.['auth-role']) {
      return { authenticated: false, user: null, reason: 'legacy_cookie_rejected' };
    }
    return { authenticated: false, user: null, reason: 'missing_session' };
  }

  try {
    const decoded =
      extracted.type === 'session'
        ? await authSvc.verifySessionCookie(extracted.token, true)
        : await authSvc.verifyIdToken(extracted.token, true);

    const user = await buildAuthenticatedUserFromClaims(decoded, { dbSvc });
    if (!user) {
      return { authenticated: false, user: null, reason: 'inactive_or_missing_user' };
    }

    return { authenticated: true, user, reason: 'authenticated' };
  } catch (err) {
    const code = String(err?.code || '');
    if (code === 'auth/session-cookie-expired' || code === 'auth/id-token-expired') {
      return { authenticated: false, user: null, reason: 'expired_session' };
    }
    if (code === 'auth/session-cookie-revoked' || code === 'auth/id-token-revoked') {
      return { authenticated: false, user: null, reason: 'revoked_session' };
    }
    return { authenticated: false, user: null, reason: 'invalid_session' };
  }
}

/**
 * Retorna el usuario autenticado verificado criptográficamente o `null`.
 */
export async function getAuthenticatedUser(req, deps = {}) {
  const result = await verifyServerSession(req, deps);
  return result.authenticated ? result.user : null;
}

export function sanitizeUserForClient(authUser) {
  if (!authUser) return null;
  return {
    uid: authUser.uid,
    email: authUser.email,
    nombre: authUser.nombre,
    displayName: authUser.nombre,
    isMaster: authUser.isMaster === true,
    activo: authUser.activo !== false,
    rol: authUser.rol,
    role: authUser.role,
    permissionTemplate: authUser.permissionTemplate,
    permissionModelVersion: authUser.permissionModelVersion,
    directorioId: authUser.directorioId,
    permissions: authUser.permissions,
  };
}
