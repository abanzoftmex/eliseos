/**
 * Helper centralizado de autenticación para endpoints cron (fail-closed).
 *
 * Reglas:
 * - Exige método HTTP POST (405 en cualquier otro método).
 * - Exige CRON_SECRET configurado en servidor con longitud mínima de 32 caracteres (500 fail-closed).
 * - Exige cabecera `Authorization: Bearer <token>` y compara con `crypto.timingSafeEqual`
 *   validando longitudes previamente (401 ante ausencia o token inválido).
 * - Nunca registra ni devuelve el valor del secreto o del token recibido.
 */

import crypto from 'node:crypto';

export const MIN_CRON_SECRET_LENGTH = 32;

/**
 * Valida la autenticación cron de una solicitud sin escribir en `res`.
 * Útil para pruebas unitarias deterministas y reutilización.
 */
export function verifyCronSecret(req, { env = process.env } = {}) {
  if (!req || req.method !== 'POST') {
    return {
      ok: false,
      status: 405,
      allow: 'POST',
      error: 'Método no permitido',
    };
  }

  const rawSecret = env?.CRON_SECRET;
  const expectedSecret = typeof rawSecret === 'string' ? rawSecret.trim() : '';

  if (!expectedSecret || expectedSecret.length < MIN_CRON_SECRET_LENGTH) {
    console.error(
      '[cronAuth] CRON_SECRET no configurado o inferior a 32 caracteres.'
    );
    return {
      ok: false,
      status: 500,
      error: 'Error de configuración del servidor',
    };
  }

  const authHeader =
    req.headers?.authorization || req.headers?.Authorization || '';

  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'No autorizado',
    };
  }

  const receivedToken = authHeader.slice(7).trim();
  if (!receivedToken) {
    return {
      ok: false,
      status: 401,
      error: 'No autorizado',
    };
  }

  const receivedBuf = Buffer.from(receivedToken, 'utf8');
  const expectedBuf = Buffer.from(expectedSecret, 'utf8');

  if (receivedBuf.length !== expectedBuf.length) {
    return {
      ok: false,
      status: 401,
      error: 'No autorizado',
    };
  }

  const matches = crypto.timingSafeEqual(receivedBuf, expectedBuf);
  if (!matches) {
    return {
      ok: false,
      status: 401,
      error: 'No autorizado',
    };
  }

  return { ok: true, status: 200 };
}

/**
 * Guard para endpoints cron de Next.js Pages Router.
 * Retorna `true` si la solicitud está autorizada; en caso contrario envía la
 * respuesta HTTP correspondiente y retorna `false`.
 */
export function requireCronAuth(req, res, { env = process.env } = {}) {
  const result = verifyCronSecret(req, { env });
  if (result.ok) {
    return true;
  }

  if (result.status === 405 && result.allow && typeof res.setHeader === 'function') {
    res.setHeader('Allow', result.allow);
  }

  res.status(result.status).json({
    success: false,
    error: result.error,
  });
  return false;
}
