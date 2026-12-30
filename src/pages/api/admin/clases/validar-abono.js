import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { isSafeDocId, sanitizeString } from '../../../../../lib/server/inputValidation.js';
import {
  ALLOWED_USER_TYPES,
  applyNoStoreHeaders,
  handleApiError,
} from '../../../../../lib/server/memberLookupAdmin.js';
import { validateOrRejectClaseAbonoAdmin } from '../../../../../lib/server/abonosAdminService.js';

const ALLOWED_ACTIONS = new Set(['validate', 'reject']);

export function createValidarClaseAbonoHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;
  const customPaymentSvc = deps.paymentService || null;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'finanzas.abonos.validate');
    if (!actor) return;

    const { userId, userType, assignmentId, abonoId, action, reason } = req.body || {};

    if (
      !isSafeDocId(userId) ||
      !isSafeDocId(assignmentId) ||
      !isSafeDocId(abonoId) ||
      typeof userType !== 'string' ||
      typeof action !== 'string'
    ) {
      return res.status(400).json({
        error: 'Faltan campos obligatorios o contienen identificadores inválidos',
      });
    }

    if (!ALLOWED_USER_TYPES.has(userType.trim())) {
      return res.status(400).json({ error: 'Tipo de usuario no válido. Usa: cliente | atleta' });
    }

    const cleanAction = action.trim();
    if (!ALLOWED_ACTIONS.has(cleanAction)) {
      return res.status(400).json({ error: 'Acción no válida' });
    }

    try {
      let result;
      if (customPaymentSvc) {
        if (cleanAction === 'validate') {
          result = await customPaymentSvc.validateAbono(
            userId.trim(),
            userType.trim(),
            assignmentId.trim(),
            abonoId.trim()
          );
        } else {
          result = await customPaymentSvc.rejectAbono(
            userId.trim(),
            userType.trim(),
            assignmentId.trim(),
            abonoId.trim(),
            sanitizeString(reason, 500)
          );
        }
      } else {
        result = await validateOrRejectClaseAbonoAdmin(
          {
            userId: userId.trim(),
            userType: userType.trim(),
            assignmentId: assignmentId.trim(),
            abonoId: abonoId.trim(),
            action: cleanAction,
            reason: sanitizeString(reason, 500),
            actor,
          },
          dbSvc
        );
      }

      return res.status(200).json(result);
    } catch (error) {
      return handleApiError(res, error, 'Error in admin/clases/validar-abono', 'Error interno');
    }
  };
}

export default createValidarClaseAbonoHandler();
