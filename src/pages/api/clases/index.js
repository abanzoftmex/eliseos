import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../lib/server/memberLookupAdmin.js';
import { createClassAdmin, listClassesAdmin } from '../../../../lib/server/classesAdminService.js';

export function createClasesIndexHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method === 'GET') {
      const actor = await checkPermission(req, res, 'clases.view');
      if (!actor) return;

      try {
        const { tipo, status, fecha, instructor, limit } = req.query || {};
        const classes = await listClassesAdmin({ tipo, status, fecha, instructor, limit }, dbSvc);
        return res.status(200).json({ success: true, data: classes });
      } catch (error) {
        return handleApiError(res, error, 'Error in GET /api/clases', 'Error interno del servidor');
      }
    }

    if (req.method === 'POST') {
      const actor = await checkPermission(req, res, 'clases.create');
      if (!actor) return;

      try {
        const created = await createClassAdmin(req.body, actor, dbSvc);
        return res.status(201).json({
          success: true,
          data: created,
        });
      } catch (error) {
        return handleApiError(res, error, 'Error in POST /api/clases', 'Error interno del servidor');
      }
    }

    return res.status(405).json({ error: 'Método no permitido' });
  };
}

export default createClasesIndexHandler();
