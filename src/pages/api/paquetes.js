import { adminDb } from '../../core/firebase/admin.js';
import { requireAnyPermission } from '../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders, handleApiError } from '../../../lib/server/memberLookupAdmin.js';
import { listPackagesAdmin } from '../../../lib/server/packagesAdminService.js';

export function createPaquetesIndexHandler(deps = {}) {
  const checkAnyPermission = deps.requireAnyPermission || requireAnyPermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkAnyPermission(req, res, ['paquetes.view', 'paquetes.assign']);
    if (!actor) return;

    try {
      const packages = await listPackagesAdmin(dbSvc);
      return res.status(200).json({
        success: true,
        packages,
      });
    } catch (error) {
      return handleApiError(res, error, 'Error in GET /api/paquetes', 'Error interno del servidor');
    }
  };
}

export default createPaquetesIndexHandler();
