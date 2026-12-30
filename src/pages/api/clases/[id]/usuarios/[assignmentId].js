import { adminDb } from '../../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../../lib/server/memberLookupAdmin.js';
import { removeParticipantFromClassAdmin } from '../../../../../../lib/server/classesAdminService.js';

export function createClaseUsuarioDeleteHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'DELETE') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clases.enrollments.manage');
    if (!actor) return;

    try {
      const { id: classId, assignmentId } = req.query || {};
      const result = await removeParticipantFromClassAdmin(classId, assignmentId, dbSvc);
      return res.status(200).json(result);
    } catch (error) {
      return handleApiError(res, error, 'Error in DELETE /api/clases/[id]/usuarios/[assignmentId]');
    }
  };
}

export default createClaseUsuarioDeleteHandler();
