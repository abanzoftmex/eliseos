/**
 * Autenticación segura de servidor basada en Firebase Admin SDK.
 * - Verifica session cookie HttpOnly `eliseos_session` o header `Authorization: Bearer <idToken>`.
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

function parseCookiesFromHeader(cookieHeader = '') {
  const parsed = {};
  if (!cookieHeader) return parsed;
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

function extractSessionToken(req) {
  const cookies = req.cookies || parseCookiesFromHeader(req.headers?.cookie || '');
  const sessionCookie = cookies?.[SESSION_COOKIE_NAME];
  if (sessionCookie) {
    return { type: 'session', token: sessionCookie };
  }

  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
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
export async function buildAuthenticatedUserFromClaims(decodedToken) {
  if (!decodedToken?.uid || !adminDb) return null;

  const userSnap = await adminDb.collection('users').doc(decodedToken.uid).get();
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
 * Retorna el usuario autenticado verificado criptográficamente o `null`.
 */
export async function getAuthenticatedUser(req) {
  if (!adminAuth || !adminDb) {
    console.error('[authSession] Firebase Admin SDK no está inicializado.');
    return null;
  }

  const extracted = extractSessionToken(req);
  if (!extracted) {
    return null;
  }

  try {
    const decoded =
      extracted.type === 'session'
        ? await adminAuth.verifySessionCookie(extracted.token, true)
        : await adminAuth.verifyIdToken(extracted.token, true);

    return await buildAuthenticatedUserFromClaims(decoded);
  } catch (err) {
    // Expirado, revocado o firma inválida -> fail-closed
    return null;
  }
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
