import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import {
  applyShareSecurityHeaders,
  createClinicalShareLink,
} from '../../../../lib/server/clinicalShareLinks.js';

/**
 * API para crear enlaces clínicos compartidos seguros (token CSPRNG + TTL + rotación)
 * POST /api/s/create
 * Body: { consultaId: string, type?: 'normal' | 'atleta', ttlHours?: number }
 * Returns: { shortCode: string, shortUrl: string, expiresAt: string, existing: boolean }
 */
export function createShortUrlCreateHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    applyShareSecurityHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clientes.clinical.edit');
    if (!actor) return;

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible.' });
    }

    try {
      const { consultaId, type, ttlHours } = req.body || {};
      const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || req.headers?.origin || '';

      const result = await createClinicalShareLink(
        { consultaId, type, ttlHours, actor, baseUrl },
        dbSvc
      );

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('Error creando enlace clínico seguro:', error?.message);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  };
}

export default createShortUrlCreateHandler();
