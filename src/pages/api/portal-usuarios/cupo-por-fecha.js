import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import { isValidDateStr } from '../../../utils/activityScheduleUtils.js';

/**
 * GET /api/portal-usuarios/cupo-por-fecha?fecha=YYYY-MM-DD
 * Retorna únicamente conteos agregados por clase (sin PII ni IDs de miembros).
 */
export function createPortalCupoPorFechaHandler(deps = {}) {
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

    try {
      const { fecha } = req.query || {};
      const cleanFecha = typeof fecha === 'string' ? fecha.trim() : '';
      if (!isValidDateStr(cleanFecha)) {
        return res.status(400).json({ error: 'Parámetro fecha requerido y válido (YYYY-MM-DD)' });
      }

      const counts = {};
      const snap = await dbSvc
        .collectionGroup('clasesAsignadas')
        .where('fechaAsignacionString', '==', cleanFecha)
        .get();

      for (const d of snap.docs || []) {
        const data = d.data() || {};
        if (data.idClase && data.estado !== 'cancelada') {
          counts[data.idClase] = (counts[data.idClase] || 0) + 1;
        }
      }

      return res.status(200).json({ ok: true, fecha: cleanFecha, counts });
    } catch (error) {
      console.error('Error en cupo-por-fecha:', error?.message);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  };
}

export default createPortalCupoPorFechaHandler();
