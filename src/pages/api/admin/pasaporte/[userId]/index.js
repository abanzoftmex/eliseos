import { adminDb } from '../../../../../core/firebase/admin.js';
import { PASSPORT_DEFAULT_YEAR, PASSPORT_MONTHS } from '../../../../../../lib/domain/passportConstants.js';
import { requirePermission } from '../../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../../lib/server/inputValidation.js';
import {
  calculateMonthlyAttendanceCandidateAdmin,
  getOrCreatePassportAdmin,
  validatePassportYear,
} from '../../../../../../lib/server/passportAdminService.js';
import {
  applyNoStoreHeaders,
  handleApiError,
  resolveMemberAdmin,
} from '../../../../../../lib/server/memberLookupAdmin.js';

export function createAdminPasaporteIndexHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clientes.passport.manage');
    if (!actor) return;

    const { userId, year = PASSPORT_DEFAULT_YEAR } = req.query || {};
    if (!isSafeDocId(userId)) {
      return res.status(400).json({ error: 'ID de usuario inválido o requerido' });
    }

    const yearCheck = validatePassportYear(year);
    if (!yearCheck.valid) {
      return res.status(400).json({ error: yearCheck.error });
    }

    const cleanUserId = userId.trim();

    try {
      const member = await resolveMemberAdmin(cleanUserId, dbSvc);
      if (!member) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      const userData = member.data || {};
      const userName =
        `${userData.nombre || ''} ${userData.apellidoPaterno || ''} ${userData.apellidoMaterno || ''}`.trim() ||
        userData.nombre ||
        'Atleta';
      const userFoto = userData.foto || null;

      const passportData = await getOrCreatePassportAdmin(
        cleanUserId,
        yearCheck.year,
        {
          userType: member.userType,
          userName,
          foto: userFoto,
        },
        dbSvc
      );

      const currentMonthNum = new Date().getMonth() + 1;
      const currentMonthObj = PASSPORT_MONTHS.find((m) => m.numero === currentMonthNum);
      const currentMonthData = passportData.meses?.find((m) => m.id === currentMonthObj?.id);
      const asistenciaYaOtorgada = Boolean(currentMonthData?.sellos?.asistencia?.obtenido);

      const asistenciaActual = await calculateMonthlyAttendanceCandidateAdmin(
        cleanUserId,
        yearCheck.year,
        currentMonthNum,
        dbSvc
      );
      asistenciaActual.yaOtorgado = asistenciaYaOtorgada;

      return res.status(200).json({
        success: true,
        user: {
          id: cleanUserId,
          name: userName,
          type: member.userType,
          foto: userFoto,
          email: userData.email || null,
          telefono: userData.telefono || userData.telefonoContacto || null,
        },
        sugerencias: {
          mesActual: currentMonthNum,
          asistencia: asistenciaActual,
        },
        ...passportData,
      });
    } catch (error) {
      return handleApiError(res, error, 'Error al cargar pasaporte admin', 'Error al cargar pasaporte');
    }
  };
}

export default createAdminPasaporteIndexHandler();
