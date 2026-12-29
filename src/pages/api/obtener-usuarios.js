import { adminDb } from '../../core/firebase/admin';
import { requirePermission } from '../../../lib/server/requirePermission';
import { isVerifiedMasterIdentity } from '../../../lib/server/masterAccounts';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const actor = await requirePermission(req, res, 'configuracion.view');
  if (!actor) return;

  try {
    const usersSnapshot = await adminDb
      .collection('users')
      .orderBy('fechaCreacion', 'desc')
      .get();

    const usuarios = usersSnapshot.docs.map((doc) => {
      const data = doc.data() || {};
      const isMaster =
        data.isMaster === true && isVerifiedMasterIdentity(doc.id, data.email);
      const rawFecha = data.fechaCreacion || data.createdAt || null;
      const fechaCreacion =
        rawFecha && typeof rawFecha.toDate === 'function'
          ? rawFecha.toDate().toISOString()
          : rawFecha && typeof rawFecha._seconds === 'number'
          ? new Date(rawFecha._seconds * 1000).toISOString()
          : rawFecha;
      return {
        id: doc.id,
        uid: data.uid || doc.id,
        nombre: data.nombre || '',
        email: data.email || '',
        rol: data.rol || 'personal',
        role: data.role || 'personal',
        activo: data.activo !== false,
        isMaster,
        permissionTemplate: data.permissionTemplate || null,
        permissionModelVersion: data.permissionModelVersion || 1,
        directorioId: data.directorioId || null,
        fechaCreacion,
      };
    });

    return res.status(200).json({
      success: true,
      usuarios,
      total: usuarios.length,
    });
  } catch (error) {
    console.error('[api/obtener-usuarios] Error:', error?.code || error?.message);
    return res.status(500).json({
      error: 'Error al obtener usuarios',
    });
  }
}
