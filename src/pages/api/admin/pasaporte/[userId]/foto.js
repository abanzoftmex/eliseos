import { adminDb } from '../../../../../core/firebase/admin.js';
import { PASSPORT_DEFAULT_YEAR } from '../../../../../../lib/domain/passportConstants.js';
import { requirePermission } from '../../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../../lib/server/inputValidation.js';
import { updatePassportPhotosAdmin } from '../../../../../../lib/server/passportAdminService.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../../../lib/server/memberLookupAdmin.js';

export function createAdminPasaporteFotoHandler(deps = {}) {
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
      frenteUrl,
      ladoUrl,
      espaldaUrl,
      fotosPostura,
      fotoInicioUrl,
      fechaInicio,
      cierreFrenteUrl,
      cierreLadoUrl,
      cierreEspaldaUrl,
      fotosCierre,
      fotoFinUrl,
      fechaFin,
      year = PASSPORT_DEFAULT_YEAR,
    } = req.body || {};

    try {
      const result = await updatePassportPhotosAdmin(
        userId.trim(),
        year,
        {
          frenteUrl,
          ladoUrl,
          espaldaUrl,
          fotosPostura,
          fotoInicioUrl,
          fechaInicio,
          cierreFrenteUrl,
          cierreLadoUrl,
          cierreEspaldaUrl,
          fotosCierre,
          fotoFinUrl,
          fechaFin,
        },
        dbSvc
      );

      return res.status(200).json(result);
    } catch (error) {
      return handleApiError(res, error, 'Error al actualizar fotos de pasaporte', 'Error al actualizar fotos');
    }
  };
}

export default createAdminPasaporteFotoHandler();
