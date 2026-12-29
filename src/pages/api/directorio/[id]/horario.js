/**
 * Endpoint: GET / PUT /api/directorio/[id]/horario
 * Gestiona de forma independiente el horario laboral habitual de un Coach
 * y registra cada cambio en la subcolección append-only `directorio/{id}/horarioHistorial`.
 *
 * Nunca modifica datos personales, Firebase Auth, permisos, clases ni clientes.
 */

import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import {
  isCoachEmployee,
  validateCoachSchedule,
  hasScheduleChanged,
  normalizeCoachSchedule,
} from '../../../../../lib/schedules/coachSchedule.js';

export function createCoachHorarioHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const { id } = req.query || {};

    if (!id) {
      return res.status(400).json({
        success: false,
        error: 'El identificador del empleado es requerido.',
      });
    }

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicio de base de datos no disponible.',
      });
    }

    try {
      const dirRef = dbSvc.collection('directorio').doc(String(id));

      if (req.method === 'GET') {
        const actor = await checkPermission(req, res, 'directorio.schedules.view');
        if (!actor) return;

        const snap = await dirRef.get();
        if (!snap.exists) {
          return res.status(404).json({
            success: false,
            error: 'Empleado no encontrado en Directorio.',
          });
        }

        const data = snap.data() || {};
        let historial = [];
        try {
          const histSnap = await dirRef
            .collection('horarioHistorial')
            .orderBy('timestamp', 'desc')
            .limit(20)
            .get();
          historial = histSnap.docs.map((d) => ({
            id: d.id,
            ...d.data(),
          }));
        } catch (histErr) {
          // Si la subcolección aún no existe o el mock no soporta orderBy, retornar arreglo vacío
          historial = [];
        }

        return res.status(200).json({
          success: true,
          data: {
            id: snap.id,
            isCoach: isCoachEmployee(data),
            horarioLaboral: data.horarioLaboral || null,
            horarioMeta: data.horarioMeta || null,
            historial,
          },
        });
      }

      if (req.method === 'PUT') {
        const actor = await checkPermission(req, res, 'directorio.schedules.edit');
        if (!actor) return;

        const snap = await dirRef.get();
        if (!snap.exists) {
          return res.status(404).json({
            success: false,
            error: 'Empleado no encontrado en Directorio.',
          });
        }

        const existingData = snap.data() || {};
        if (!isCoachEmployee(existingData)) {
          return res.status(400).json({
            success: false,
            error: 'El horario laboral habitual solo puede configurarse para empleados con puesto Coach.',
          });
        }

        const { horarioLaboral } = req.body || {};
        const validation = validateCoachSchedule(horarioLaboral);
        if (!validation.valid) {
          return res.status(400).json({
            success: false,
            error: validation.errors[0],
            errors: validation.errors,
            dayErrors: validation.dayErrors,
          });
        }

        const previousSchedule = existingData.horarioLaboral
          ? normalizeCoachSchedule(existingData.horarioLaboral)
          : null;
        const newSchedule = validation.normalized;

        if (previousSchedule && !hasScheduleChanged(previousSchedule, newSchedule)) {
          return res.status(200).json({
            success: true,
            unchanged: true,
            message: 'El horario no presentó cambios.',
            data: {
              id: snap.id,
              horarioLaboral: previousSchedule,
              horarioMeta: existingData.horarioMeta || null,
            },
          });
        }

        const nowIso = new Date().toISOString();
        const horarioMeta = {
          createdAt: existingData.horarioMeta?.createdAt || nowIso,
          updatedAt: nowIso,
          updatedBy: actor.uid,
          updatedByEmail: actor.email || '',
          updatedByName: actor.nombre || actor.email || '',
        };

        const auditRef = dirRef.collection('horarioHistorial').doc();
        const auditEntry = {
          action: previousSchedule ? 'schedule_updated' : 'schedule_created',
          directorioId: snap.id,
          previousSchedule,
          newSchedule,
          updatedBy: actor.uid,
          updatedByEmail: actor.email || '',
          updatedByName: actor.nombre || actor.email || '',
          timestamp: nowIso,
        };

        const batch = dbSvc.batch();
        batch.update(dirRef, {
          horarioLaboral: newSchedule,
          horarioMeta,
          updatedAt: nowIso,
        });
        batch.set(auditRef, auditEntry);
        await batch.commit();

        return res.status(200).json({
          success: true,
          message: 'Horario laboral actualizado exitosamente.',
          data: {
            id: snap.id,
            horarioLaboral: newSchedule,
            horarioMeta,
            latestAudit: {
              id: auditRef.id,
              ...auditEntry,
            },
          },
        });
      }

      return res.status(405).json({
        success: false,
        error: 'Método no permitido',
      });
    } catch (error) {
      console.error(
        `[api/directorio/${id}/horario] Error en ${req.method}:`,
        error?.code || error?.message
      );
      return res.status(500).json({
        success: false,
        error: 'Error interno al procesar el horario laboral.',
      });
    }
  };
}

export default createCoachHorarioHandler();
