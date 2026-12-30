import { adminDb } from '../../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../../lib/server/memberLookupAdmin.js';
import { updateAssignedPackageAdmin } from '../../../../../../lib/server/packagesAdminService.js';

export function createClientePaqueteUpdateHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'PUT') {
      return res.status(405).json({
        success: false,
        error: 'Método no permitido',
      });
    }

    const actor = await checkPermission(req, res, 'paquetes.assign');
    if (!actor) return;

    const { id: userId, packageId } = req.query || {};

    try {
      const result = await updateAssignedPackageAdmin(userId, packageId, req.body, actor, dbSvc);
      return res.status(200).json(result);
    } catch (error) {
      return handleApiError(res, error, 'Error in PUT /api/clientes/[id]/paquetes/[packageId]');
    }
  };
}

export default createClientePaqueteUpdateHandler();
