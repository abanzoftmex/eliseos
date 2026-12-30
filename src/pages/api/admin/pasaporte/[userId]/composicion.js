import { adminDb } from '../../../../../core/firebase/admin.js';
import { PASSPORT_DEFAULT_YEAR } from '../../../../../../lib/domain/passportConstants.js';
import { requirePermission } from '../../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../../lib/server/inputValidation.js';
import { recordBodyCompositionAdmin } from '../../../../../../lib/server/passportAdminService.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../../lib/server/memberLookupAdmin.js';

export function createAdminPasaporteComposicionHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clientes.passport.manage');
    if (!actor) return;

    const { userId } = req.query || {};
    if (!isSafeDocId(userId)) {
      return res.status(400).json({ error: 'ID de usuario inválido o requerido' });
    }

    const {
      periodo,
      peso,
      altura,
      imc,
      grasaCorporal,
      musculoEsqueletico,
      grasaVisceral,
      metabolismoBasal,
      edadCorporal,
      notas,
      fechaMedicion,
      year = PASSPORT_DEFAULT_YEAR,
    } = req.body || {};

    if (!periodo) {
      return res.status(400).json({ error: 'Periodo de medición requerido (ej. enero, marzo, junio, etc.)' });
    }

    const adminInfo = {
      role: actor.isMaster ? 'master' : actor.rol || 'staff',
      name: actor.nombre || actor.email || 'Staff',
      id: actor.uid,
    };

    try {
      const result = await recordBodyCompositionAdmin(
        userId.trim(),
        year,
        periodo,
        {
          peso,
          altura,
          imc,
          grasaCorporal,
          musculoEsqueletico,
          grasaVisceral,
          metabolismoBasal,
          edadCorporal,
          notas,
          fechaMedicion,
        },
        adminInfo,
        dbSvc
      );

      return res.status(200).json(result);
    } catch (error) {
      return handleApiError(res, error, 'Error al registrar composición corporal', 'Error al guardar medición');
    }
  };
}

export default createAdminPasaporteComposicionHandler();
