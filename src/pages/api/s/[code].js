import { adminDb } from '../../../core/firebase/admin.js';
import {
  applyShareSecurityHeaders,
  extractClientIp,
  resolveClinicalShareLink,
} from '../../../../lib/server/clinicalShareLinks.js';

/**
 * API para resolver enlaces clínicos compartidos de forma mediada por servidor (Admin SDK).
 * GET /api/s/[code]
 * - Valida token hash (v2) o transición controlada (v1), expiración, revocación y recurso asociado.
 * - Protege contra enumeración mediante rate-limit por IP y respuestas 404 uniformes.
 * - Devuelve payload clínico sanitizado sin PII de contacto ni IDs internos.
 */
export function createShortUrlResolveHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyShareSecurityHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible.' });
    }

    try {
      const { code } = req.query || {};
      const clientIp = extractClientIp(req);
      const result = await resolveClinicalShareLink(
        { code, clientIp, now: deps.now ? deps.now() : new Date() },
        dbSvc
      );

      if (result.status === 429 && result.retryAfterSeconds) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
      }

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('Error resolviendo enlace clínico:', error?.message);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  };
}

export default createShortUrlResolveHandler();
