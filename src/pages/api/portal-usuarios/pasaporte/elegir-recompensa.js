import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../../lib/portalAuth.js';
import {
  selectRewardAdmin,
  validatePassportYear,
} from '../../../../../lib/server/passportAdminService.js';

const ALLOWED_REWARD_TYPES = new Set(['mensual', 'trimestral']);

export function createPortalElegirRecompensaHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const session = await requireSession(req, res, dbSvc);
    if (!session) return;

    const body = req.body || {};

    // Bloquear intento de manipulación de campos privilegiados
    if (body.estado !== undefined && body.estado !== 'solicitada') {
      return res.status(403).json({ error: 'No está permitido modificar el estado de entrega de una recompensa.' });
    }

    const { tipo, periodo, opcionId, opcionTitulo, year } = body;

    if (!tipo || !periodo || !opcionId) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos (tipo, periodo, opcionId)' });
    }

    if (!ALLOWED_REWARD_TYPES.has(String(tipo).trim())) {
      return res.status(400).json({ error: 'Tipo de recompensa inválido. Usa: mensual | trimestral' });
    }

    const yearCheck = validatePassportYear(year);
    if (!yearCheck.valid) {
      return res.status(400).json({ error: yearCheck.error });
    }

    try {
      const result = await selectRewardAdmin(
        session.userId,
        yearCheck.year,
        {
          tipo: String(tipo).trim(),
          periodo: String(periodo).trim(),
          opcionId: String(opcionId).trim(),
          opcionTitulo,
        },
        dbSvc
      );

      return res.status(200).json(result);
    } catch (error) {
      console.error('Error al elegir recompensa en portal:', error?.message);
      return res.status(400).json({ error: error.message || 'Error al procesar la recompensa' });
    }
  };
}

export default createPortalElegirRecompensaHandler();
