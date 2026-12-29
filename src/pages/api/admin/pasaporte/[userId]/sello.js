// src/pages/api/admin/pasaporte/[userId]/sello.js
import { assignStamp, revokeStamp } from '@/lib/firebase/passportService';
import { PASSPORT_DEFAULT_YEAR } from '@/lib/domain/passportConstants';
import { requirePermission } from '../../../../../../lib/server/requirePermission';

export default async function handler(req, res) {
  const actor = await requirePermission(req, res, 'clientes.passport.manage');
  if (!actor) return;

  const { userId } = req.query;
  if (!userId) {
    return res.status(400).json({ error: 'ID de usuario requerido' });
  }

  const adminInfo = {
    role: actor.rol,
    name: actor.nombre || actor.email || 'Staff',
    id: actor.uid,
  };

  if (req.method === 'POST') {
    try {
      const { categoria, tipo, periodo, trimestre, evidencia, origen = 'manual', year = PASSPORT_DEFAULT_YEAR } = req.body || {};

      if (!categoria || !tipo || !periodo || !trimestre) {
        return res.status(400).json({ error: 'Faltan campos requeridos (categoria, tipo, periodo, trimestre)' });
      }

      const result = await assignStamp(userId, Number(year), {
        categoria,
        tipo,
        periodo,
        trimestre,
        evidencia,
        origen
      }, adminInfo);

      return res.status(200).json(result);
    } catch (error) {
      console.error('Error al asignar sello:', error);
      return res.status(400).json({ error: error.message || 'Error al asignar sello' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      const { stampDocId, year = PASSPORT_DEFAULT_YEAR } = req.body || {};

      if (!stampDocId) {
        return res.status(400).json({ error: 'stampDocId requerido para revocar' });
      }

      const result = await revokeStamp(userId, Number(year), stampDocId);
      return res.status(200).json(result);
    } catch (error) {
      console.error('Error al revocar sello:', error);
      return res.status(400).json({ error: error.message || 'Error al revocar sello' });
    }
  }

  return res.status(405).json({ error: 'Método no permitido' });
}
