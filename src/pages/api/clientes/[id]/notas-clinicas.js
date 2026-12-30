import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../lib/server/inputValidation.js';
import {
  applyNoStoreHeaders,
  resolveMemberAdmin,
  serializeFirestoreValue,
} from '../../../../../lib/server/memberLookupAdmin.js';

export function createNotasClinicasHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ success: false, error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clientes.clinical.view');
    if (!actor) return;

    const { id } = req.query || {};
    if (!isSafeDocId(id)) {
      return res.status(400).json({ success: false, error: 'ID de cliente inválido o requerido' });
    }

    try {
      const member = await resolveMemberAdmin(id.trim(), dbSvc);
      if (!member) {
        return res.status(404).json({ success: false, error: 'Usuario no encontrado' });
      }

      let snap;
      try {
        snap = await dbSvc
          .collection(member.collectionName)
          .doc(member.userId)
          .collection('notasClinicas')
          .orderBy('fecha', 'desc')
          .get();
      } catch {
        snap = await dbSvc
          .collection(member.collectionName)
          .doc(member.userId)
          .collection('notasClinicas')
          .get();
      }

      const notas = snap.docs
        .map((d) => ({
          id: d.id,
          ...serializeFirestoreValue(d.data() || {}),
        }))
        .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));

      return res.status(200).json({
        success: true,
        notas,
      });
    } catch (error) {
      console.error('Error in GET /api/clientes/[id]/notas-clinicas:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error al obtener notas clínicas',
      });
    }
  };
}

export default createNotasClinicasHandler();
