/**
 * Endpoint: /api/auth/session
 * - POST: Intercambia un Firebase ID token válido por una Session Cookie HttpOnly firmada (`eliseos_session`).
 * - GET: Devuelve la sesión actual verificada y los permisos efectivos (limpia cookies obsoletas si falla).
 * - DELETE: Cierra la sesión limpiando la cookie HttpOnly y cookies heredadas.
 */

import { adminAuth } from '../../../core/firebase/admin';
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  serializeCookie,
  buildClearSessionCookies,
  buildAuthenticatedUserFromClaims,
  verifyServerSession,
  hasAnyAuthRelatedCookie,
  sanitizeUserForClient,
} from '../../../../lib/server/authSession';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');

  if (req.method === 'GET') {
    const session = await verifyServerSession(req);
    if (!session.authenticated || !session.user) {
      if (hasAnyAuthRelatedCookie(req)) {
        res.setHeader('Set-Cookie', buildClearSessionCookies());
      }
      return res.status(401).json({
        authenticated: false,
        user: null,
        reason: session.reason,
      });
    }
    return res.status(200).json({
      authenticated: true,
      user: sanitizeUserForClient(session.user),
    });
  }

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', buildClearSessionCookies());
    return res.status(200).json({ success: true });
  }

  if (req.method === 'POST') {
    try {
      const { idToken } = req.body || {};
      if (!idToken || typeof idToken !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'ID token requerido.',
        });
      }

      if (!adminAuth) {
        return res.status(500).json({
          success: false,
          error: 'Servicio de autenticación no disponible en el servidor.',
        });
      }

      const decoded = await adminAuth.verifyIdToken(idToken, true);
      const authUser = await buildAuthenticatedUserFromClaims(decoded);

      if (!authUser) {
        return res.status(403).json({
          success: false,
          error: 'Tu cuenta no está registrada o ha sido desactivada. Contacta al administrador.',
        });
      }

      const sessionCookie = await adminAuth.createSessionCookie(idToken, {
        expiresIn: SESSION_MAX_AGE_SECONDS * 1000,
      });

      res.setHeader('Set-Cookie', [
        serializeCookie(SESSION_COOKIE_NAME, sessionCookie, SESSION_MAX_AGE_SECONDS, { httpOnly: true }),
        // Limpiar cookies manipulables heredadas
        serializeCookie('auth-token', '', 0, { httpOnly: false }),
        serializeCookie('auth-role', '', 0, { httpOnly: false }),
      ]);

      return res.status(200).json({
        success: true,
        user: sanitizeUserForClient(authUser),
      });
    } catch (error) {
      console.error('[api/auth/session] Error creando sesión:', error?.code || error?.message);
      return res.status(401).json({
        success: false,
        error: 'No se pudo verificar la sesión. Vuelve a iniciar sesión.',
      });
    }
  }

  res.setHeader('Allow', 'GET, POST, DELETE');
  return res.status(405).json({ error: 'Método no permitido' });
}
