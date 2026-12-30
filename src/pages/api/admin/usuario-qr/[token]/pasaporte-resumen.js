import { adminDb } from '../../../../../core/firebase/admin.js';
import { PASSPORT_DEFAULT_YEAR } from '../../../../../../lib/domain/passportConstants.js';
import { requireAnyPermission } from '../../../../../../lib/server/requirePermission.js';
import {
  getOrCreatePassportAdmin,
  validatePassportYear,
} from '../../../../../../lib/server/passportAdminService.js';
import {
  applyNoStoreHeaders,
  handleApiError,
  resolveMemberByQrTokenAdmin,
} from '../../../../../../lib/server/memberLookupAdmin.js';

export function createQrPasaporteResumenHandler(deps = {}) {
  const checkAnyPermission = deps.requireAnyPermission || requireAnyPermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkAnyPermission(req, res, [
      'accesos.qr.validate',
      'clientes.passport.manage',
    ]);
    if (!actor) return;

    const { token, year = PASSPORT_DEFAULT_YEAR } = req.query || {};
    if (typeof token !== 'string' || !token.trim() || token.trim().length > 128) {
      return res.status(400).json({ error: 'Token requerido o inválido' });
    }

    const yearCheck = validatePassportYear(year);
    if (!yearCheck.valid) {
      return res.status(400).json({ error: yearCheck.error });
    }

    try {
      const member = await resolveMemberByQrTokenAdmin(token.trim(), dbSvc);
      if (!member) {
        return res.status(404).json({ error: 'Usuario no encontrado para el código QR' });
      }

      const passportData = await getOrCreatePassportAdmin(
        member.userId,
        yearCheck.year,
        {
          userType: member.userType,
          userName: member.userName,
          foto: member.foto,
        },
        dbSvc
      );

      return res.status(200).json({
        success: true,
        userId: member.userId,
        userType: member.userType,
        userName: member.userName,
        totalSellos: passportData.passport.totalSellos,
        sellosConstancia: passportData.passport.sellosConstancia,
        sellosExperiencia: passportData.passport.sellosExperiencia,
        porcentajeProgreso: passportData.passport.porcentajeProgreso,
        proximaRecompensa: passportData.passport.proximaRecompensa,
        meses: passportData.meses.map((m) => ({
          id: m.id,
          nombre: m.nombre,
          sellosObtenidosCount: m.sellosObtenidosCount,
          mesCompleto: m.mesCompleto,
        })),
      });
    } catch (error) {
      return handleApiError(res, error, 'Error al obtener resumen de pasaporte por QR', 'Error al obtener resumen');
    }
  };
}

export default createQrPasaporteResumenHandler();
