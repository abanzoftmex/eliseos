import { adminDb } from '../../../../core/firebase/admin.js';
import { getPortalDashboardData } from '../../../../../lib/portalAuth.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import {
  applyNoStoreHeaders,
  resolveMemberByQrTokenAdmin,
  serializeFirestoreValue,
} from '../../../../../lib/server/memberLookupAdmin.js';

async function getRecentAccesosAdmin(userId, dbSvc, n = 2) {
  try {
    const snap = await dbSvc
      .collection('accesos')
      .where('userId', '==', userId)
      .orderBy('timestamp', 'desc')
      .limit(n)
      .get();
    return snap.docs.map((d) => {
      const data = d.data() || {};
      return {
        id: d.id,
        registradoPor: data.registradoPor || 'Administrador',
        registradoPorRole: data.registradoPorRole || null,
        sucursalNombre: data.sucursalNombre || null,
        timestamp: serializeFirestoreValue(data.timestamp) || null,
      };
    });
  } catch {
    try {
      const snap = await dbSvc.collection('accesos').where('userId', '==', userId).get();
      return snap.docs
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            registradoPor: data.registradoPor || 'Administrador',
            registradoPorRole: data.registradoPorRole || null,
            sucursalNombre: data.sucursalNombre || null,
            timestamp: serializeFirestoreValue(data.timestamp) || null,
          };
        })
        .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
        .slice(0, n);
    } catch {
      return [];
    }
  }
}

export function createUsuarioQrLookupHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;
  const getDashboardData = deps.getPortalDashboardData || getPortalDashboardData;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'accesos.qr.validate');
    if (!actor) return;

    const { token } = req.query || {};
    if (typeof token !== 'string' || !token.trim() || token.trim().length > 128) {
      return res.status(400).json({ error: 'Token requerido o inválido' });
    }

    try {
      const member = await resolveMemberByQrTokenAdmin(token.trim(), dbSvc);
      if (!member) {
        return res.status(404).json({ error: 'QR no válido o usuario no encontrado' });
      }

      const [data, recentAccesos] = await Promise.all([
        getDashboardData(member.userId, dbSvc),
        getRecentAccesosAdmin(member.userId, dbSvc, 2),
      ]);
      if (!data) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      return res.status(200).json({
        ok: true,
        ...data,
        collectionName: member.collectionName,
        recentAccesos,
      });
    } catch (error) {
      console.error('Error en usuario-qr admin:', error?.message);
      return res.status(500).json({ error: 'Error interno' });
    }
  };
}

export default createUsuarioQrLookupHandler();
