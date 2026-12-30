import { adminDb } from '../../../../core/firebase/admin.js';
import { requireAnyPermission } from '../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../lib/server/inputValidation.js';
import {
  applyNoStoreHeaders,
  resolveMemberAdmin,
  serializeFirestoreValue,
} from '../../../../../lib/server/memberLookupAdmin.js';

export function createClienteProductosHandler(deps = {}) {
  const checkAnyPermission = deps.requireAnyPermission || requireAnyPermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ success: false, error: 'Method not allowed' });
    }

    const actor = await checkAnyPermission(req, res, ['clientes.view', 'productos.assign']);
    if (!actor) return;

    const { id } = req.query || {};
    if (!isSafeDocId(id)) {
      return res.status(400).json({ success: false, error: 'ID de usuario inválido o requerido' });
    }

    try {
      const member = await resolveMemberAdmin(id.trim(), dbSvc);
      if (!member) {
        return res.status(404).json({ success: false, error: 'Usuario no encontrado' });
      }

      const productosSnap = await dbSvc
        .collection(member.collectionName)
        .doc(member.userId)
        .collection('productosAsignados')
        .get();

      const productos = productosSnap.docs.map((d) => {
        const data = serializeFirestoreValue(d.data() || {});
        return {
          id: d.id,
          ...data,
          fechaAsignacion: data.fechaAsignacion ?? null,
          createdAt: data.createdAt ?? null,
          updatedAt: data.updatedAt ?? null,
        };
      });

      return res.status(200).json({
        success: true,
        productos,
      });
    } catch (error) {
      console.error('Error fetching user productos:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error al obtener productos del usuario',
      });
    }
  };
}

export default createClienteProductosHandler();
