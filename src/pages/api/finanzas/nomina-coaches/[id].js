/**
 * Endpoint: GET / PUT / POST /api/finanzas/nomina-coaches/[id]
 * - GET (`finanzas.payroll.view`): obtiene la nómina guardada y su historial de auditoría.
 * - PUT (`finanzas.payroll.create`): actualiza notas, estado (`borrador` -> `generada`) o
 *   recalcula snapshots SOLO si no está cerrada. Si está cerrada devuelve 409 Conflict.
 * - POST (`finanzas.payroll.close`):
 *     - action: 'close' -> cierra la nómina de forma inmutable y registra auditoría.
 *     - action: 'create_correction' -> sin alterar la nómina cerrada original, crea una
 *       nueva versión en estado `borrador` con `supersedesNominaId` y motivo obligatorio.
 */

import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { loadActiveCoachesPayrollData } from '../../../../../lib/server/coachPayrollData.js';
import { calculateWeeklyPayroll } from '../../../../../lib/payroll/coachPayroll.js';

export function createNominaDetailHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const { id } = req.query || {};
    const cleanId = String(id || '').trim();
    if (!cleanId) {
      return res.status(400).json({
        success: false,
        error: 'El identificador de la nómina es requerido.',
      });
    }

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicio de base de datos no disponible.',
      });
    }

    const nominaRef = dbSvc.collection('nominasCoaches').doc(cleanId);

    try {
      if (req.method === 'GET') {
        const actor = await checkPermission(req, res, 'finanzas.payroll.view');
        if (!actor) return;

        const snap = await nominaRef.get();
        if (!snap.exists) {
          return res.status(404).json({
            success: false,
            error: 'Nómina no encontrada.',
          });
        }

        let auditoria = [];
        try {
          const auditSnap = await nominaRef
            .collection('auditoria')
            .orderBy('timestamp', 'desc')
            .get();
          auditoria = auditSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (_) {
          auditoria = [];
        }

        return res.status(200).json({
          success: true,
          data: {
            id: snap.id,
            ...snap.data(),
            auditoria,
          },
        });
      }

      if (req.method === 'PUT') {
        const actor = await checkPermission(req, res, 'finanzas.payroll.create');
        if (!actor) return;

        const snap = await nominaRef.get();
        if (!snap.exists) {
          return res.status(404).json({
            success: false,
            error: 'Nómina no encontrada.',
          });
        }

        const existing = snap.data() || {};
        if (existing.estado === 'cerrada') {
          return res.status(409).json({
            success: false,
            error:
              'Esta nómina se encuentra cerrada y no puede modificarse. Utiliza la opción de corrección auditable para generar una nueva versión.',
          });
        }

        const { estado, notas, recalcular = false } = req.body || {};
        const nowIso = new Date().toISOString();
        const nextEstado =
          estado === 'generada' || estado === 'borrador' ? estado : existing.estado;

        const updateData = {
          estado: nextEstado,
          notas:
            notas !== undefined ? String(notas || '').trim().slice(0, 500) : existing.notas || '',
          updatedAt: nowIso,
          updatedBy: actor.uid,
          updatedByEmail: actor.email || '',
          updatedByName: actor.nombre || actor.email || '',
        };

        let action = 'payroll_updated';

        if (recalcular === true) {
          const coachesData = await loadActiveCoachesPayrollData(dbSvc, {
            includeHistory: true,
          });
          const calc = calculateWeeklyPayroll({
            coachesData,
            periodoInicio: existing.periodoInicio,
            periodoFin: existing.periodoFin,
          });

          if (!calc.valid || calc.detalles.length === 0) {
            return res.status(400).json({
              success: false,
              error:
                calc.error ||
                'No existen coaches calculables para recalcular este periodo.',
            });
          }

          updateData.detalles = calc.detalles;
          updateData.pendientesSnapshot = calc.pendientes;
          updateData.totalHoras = calc.totalHoras;
          updateData.totalNomina = calc.totalNomina;
          updateData.coachesIncluidos = calc.coachesIncluidos;
          updateData.coachesPendientes = calc.coachesPendientes;
          updateData.hasPendingCoaches = calc.hasPendingCoaches;
          action = 'payroll_recalculated';
        } else if (existing.estado === 'borrador' && nextEstado === 'generada') {
          action = 'payroll_generated';
        }

        const auditRef = nominaRef.collection('auditoria').doc();
        const auditEntry = {
          action,
          nominaId: cleanId,
          previousEstado: existing.estado,
          newEstado: nextEstado,
          totalHoras: updateData.totalHoras ?? existing.totalHoras,
          totalNomina: updateData.totalNomina ?? existing.totalNomina,
          actorUid: actor.uid,
          actorEmail: actor.email || '',
          actorName: actor.nombre || actor.email || '',
          timestamp: nowIso,
        };

        const batch = dbSvc.batch();
        batch.update(nominaRef, updateData);
        batch.set(auditRef, auditEntry);
        await batch.commit();

        return res.status(200).json({
          success: true,
          message:
            action === 'payroll_recalculated'
              ? 'Nómina recalculada y actualizada exitosamente.'
              : 'Nómina actualizada exitosamente.',
          data: {
            id: cleanId,
            ...existing,
            ...updateData,
          },
        });
      }

      if (req.method === 'POST') {
        const actor = await checkPermission(req, res, 'finanzas.payroll.close');
        if (!actor) return;

        const { action = '', motivo = '' } = req.body || {};

        const snap = await nominaRef.get();
        if (!snap.exists) {
          return res.status(404).json({
            success: false,
            error: 'Nómina no encontrada.',
          });
        }

        const existing = snap.data() || {};
        const nowIso = new Date().toISOString();

        if (action === 'close') {
          if (existing.estado === 'cerrada') {
            return res.status(409).json({
              success: false,
              error: 'Esta nómina ya se encuentra cerrada.',
            });
          }

          const closeUpdate = {
            estado: 'cerrada',
            closedAt: nowIso,
            closedBy: actor.uid,
            closedByEmail: actor.email || '',
            closedByName: actor.nombre || actor.email || '',
            updatedAt: nowIso,
            updatedBy: actor.uid,
            updatedByEmail: actor.email || '',
            updatedByName: actor.nombre || actor.email || '',
          };

          const auditRef = nominaRef.collection('auditoria').doc();
          const auditEntry = {
            action: 'payroll_closed',
            nominaId: cleanId,
            previousEstado: existing.estado,
            newEstado: 'cerrada',
            totalHoras: existing.totalHoras,
            totalNomina: existing.totalNomina,
            actorUid: actor.uid,
            actorEmail: actor.email || '',
            actorName: actor.nombre || actor.email || '',
            timestamp: nowIso,
          };

          const batch = dbSvc.batch();
          batch.update(nominaRef, closeUpdate);
          batch.set(auditRef, auditEntry);
          await batch.commit();

          return res.status(200).json({
            success: true,
            message: 'Nómina cerrada exitosamente. Los valores históricos han quedado protegidos.',
            data: {
              id: cleanId,
              ...existing,
              ...closeUpdate,
            },
          });
        }

        if (action === 'create_correction') {
          if (existing.estado !== 'cerrada') {
            return res.status(400).json({
              success: false,
              error: 'Solo se pueden emitir correcciones auditables a partir de una nómina cerrada.',
            });
          }

          const cleanMotivo = String(motivo || '').trim();
          if (!cleanMotivo || cleanMotivo.length < 5) {
            return res.status(400).json({
              success: false,
              error: 'Debes indicar un motivo de corrección descriptivo (mínimo 5 caracteres).',
            });
          }

          const coachesData = await loadActiveCoachesPayrollData(dbSvc, {
            includeHistory: true,
          });
          const calc = calculateWeeklyPayroll({
            coachesData,
            periodoInicio: existing.periodoInicio,
            periodoFin: existing.periodoFin,
          });

          if (!calc.valid || calc.detalles.length === 0) {
            return res.status(400).json({
              success: false,
              error:
                calc.error ||
                'No existen datos suficientes para generar la corrección de este periodo.',
            });
          }

          const newRef = dbSvc.collection('nominasCoaches').doc();
          const newVersion = (existing.version || 1) + 1;

          const correctionDoc = {
            periodoInicio: existing.periodoInicio,
            periodoFin: existing.periodoFin,
            periodoLabel: existing.periodoLabel,
            estado: 'borrador',
            version: newVersion,
            supersedesNominaId: cleanId,
            motivoCorreccion: cleanMotivo.slice(0, 500),
            moneda: 'MXN',
            detalles: calc.detalles,
            pendientesSnapshot: calc.pendientes,
            totalHoras: calc.totalHoras,
            totalNomina: calc.totalNomina,
            coachesIncluidos: calc.coachesIncluidos,
            coachesPendientes: calc.coachesPendientes,
            hasPendingCoaches: calc.hasPendingCoaches,
            notas: `Corrección de nómina ${cleanId.slice(0, 10)}: ${cleanMotivo.slice(0, 300)}`,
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

          const origAuditRef = nominaRef.collection('auditoria').doc();
          const newAuditRef = newRef.collection('auditoria').doc();

          const batch = dbSvc.batch();
          batch.set(newRef, correctionDoc);
          batch.set(newAuditRef, {
            action: 'payroll_correction_created',
            nominaId: newRef.id,
            supersedesNominaId: cleanId,
            motivo: cleanMotivo.slice(0, 500),
            totalHoras: calc.totalHoras,
            totalNomina: calc.totalNomina,
            actorUid: actor.uid,
            actorEmail: actor.email || '',
            actorName: actor.nombre || actor.email || '',
            timestamp: nowIso,
          });
          batch.set(origAuditRef, {
            action: 'payroll_correction_requested',
            nominaId: cleanId,
            correctionNominaId: newRef.id,
            motivo: cleanMotivo.slice(0, 500),
            actorUid: actor.uid,
            actorEmail: actor.email || '',
            actorName: actor.nombre || actor.email || '',
            timestamp: nowIso,
          });
          await batch.commit();

          return res.status(201).json({
            success: true,
            message: `Se creó la corrección (versión ${newVersion}) en estado borrador sin modificar la nómina cerrada original.`,
            data: {
              id: newRef.id,
              ...correctionDoc,
            },
          });
        }

        return res.status(400).json({
          success: false,
          error: 'Acción no válida. Usa "close" o "create_correction".',
        });
      }

      return res.status(405).json({
        success: false,
        error: 'Método no permitido',
      });
    } catch (error) {
      console.error(
        `[api/finanzas/nomina-coaches/${cleanId}] Error ${req.method}:`,
        error?.code || error?.message
      );
      return res.status(500).json({
        success: false,
        error: 'Error interno al procesar la nómina solicitada.',
      });
    }
  };
}

export default createNominaDetailHandler();
