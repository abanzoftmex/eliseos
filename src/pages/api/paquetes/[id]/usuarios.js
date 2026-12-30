import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../lib/server/memberLookupAdmin.js';
import { getPackageUsersAdmin } from '../../../../../lib/server/packagesAdminService.js';

export function createPaqueteUsuariosHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'paquetes.view');
    if (!actor) return;

    try {
      const { id: packageId, page, limit, search, sortBy, sortOrder } = req.query || {};
      const data = await getPackageUsersAdmin(
        packageId,
        { page, limit, search, sortBy, sortOrder },
        dbSvc
      );
      return res.status(200).json({ success: true, data });
    } catch (error) {
      return handleApiError(res, error, 'Error in GET /api/paquetes/[id]/usuarios');
    }
  };
}

export default createPaqueteUsuariosHandler();
