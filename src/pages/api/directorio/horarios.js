/**
 * Endpoint: GET /api/directorio/horarios
 * Retorna la disponibilidad semanal habitual de todos los empleados cuyo puesto actual es Coach.
 * Protegido por `directorio.schedules.view`.
 */

import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import {
  isCoachEmployee,
  hasConfiguredSchedule,
  normalizeCoachSchedule,
  WEEK_DAYS_BY_KEY,
} from '../../../../lib/schedules/coachSchedule.js';

export function createCoachHorariosListHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ success: false, error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'directorio.schedules.view');
    if (!actor) return;

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicio de base de datos no disponible.',
      });
    }

    try {
      const { coachId = '', day = '', status = 'all', activeOnly = '' } = req.query || {};

      const snapshot = await dbSvc.collection('directorio').orderBy('nombre', 'asc').get();

      const allCoaches = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .filter((emp) => isCoachEmployee(emp))
        .map((emp) => {
          const configured = hasConfiguredSchedule(emp.horarioLaboral);
          return {
            id: emp.id,
            nombre: emp.nombre || '',
            apellidoPaterno: emp.apellidoPaterno || '',
            apellidoMaterno: emp.apellidoMaterno || '',
            nombreCompleto: [emp.nombre, emp.apellidoPaterno, emp.apellidoMaterno]
              .filter(Boolean)
              .join(' '),
            foto: emp.foto || '',
            puesto: emp.puesto || emp.ocupacion || 'Coach',
            especialidad: emp.especialidad || '',
            area: emp.area || '',
            tipo: emp.tipo || 'Coach',
            status: emp.status || (emp.activo === false ? 'inactive' : 'active'),
            activo: emp.activo !== false && emp.status !== 'inactive',
            horarioConfigurado: configured,
            horarioLaboral: emp.horarioLaboral ? normalizeCoachSchedule(emp.horarioLaboral) : null,
            horarioMeta: emp.horarioMeta || null,
          };
        });

      const summary = {
        totalCoaches: allCoaches.length,
        configuredCount: allCoaches.filter((c) => c.horarioConfigurado).length,
        pendingCount: allCoaches.filter((c) => !c.horarioConfigurado).length,
      };

      let filtered = allCoaches;

      if (activeOnly === 'true') {
        filtered = filtered.filter((c) => c.activo);
      }

      if (coachId && String(coachId).trim()) {
        const targetId = String(coachId).trim();
        filtered = filtered.filter((c) => c.id === targetId);
      }

      if (status === 'configured') {
        filtered = filtered.filter((c) => c.horarioConfigurado);
      } else if (status === 'pending') {
        filtered = filtered.filter((c) => !c.horarioConfigurado);
      }

      if (day && WEEK_DAYS_BY_KEY[String(day).trim()]) {
        const dayKey = String(day).trim();
        filtered = filtered.filter(
          (c) => c.horarioConfigurado && c.horarioLaboral?.[dayKey]?.activo === true
        );
      }

      return res.status(200).json({
        success: true,
        data: filtered,
        summary,
      });
    } catch (error) {
      console.error('[api/directorio/horarios] Error:', error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno al consultar los horarios de coaches.',
      });
    }
  };
}

export default createCoachHorariosListHandler();
