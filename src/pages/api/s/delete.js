import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import {
  applyShareSecurityHeaders,
  revokeClinicalShareLinks,
} from '../../../../lib/server/clinicalShareLinks.js';

/**
 * API para revocar enlaces clínicos compartidos (sin eliminar el historial clínico)
 * DELETE /api/s/delete
 * Body: { consultaId: string }
 * Returns: { success: boolean, message: string, revokedCount: number }
 */
export function createShortUrlDeleteHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    applyShareSecurityHeaders(res);

    if (req.method !== 'DELETE') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clientes.clinical.edit');
    if (!actor) return;

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible.' });
    }

    try {
      const { consultaId } = req.body || {};
      const result = await revokeClinicalShareLinks({ consultaId, actor }, dbSvc);
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('Error revocando enlace clínico:', error?.message);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  };
}

export default createShortUrlDeleteHandler();
