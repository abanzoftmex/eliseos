/**
 * Endpoint: GET /api/finanzas/nomina-coaches/calcular
 * Calcula en servidor la vista previa de nómina semanal para [periodoInicio, periodoFin]
 * usando horarios habituales/históricos y tarifas vigentes para cada día del periodo.
 */

import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { loadActiveCoachesPayrollData } from '../../../../../lib/server/coachPayrollData.js';
import {
  calculateWeeklyPayroll,
  isValidWeeklyRange,
} from '../../../../../lib/payroll/coachPayroll.js';

export function createCalcularNominaHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ success: false, error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'finanzas.payroll.view');
    if (!actor) return;

    const { periodoInicio = '', periodoFin = '' } = req.query || {};
    const rangeCheck = isValidWeeklyRange(String(periodoInicio), String(periodoFin));
    if (!rangeCheck.valid) {
      return res.status(400).json({
        success: false,
        error: rangeCheck.error,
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
      const coachesData = await loadActiveCoachesPayrollData(dbSvc, {
        includeHistory: true,
      });

      const calculation = calculateWeeklyPayroll({
        coachesData,
        periodoInicio: String(periodoInicio),
        periodoFin: String(periodoFin),
      });

      // Consultar si ya existen nóminas guardadas para este mismo periodo
      let existingNominas = [];
      try {
        const existingSnap = await dbSvc
          .collection('nominasCoaches')
          .where('periodoInicio', '==', String(periodoInicio))
          .limit(10)
          .get();
        existingNominas = existingSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((n) => n.periodoFin === String(periodoFin))
          .map((n) => ({
            id: n.id,
            estado: n.estado,
            version: n.version || 1,
            totalHoras: n.totalHoras,
            totalNomina: n.totalNomina,
            createdAt: n.createdAt,
          }));
      } catch (_) {
        existingNominas = [];
      }

      return res.status(200).json({
        success: true,
        data: {
          ...calculation,
          existingNominas,
        },
      });
    } catch (error) {
      console.error('[api/finanzas/nomina-coaches/calcular] Error:', error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno al calcular la nómina semanal.',
      });
    }
  };
}

export default createCalcularNominaHandler();
