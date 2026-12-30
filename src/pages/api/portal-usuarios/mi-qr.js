import crypto from 'node:crypto';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';

export function createPortalMiQrHandler(deps = {}) {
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
      const userCollection = session.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const userRef = dbSvc.collection(userCollection).doc(session.userId);

      // Transacción atómica para evitar generar dos qrToken distintos ante peticiones concurrentes
      const txResult = await dbSvc.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        if (!snap.exists) {
          return { found: false, qrToken: null };
        }
        const data = snap.data() || {};
        if (data.qrToken && typeof data.qrToken === 'string') {
          return { found: true, qrToken: data.qrToken };
        }
        const newToken = crypto.randomUUID();
        tx.update(userRef, { qrToken: newToken });
        return { found: true, qrToken: newToken };
      });

      if (!txResult.found) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      return res.status(200).json({ ok: true, qrToken: txResult.qrToken });
    } catch (error) {
      console.error('Error en mi-qr:', error?.message);
      return res.status(500).json({ error: 'Error al obtener el QR' });
    }
  };
}

export default createPortalMiQrHandler();
