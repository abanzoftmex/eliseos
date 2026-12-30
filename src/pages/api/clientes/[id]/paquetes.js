import { adminDb } from '../../../../core/firebase/admin.js';
import { requireAnyPermission } from '../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../lib/server/inputValidation.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../lib/server/memberLookupAdmin.js';
import { getUserPackagesAdmin } from '../../../../../lib/server/packagesAdminService.js';

export function createClientePaquetesHandler(deps = {}) {
  const checkAnyPermission = deps.requireAnyPermission || requireAnyPermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const { id } = req.query || {};
    if (!isSafeDocId(id)) {
      return res.status(400).json({ error: 'ID de usuario inválido o requerido' });
    }

    const actor = await checkAnyPermission(req, res, ['clientes.view', 'paquetes.assign']);
    if (!actor) return;

    try {
      const { user, userType, packages } = await getUserPackagesAdmin(id.trim(), dbSvc);
      return res.status(200).json({
        success: true,
        user,
        userType,
        packages,
      });
    } catch (error) {
      return handleApiError(res, error, 'Error in GET /api/clientes/[id]/paquetes');
    }
  };
}

export default createClientePaquetesHandler();
