import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { isSafeDocId, sanitizeString } from '../../../../../lib/server/inputValidation.js';
import {
  ALLOWED_USER_TYPES,
  applyNoStoreHeaders,
  handleApiError,
} from '../../../../../lib/server/memberLookupAdmin.js';
import { validateOrRejectCargoAbonoAdmin } from '../../../../../lib/server/abonosAdminService.js';

const ALLOWED_ACTIONS = new Set(['validate', 'reject']);

export function createValidarCargoAbonoHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;
  const customValidateFn = deps.validarCargoAbono || null;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'finanzas.abonos.validate');
    if (!actor) return;

    const { userId, userType, cargoId, abonoId, action, reason } = req.body || {};

    if (
      !isSafeDocId(userId) ||
      !isSafeDocId(cargoId) ||
      !isSafeDocId(abonoId) ||
      typeof userType !== 'string' ||
      typeof action !== 'string'
    ) {
      return res.status(400).json({
        error: 'Faltan campos obligatorios o contienen identificadores inválidos: userId, userType, cargoId, abonoId, action',
      });
    }

    if (!ALLOWED_USER_TYPES.has(userType.trim())) {
      return res.status(400).json({ error: 'Tipo de usuario no válido. Usa: cliente | atleta' });
    }

    const cleanAction = action.trim();
    if (!ALLOWED_ACTIONS.has(cleanAction)) {
      return res.status(400).json({ error: 'Acción no válida. Usa: validate | reject' });
    }

    try {
      const result = customValidateFn
        ? await customValidateFn(
            userId.trim(),
            userType.trim(),
            cargoId.trim(),
            abonoId.trim(),
            cleanAction,
            sanitizeString(reason, 500)
          )
        : await validateOrRejectCargoAbonoAdmin(
            {
              userId: userId.trim(),
              userType: userType.trim(),
              cargoId: cargoId.trim(),
              abonoId: abonoId.trim(),
              action: cleanAction,
              reason: sanitizeString(reason, 500),
              actor,
            },
            dbSvc
          );

      if (!result?.success) {
        return res.status(500).json({ error: result?.error || 'Error al procesar el abono' });
      }

      return res.status(200).json(result);
    } catch (error) {
      return handleApiError(res, error, 'Error in admin/cargos/validar-abono', 'Error al procesar el abono');
    }
  };
}

export default createValidarCargoAbonoHandler();
