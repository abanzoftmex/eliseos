import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../lib/server/inputValidation.js';
import { applyNoStoreHeaders } from '../../../../../lib/server/memberLookupAdmin.js';

export const ALLOWED_ATTENDANCE_COLLECTIONS = new Set(['clientes', 'atletas']);
export const ALLOWED_ATTENDANCE_STATUSES = new Set([
  'asistida',
  'no_asistio',
  'completada',
  'cancelada',
  'activa',
]);

export function createMarcarAsistenciaHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;
  const serverTimestamp = deps.serverTimestamp || (() => FieldValue.serverTimestamp());

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clases.attendance.manage');
    if (!actor) return;

    const { userId, assignmentId, status, collectionName = 'clientes' } = req.body || {};

    if (!isSafeDocId(userId) || !isSafeDocId(assignmentId) || typeof status !== 'string') {
      return res.status(400).json({ error: 'Parámetros requeridos inválidos o incompletos' });
    }

    // SEC-14: prevenir Path Injection en collectionName y estados arbitrarios
    if (typeof collectionName !== 'string' || !ALLOWED_ATTENDANCE_COLLECTIONS.has(collectionName)) {
      return res.status(400).json({
        error: 'Colección no permitida. Valores válidos: clientes | atletas',
      });
    }

    const cleanStatus = status.trim();
    if (!ALLOWED_ATTENDANCE_STATUSES.has(cleanStatus)) {
      return res.status(400).json({
        error: 'Estado de asistencia no válido.',
      });
    }

    try {
      const assignmentRef = dbSvc
        .collection(collectionName)
        .doc(userId.trim())
        .collection('clasesAsignadas')
        .doc(assignmentId.trim());

      const snap = await assignmentRef.get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'Asignación de clase no encontrada' });
      }

      await assignmentRef.update({
        estado: cleanStatus,
        asistenciaMarcadaAt: serverTimestamp(),
        asistenciaMarcadaPor: actor.nombre || actor.email,
        asistenciaMarcadaPorUid: actor.uid,
        updatedAt: serverTimestamp(),
      });

      return res.status(200).json({ ok: true, message: 'Asistencia actualizada correctamente' });
    } catch (error) {
      console.error('Error marcando asistencia:', error?.message);
      return res.status(500).json({ error: 'Error al actualizar asistencia' });
    }
  };
}

export default createMarcarAsistenciaHandler();
