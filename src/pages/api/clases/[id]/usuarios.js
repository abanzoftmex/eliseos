import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../lib/server/memberLookupAdmin.js';
import {
  addParticipantsToClassAdmin,
  getClassWithParticipantsAdmin,
} from '../../../../../lib/server/classesAdminService.js';

export function createClaseUsuariosHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);
    const { id: classId } = req.query || {};

    if (req.method === 'POST') {
      const actor = await checkPermission(req, res, 'clases.enrollments.manage');
      if (!actor) return;

      try {
        const { usuarios, fechaAsignacion, notas } = req.body || {};
        const outcome = await addParticipantsToClassAdmin(
          classId,
          { usuarios, fechaAsignacion, notas },
          actor,
          dbSvc
        );

        if (outcome.totalAdded === 0) {
          return res.status(400).json({
            success: false,
            error: outcome.errors?.[0]?.error || 'No se pudo agregar ningún participante',
            details: outcome.errors,
          });
        }

        return res.status(200).json({
          success: true,
          message: `Se agregaron ${outcome.totalAdded} participante(s) exitosamente${
            outcome.totalErrors > 0 ? ` (${outcome.totalErrors} fallaron)` : ''
          }`,
          data: outcome,
        });
      } catch (error) {
        return handleApiError(res, error, 'Error in POST /api/clases/[id]/usuarios');
      }
    }

    if (req.method === 'GET') {
      const actor = await checkPermission(req, res, 'clases.view');
      if (!actor) return;

      try {
        const { page, limit, search, sortBy, sortOrder } = req.query || {};
        const data = await getClassWithParticipantsAdmin(
          classId,
          { page, limit, search, sortBy, sortOrder },
          dbSvc
        );
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return handleApiError(res, error, 'Error in GET /api/clases/[id]/usuarios');
      }
    }

    return res.status(405).json({ error: 'Método no permitido' });
  };
}

export default createClaseUsuariosHandler();
