import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../../lib/server/requirePermission.js';
import {
  HttpError,
  applyNoStoreHeaders,
  handleApiError,
  resolveMemberByQrTokenAdmin,
} from '../../../../../../lib/server/memberLookupAdmin.js';

const ACCESS_DUPLICATE_WINDOW_MS = 15 * 1000;

export function createRegistrarAccesoHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;
  const nowFn = deps.now || (() => Date.now());
  const cooldownMs = typeof deps.cooldownMs === 'number' ? deps.cooldownMs : ACCESS_DUPLICATE_WINDOW_MS;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'accesos.register');
    if (!actor) return;

    const { token } = req.query || {};
    if (typeof token !== 'string' || !token.trim() || token.trim().length > 128) {
      return res.status(400).json({ error: 'Token requerido o inválido' });
    }
    const cleanToken = token.trim();

    // Siempre derivar identidad del registrador desde `actor` (ignorar `req.body.registradoPor`)
    const finalRegistradoPor = actor.nombre || actor.email || 'Administrador';
    const finalRegistradoPorRole = actor.isMaster ? 'master' : actor.rol || 'staff';

    try {
      const member = await resolveMemberByQrTokenAdmin(cleanToken, dbSvc);
      if (!member) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      const lockRef = dbSvc.collection('accesosLocks').doc(member.userId);
      const accesoRef = dbSvc.collection('accesos').doc();
      const nowMs = nowFn();

      const accesoId = await dbSvc.runTransaction(async (tx) => {
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists) {
          const lockData = lockSnap.data() || {};
          const lastMs = Number(lockData.lastAccesoAtMs || 0);
          if (cooldownMs > 0 && nowMs - lastMs < cooldownMs) {
            throw new HttpError(409, 'Ya se registró un acceso para este usuario hace unos segundos.', {
              duplicate: true,
              accesoId: lockData.lastAccesoId || null,
            });
          }
        }

        tx.set(accesoRef, {
          userId: member.userId,
          userType: member.userType,
          userName: member.userName,
          qrToken: cleanToken,
          registradoPor: finalRegistradoPor,
          registradoPorUid: actor.uid,
          registradoPorRole: finalRegistradoPorRole,
          timestamp: FieldValue.serverTimestamp(),
        });

        tx.set(
          lockRef,
          {
            userId: member.userId,
            lastAccesoId: accesoRef.id,
            lastAccesoAtMs: nowMs,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        return accesoRef.id;
      });

      return res.status(201).json({ ok: true, accesoId });
    } catch (error) {
      return handleApiError(res, error, 'Error registrando acceso', 'Error al registrar acceso');
    }
  };
}

export default createRegistrarAccesoHandler();
