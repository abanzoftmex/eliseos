/**
 * Endpoint: POST /api/portal-usuarios/login
 * Inicio de sesión directo e independiente para Miembros del Portal.
 *
 * - Valida correo + contraseña contra `portalUserCredentials/{clienteId}` (scrypt + timingSafeEqual) vía Admin SDK.
 * - NO utiliza Firebase Authentication ni `eliseos_session`.
 * - Respuestas genéricas ante credenciales inválidas (no expone si un correo existe).
 * - Protección frente a fuerza bruta en memoria y persistente en credenciales.
 */

import { adminDb } from '../../../core/firebase/admin.js';
import {
  buildSessionCookie,
  createPortalSession,
  findPortalUserByEmail,
  getPortalCredentials,
  normalizeEmail,
  verifyPassword,
  isMemberRecordActive,
  checkMemoryRateLimit,
  recordMemoryLoginFailure,
  clearMemoryLoginFailures,
  recordCredentialLoginFailure,
  recordCredentialLoginSuccess,
} from '../../../../lib/portalAuth.js';

const GENERIC_INVALID_ERROR = 'Correo o contraseña incorrectos.';

function getClientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req?.socket?.remoteAddress || 'unknown';
}

export function createPortalLoginHandler(deps = {}) {
  const getDbSvc = () => deps.adminDb || adminDb;

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    try {
      const email = normalizeEmail(req.body?.email);
      const password = String(req.body?.password || '');

      if (!email || !password) {
        return res.status(400).json({ error: 'Ingresa tu correo y contraseña.' });
      }

      const rateKey = `${getClientIp(req)}::${email}`;
      const memLimit = checkMemoryRateLimit(rateKey);
      if (memLimit.blocked) {
        return res.status(429).json({
          error: 'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.',
        });
      }

      const dbSvc = getDbSvc();
      const userRecord = await findPortalUserByEmail(email, dbSvc);

      // Si no existe o hay duplicados ambiguos: respuesta genérica sin revelar existencia
      if (!userRecord || userRecord.ambiguous) {
        recordMemoryLoginFailure(rateKey);
        return res.status(401).json({ error: GENERIC_INVALID_ERROR });
      }

      // Verificar que el miembro esté activo y con acceso al portal habilitado
      if (!isMemberRecordActive(userRecord.data)) {
        recordMemoryLoginFailure(rateKey);
        return res.status(401).json({ error: GENERIC_INVALID_ERROR });
      }

      const credentials = await getPortalCredentials(userRecord.userId, dbSvc);
      if (
        !credentials ||
        credentials.active === false ||
        !credentials.passwordHash ||
        !credentials.salt
      ) {
        recordMemoryLoginFailure(rateKey);
        return res.status(401).json({ error: GENERIC_INVALID_ERROR });
      }

      // Verificar bloqueo persistente por fuerza bruta
      if (credentials.lockedUntil) {
        const lockedDate = new Date(credentials.lockedUntil);
        if (!Number.isNaN(lockedDate.getTime()) && lockedDate > new Date()) {
          return res.status(429).json({
            error: 'Cuenta temporalmente bloqueada por demasiados intentos fallidos. Intenta nuevamente más tarde.',
          });
        }
      }

      const isValid = verifyPassword(password, credentials.salt, credentials.passwordHash);
      if (!isValid) {
        recordMemoryLoginFailure(rateKey);
        await recordCredentialLoginFailure(userRecord.userId, credentials, dbSvc);
        return res.status(401).json({ error: GENERIC_INVALID_ERROR });
      }

      // Login exitoso
      clearMemoryLoginFailures(rateKey);
      await recordCredentialLoginSuccess(userRecord.userId, dbSvc);

      const session = await createPortalSession(userRecord.userId, dbSvc);
      res.setHeader('Set-Cookie', buildSessionCookie(session.token));

      return res.status(200).json({
        success: true,
        userName: userRecord.fullName,
      });
    } catch (error) {
      console.error('[api/portal-usuarios/login] Error:', error?.code || error?.message);
      return res.status(500).json({ error: 'Error interno al iniciar sesión.' });
    }
  };
}

export default createPortalLoginHandler();
