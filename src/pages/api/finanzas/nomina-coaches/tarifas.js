/**
 * Endpoint: GET / PUT /api/finanzas/nomina-coaches/tarifas
 * Administra el tarifario por hora de los coaches activos obtenidos desde `directorio`.
 * Registra cada cambio de tarifa de manera append-only en `coachTarifas/{directorioId}/historial`.
 * Nunca modifica `transactions` ni `directorio`.
 */

import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import {
  isActiveCoach,
  loadActiveCoachesPayrollData,
} from '../../../../../lib/server/coachPayrollData.js';
import {
  calculateScheduleHours,
  validateCoachRateInput,
  roundHours,
  roundMoney,
} from '../../../../../lib/payroll/coachPayroll.js';

export function createCoachTarifasHandler(deps = {}) {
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

        const coachesData = await loadActiveCoachesPayrollData(dbSvc, {
          includeHistory: true,
        });

        let withRateCount = 0;
        let pendingRateCount = 0;
        let withoutScheduleCount = 0;
        let invalidScheduleCount = 0;
        let totalWeeklyHours = 0;
        let totalEstimatedWeeklyPayroll = 0;

        const rows = coachesData.map(({ coach, rateDoc, rateHistory }) => {
          const scheduleCalc = calculateScheduleHours(coach.horarioLaboral || null);
          const hasSchedule = scheduleCalc.status === 'ok';
          const hasInvalidSchedule = scheduleCalc.status === 'invalid_schedule';
          const hasRate =
            rateDoc !== null &&
            typeof rateDoc.tarifaPorHora === 'number' &&
            Number.isFinite(rateDoc.tarifaPorHora) &&
            rateDoc.tarifaPorHora >= 0;

          if (hasRate) withRateCount += 1;
          else pendingRateCount += 1;

          if (scheduleCalc.status === 'pending_schedule') withoutScheduleCount += 1;
          if (hasInvalidSchedule) invalidScheduleCount += 1;

          if (hasSchedule) {
            totalWeeklyHours += scheduleCalc.totalHoras;
          }

          const importeSemanalEstimado =
            hasSchedule && hasRate
              ? roundMoney(scheduleCalc.totalHoras * rateDoc.tarifaPorHora)
              : null;

          if (importeSemanalEstimado !== null) {
            totalEstimatedWeeklyPayroll += importeSemanalEstimado;
          }

          const nombreCompleto = [
            coach.nombre,
            coach.apellidoPaterno,
            coach.apellidoMaterno,
          ]
            .filter(Boolean)
            .join(' ')
            .trim();

          return {
            directorioId: coach.id,
            nombreCompleto: nombreCompleto || coach.email || 'Coach',
            puesto: coach.puesto || coach.ocupacion || 'Coach',
            especialidad: coach.especialidad || '',
            foto: coach.foto || '',
            status: coach.status || 'active',
            activo: coach.activo !== false,
            horarioLaboral: coach.horarioLaboral || null,
            horarioStatus: scheduleCalc.status,
            horarioErrors: scheduleCalc.errors || [],
            horasPorDia: scheduleCalc.horasPorDia,
            horasSemanales: hasSchedule ? scheduleCalc.totalHoras : null,
            tarifaConfigurada: hasRate,
            tarifaPorHora: hasRate ? roundMoney(rateDoc.tarifaPorHora) : null,
            moneda: rateDoc?.moneda || 'MXN',
            fechaInicioVigencia: rateDoc?.fechaInicioVigencia || null,
            fechaFinVigencia: rateDoc?.fechaFinVigencia || null,
            updatedAt: rateDoc?.updatedAt || null,
            updatedByName: rateDoc?.updatedByName || rateDoc?.updatedByEmail || null,
            importeSemanalEstimado,
            historialCount: rateHistory.length,
          };
        });

        rows.sort((a, b) => a.nombreCompleto.localeCompare(b.nombreCompleto));

        return res.status(200).json({
          success: true,
          data: rows,
          summary: {
            totalCoachesActivos: rows.length,
            withRateCount,
            pendingRateCount,
            withoutScheduleCount,
            invalidScheduleCount,
            totalWeeklyHours: roundHours(totalWeeklyHours),
            totalEstimatedWeeklyPayroll: roundMoney(totalEstimatedWeeklyPayroll),
            hasPendingData:
              pendingRateCount > 0 || withoutScheduleCount > 0 || invalidScheduleCount > 0,
            moneda: 'MXN',
          },
        });
      }

      if (req.method === 'PUT') {
        const actor = await checkPermission(req, res, 'finanzas.payroll.edit');
        if (!actor) return;

        const {
          directorioId,
          tarifaPorHora,
          fechaInicioVigencia,
          moneda = 'MXN',
          motivo = '',
        } = req.body || {};

        const cleanId = String(directorioId || '').trim();
        if (!cleanId) {
          return res.status(400).json({
            success: false,
            error: 'El identificador del coach (directorioId) es requerido.',
          });
        }

        const dirSnap = await dbSvc.collection('directorio').doc(cleanId).get();
        if (!dirSnap.exists) {
          return res.status(404).json({
            success: false,
            error: 'Coach no encontrado en Directorio.',
          });
        }

        const coachData = dirSnap.data() || {};
        if (!isActiveCoach(coachData)) {
          return res.status(400).json({
            success: false,
            error: 'Solo se pueden configurar tarifas para empleados activos cuyo puesto actual sea Coach.',
          });
        }

        const validation = validateCoachRateInput({
          tarifaPorHora,
          fechaInicioVigencia,
          moneda,
          motivo,
        });

        if (!validation.valid) {
          return res.status(400).json({
            success: false,
            error: validation.errors[0],
            errors: validation.errors,
          });
        }

        const rateRef = dbSvc.collection('coachTarifas').doc(cleanId);
        const existingRateSnap = await rateRef.get();
        const existingRate = existingRateSnap.exists ? existingRateSnap.data() : null;

        const nowIso = new Date().toISOString();
        const { normalized } = validation;

        const tarifaDoc = {
          directorioId: cleanId,
          tarifaPorHora: normalized.tarifaPorHora,
          moneda: normalized.moneda,
          fechaInicioVigencia: normalized.fechaInicioVigencia,
          fechaFinVigencia: null,
          createdAt: existingRate?.createdAt || nowIso,
          updatedAt: nowIso,
          updatedBy: actor.uid,
          updatedByEmail: actor.email || '',
          updatedByName: actor.nombre || actor.email || '',
        };

        const histRef = rateRef.collection('historial').doc();
        const histEntry = {
          directorioId: cleanId,
          tarifaAnterior:
            existingRate && typeof existingRate.tarifaPorHora === 'number'
              ? roundMoney(existingRate.tarifaPorHora)
              : null,
          tarifaPorHora: normalized.tarifaPorHora,
          moneda: normalized.moneda,
          fechaInicioVigencia: normalized.fechaInicioVigencia,
          fechaFinVigencia: null,
          motivo: normalized.motivo || (existingRate ? 'Actualización de tarifa' : 'Tarifa inicial'),
          createdAt: nowIso,
          updatedBy: actor.uid,
          updatedByEmail: actor.email || '',
          updatedByName: actor.nombre || actor.email || '',
        };

        const batch = dbSvc.batch();
        batch.set(rateRef, tarifaDoc);
        batch.set(histRef, histEntry);
        await batch.commit();

        return res.status(200).json({
          success: true,
          message: existingRate
            ? 'Tarifa actualizada exitosamente.'
            : 'Tarifa configurada exitosamente.',
          data: {
            ...tarifaDoc,
            latestHistoryEntry: {
              id: histRef.id,
              ...histEntry,
            },
          },
        });
      }

      return res.status(405).json({
        success: false,
        error: 'Método no permitido',
      });
    } catch (error) {
      console.error(`[api/finanzas/nomina-coaches/tarifas] Error ${req.method}:`, error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno al procesar el tarifario de coaches.',
      });
    }
  };
}

export default createCoachTarifasHandler();
