import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../lib/server/memberLookupAdmin.js';
import { scheduleSpecificSessionAdmin } from '../../../../../lib/server/classesAdminService.js';

export function createAgendarEspecificaHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clases.enrollments.manage');
    if (!actor) return;

    try {
      const { userId, userType, sessionData } = req.body || {};

      if (!userId || !userType || !sessionData) {
        return res.status(400).json({ error: 'Faltan parámetros requeridos' });
      }

      const result = await scheduleSpecificSessionAdmin({ userId, userType, sessionData }, actor, dbSvc);
      return res.status(200).json(result);
    } catch (error) {
      return handleApiError(res, error, 'API Error [agendar-especifica]', 'Error al agendar la sesión');
    }
  };
}

export default createAgendarEspecificaHandler();
