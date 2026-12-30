import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';

function toIso(ts) {
  if (!ts) return null;
  if (typeof ts === 'string') return ts;
  if (typeof ts?.toDate === 'function') return ts.toDate().toISOString();
  if (ts instanceof Date) return ts.toISOString();
  return null;
}

export function createPortalAccesosHandler(deps = {}) {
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
      let snap;
      try {
        snap = await dbSvc
          .collection('accesos')
          .where('userId', '==', session.userId)
          .orderBy('timestamp', 'desc')
          .get();
      } catch {
        snap = await dbSvc
          .collection('accesos')
          .where('userId', '==', session.userId)
          .get();
      }

      const accesos = (snap.docs || [])
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            registradoPor: data.registradoPor || 'Administrador',
            registradoPorRole: data.registradoPorRole || null,
            sucursalNombre: data.sucursalNombre || null,
            timestamp: toIso(data.timestamp),
          };
        })
        .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

      return res.status(200).json({ ok: true, accesos });
    } catch (error) {
      console.error('Error obteniendo accesos:', error?.message);
      return res.status(500).json({ error: 'Error al cargar accesos' });
    }
  };
}

export default createPortalAccesosHandler();
