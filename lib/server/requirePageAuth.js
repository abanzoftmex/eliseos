/**
 * Helper centralizado de autenticación y autorización SSR (`getServerSideProps`).
 *
 * Garantías:
 * - Valida criptográficamente `eliseos_session` en servidor (firma, expiración, revocación y `activo !== false`).
 * - Nunca confía en `auth-token`, `auth-role` ni permisos enviados desde el cliente.
 * - Comprueba permisos RBAC específicos en servidor ANTES de cualquier lectura a Firestore.
 * - Limpia cookies inválidas/expiradas/revocadas al redirigir a `/login` (evita bucles).
 * - Fija `Cache-Control: private, no-store, max-age=0` para impedir caché de PII.
 */

import {
  verifyServerSession,
  buildClearSessionCookies,
  hasAnyAuthRelatedCookie,
} from './authSession.js';
import {
  hasEffectivePermission,
  hasAnyEffectivePermission,
} from '../permissions/resolver.js';

const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;

/**
 * Construye una URL base interna segura para invocaciones SSR hacia APIs locales,
 * previniendo Host Header Injection.
 */
export function buildSafeInternalBaseUrl(req, { env = process.env } = {}) {
  if (typeof env?.INTERNAL_APP_URL === 'string' && env.INTERNAL_APP_URL.trim()) {
    return env.INTERNAL_APP_URL.trim().replace(/\/$/, '');
  }

  if (typeof env?.VERCEL_URL === 'string' && env.VERCEL_URL.trim()) {
    const cleanVercel = env.VERCEL_URL.trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (SAFE_HOST_REGEX.test(cleanVercel)) {
      return `https://${cleanVercel}`;
    }
  }

  const rawHost = typeof req?.headers?.host === 'string' ? req.headers.host.trim() : '';
  if (rawHost && SAFE_HOST_REGEX.test(rawHost) && !rawHost.includes('..')) {
    const protoHeader = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
    const isLocalHost =
      rawHost.startsWith('localhost') || rawHost.startsWith('127.0.0.1');
    const protocol =
      isLocalHost
        ? 'http'
        : protoHeader === 'http' || protoHeader === 'https'
          ? protoHeader
          : env?.NODE_ENV === 'production'
            ? 'https'
            : 'http';
    return `${protocol}://${rawHost}`;
  }

  const port = Number(env?.PORT) || 3000;
  return `http://127.0.0.1:${port}`;
}

/**
 * Guard SSR para `getServerSideProps`.
 *
 * @param {object} context - Contexto de Next.js `getServerSideProps`
 * @param {object} [options]
 * @param {string|null} [options.permission] - Permiso único requerido
 * @param {string[]|null} [options.anyPermissions] - Lista OR de permisos aceptados
 * @param {string} [options.unauthorizedDestination='/dashboard'] - Redirección ante 403
 * @param {object} [deps] - Dependencias inyectables para pruebas unitarias (`{ authSvc, dbSvc }`)
 */
export async function requirePageAuth(
  context,
  {
    permission = null,
    anyPermissions = null,
    unauthorizedDestination = '/dashboard',
  } = {},
  deps = {}
) {
  const req = context?.req;
  const res = context?.res;

  if (res && typeof res.setHeader === 'function') {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
  }

  const session = await verifyServerSession(req, deps);
  if (!session.authenticated || !session.user) {
    if (res && typeof res.setHeader === 'function' && hasAnyAuthRelatedCookie(req)) {
      res.setHeader('Set-Cookie', buildClearSessionCookies());
    }
    return {
      authorized: false,
      reason: session.reason,
      result: {
        redirect: {
          destination: '/login',
          permanent: false,
        },
      },
    };
  }

  const actor = session.user;

  if (permission) {
    const ok = hasEffectivePermission(actor.permissions, permission, actor.isMaster);
    if (!ok) {
      return {
        authorized: false,
        reason: 'forbidden',
        result: {
          redirect: {
            destination: unauthorizedDestination,
            permanent: false,
          },
        },
      };
    }
  } else if (Array.isArray(anyPermissions) && anyPermissions.length > 0) {
    const ok = hasAnyEffectivePermission(actor.permissions, anyPermissions, actor.isMaster);
    if (!ok) {
      return {
        authorized: false,
        reason: 'forbidden',
        result: {
          redirect: {
            destination: unauthorizedDestination,
            permanent: false,
          },
        },
      };
    }
  }

  return {
    authorized: true,
    reason: 'authorized',
    actor,
    cookieHeader: typeof req?.headers?.cookie === 'string' ? req.headers.cookie : '',
  };
}
