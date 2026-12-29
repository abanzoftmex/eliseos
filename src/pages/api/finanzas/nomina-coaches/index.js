/**
 * Endpoint: GET / POST /api/finanzas/nomina-coaches
 * - GET: lista nóminas de coaches guardadas (histórico con snapshots).
 * - POST: calcula en servidor y persiste una nueva nómina semanal (`borrador` o `generada`)
 *   con snapshots inmutables por coach y entrada de auditoría.
 *
 * IMPORTANTE: NO genera egresos automáticos en `transactions`.
 */

import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { loadActiveCoachesPayrollData } from '../../../../../lib/server/coachPayrollData.js';
import {
  calculateWeeklyPayroll,
  isValidWeeklyRange,
} from '../../../../../lib/payroll/coachPayroll.js';

export function createNominasListHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicio de base de datos no disponible.',
      });
    }

    try {
      if (req.method === 'GET') {
        const actor = await checkPermission(req, res, 'finanzas.payroll.view');
        if (!actor) return;

        const snap = await dbSvc
          .collection('nominasCoaches')
          .orderBy('periodoInicio', 'desc')
          .get();

        const nominas = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => {
            const pCmp = String(b.periodoInicio || '').localeCompare(String(a.periodoInicio || ''));
            if (pCmp !== 0) return pCmp;
            return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
          });

        return res.status(200).json({
          success: true,
          data: nominas,
        });
      }

      if (req.method === 'POST') {
        const actor = await checkPermission(req, res, 'finanzas.payroll.create');
        if (!actor) return;

        const {
          periodoInicio = '',
          periodoFin = '',
          estado = 'generada',
          notas = '',
        } = req.body || {};

        const rangeCheck = isValidWeeklyRange(String(periodoInicio), String(periodoFin));
        if (!rangeCheck.valid) {
          return res.status(400).json({
            success: false,
            error: rangeCheck.error,
          });
        }

        const cleanEstado = estado === 'borrador' ? 'borrador' : 'generada';

        const coachesData = await loadActiveCoachesPayrollData(dbSvc, {
          includeHistory: true,
        });

        const calculation = calculateWeeklyPayroll({
          coachesData,
          periodoInicio: String(periodoInicio),
          periodoFin: String(periodoFin),
        });

        if (!calculation.valid) {
          return res.status(400).json({
            success: false,
            error: calculation.error,
          });
        }

        if (calculation.detalles.length === 0) {
          return res.status(400).json({
            success: false,
            error:
              'No existen coaches con horario y tarifa válidos para calcular y generar esta nómina.',
            pendientes: calculation.pendientes,
          });
        }

        const nowIso = new Date().toISOString();
        const nominaRef = dbSvc.collection('nominasCoaches').doc();
        const auditRef = nominaRef.collection('auditoria').doc();

        const nominaDoc = {
          periodoInicio: calculation.periodoInicio,
          periodoFin: calculation.periodoFin,
          periodoLabel: calculation.periodoLabel,
          estado: cleanEstado,
          version: 1,
          supersedesNominaId: null,
          motivoCorreccion: '',
          moneda: 'MXN',
          detalles: calculation.detalles,
          pendientesSnapshot: calculation.pendientes,
          totalHoras: calculation.totalHoras,
          totalNomina: calculation.totalNomina,
          coachesIncluidos: calculation.coachesIncluidos,
          coachesPendientes: calculation.coachesPendientes,
          hasPendingCoaches: calculation.hasPendingCoaches,
          notas: String(notas || '').trim().slice(0, 500),
          createdAt: nowIso,
          createdBy: actor.uid,
          createdByEmail: actor.email || '',
          createdByName: actor.nombre || actor.email || '',
          updatedAt: nowIso,
          updatedBy: actor.uid,
          updatedByEmail: actor.email || '',
          updatedByName: actor.nombre || actor.email || '',
          closedAt: null,
          closedBy: null,
          closedByEmail: null,
          closedByName: null,
        };

        const auditDoc = {
          action: cleanEstado === 'borrador' ? 'payroll_draft_created' : 'payroll_generated',
          nominaId: nominaRef.id,
          periodoInicio: calculation.periodoInicio,
          periodoFin: calculation.periodoFin,
          totalHoras: calculation.totalHoras,
          totalNomina: calculation.totalNomina,
          coachesIncluidos: calculation.coachesIncluidos,
          actorUid: actor.uid,
          actorEmail: actor.email || '',
          actorName: actor.nombre || actor.email || '',
          timestamp: nowIso,
        };

        const batch = dbSvc.batch();
        batch.set(nominaRef, nominaDoc);
        batch.set(auditRef, auditDoc);
        await batch.commit();

        return res.status(201).json({
          success: true,
          message:
            cleanEstado === 'borrador'
              ? 'Borrador de nómina guardado exitosamente.'
              : 'Nómina generada exitosamente.',
          data: {
            id: nominaRef.id,
            ...nominaDoc,
          },
        });
      }

      return res.status(405).json({
        success: false,
        error: 'Método no permitido',
      });
    } catch (error) {
      console.error(`[api/finanzas/nomina-coaches] Error ${req.method}:`, error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno al procesar las nóminas de coaches.',
      });
    }
  };
}

export default createNominasListHandler();
