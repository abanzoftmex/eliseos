import { adminDb } from '../../../../../core/firebase/admin.js';
import { PASSPORT_DEFAULT_YEAR } from '../../../../../../lib/domain/passportConstants.js';
import { requirePermission } from '../../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../../lib/server/inputValidation.js';
import {
  assignStampAdmin,
  revokeStampAdmin,
} from '../../../../../../lib/server/passportAdminService.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../../lib/server/memberLookupAdmin.js';

export function createAdminPasaporteSelloHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST' && req.method !== 'DELETE') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clientes.passport.manage');
    if (!actor) return;

    const { userId } = req.query || {};
    if (!isSafeDocId(userId)) {
      return res.status(400).json({ error: 'ID de usuario inválido o requerido' });
    }
    const cleanUserId = userId.trim();

    const adminInfo = {
      role: actor.isMaster ? 'master' : actor.rol || 'staff',
      name: actor.nombre || actor.email || 'Staff',
      id: actor.uid,
    };

    if (req.method === 'POST') {
      try {
        const {
          categoria,
          tipo,
          periodo,
          trimestre,
          evidencia,
          origen = 'manual',
          year = PASSPORT_DEFAULT_YEAR,
        } = req.body || {};

        if (!categoria || !tipo || !periodo || !trimestre) {
          return res.status(400).json({
            error: 'Faltan campos requeridos (categoria, tipo, periodo, trimestre)',
          });
        }

        const result = await assignStampAdmin(
          cleanUserId,
          year,
          { categoria, tipo, periodo, trimestre, evidencia, origen },
          adminInfo,
          dbSvc
        );

        return res.status(200).json(result);
      } catch (error) {
        return handleApiError(res, error, 'Error al asignar sello', 'Error al asignar sello');
      }
    }

    try {
      const { stampDocId, year = PASSPORT_DEFAULT_YEAR } = req.body || {};
      if (!isSafeDocId(stampDocId)) {
        return res.status(400).json({ error: 'stampDocId inválido o requerido para revocar' });
      }

      const result = await revokeStampAdmin(cleanUserId, year, stampDocId.trim(), dbSvc);
      return res.status(200).json(result);
    } catch (error) {
      return handleApiError(res, error, 'Error al revocar sello', 'Error al revocar sello');
    }
  };
}

export default createAdminPasaporteSelloHandler();
