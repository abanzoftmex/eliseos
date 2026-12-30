import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePortalSession, getMemberById } from '../../../../../lib/portalAuth.js';
import {
  getOrCreatePassportAdmin,
  validatePassportYear,
} from '../../../../../lib/server/passportAdminService.js';

export function createPortalPasaporteHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const session = await requireSession(req, res, dbSvc);
    if (!session) return;

    const yearCheck = validatePassportYear(req.query?.year);
    if (!yearCheck.valid) {
      return res.status(400).json({ error: yearCheck.error });
    }

    try {
      const member = await getMemberById(session.userId, dbSvc);
      const userData = member?.data || {};
      const fullName = `${userData.nombre || ''} ${userData.apellidoPaterno || ''} ${userData.apellidoMaterno || ''}`.trim();

      const passportDetails = await getOrCreatePassportAdmin(
        session.userId,
        yearCheck.year,
        {
          userType: member?.userType || session.userType || 'cliente',
          userName: fullName || userData.nombre || 'Atleta Elíseos',
          foto: userData.foto || null,
        },
        dbSvc
      );

      return res.status(200).json({
        success: true,
        ...passportDetails,
      });
    } catch (error) {
      console.error('Error al obtener pasaporte en portal:', error?.message);
      return res.status(500).json({ error: 'Error al obtener datos del pasaporte' });
    }
  };
}

export default createPortalPasaporteHandler();
