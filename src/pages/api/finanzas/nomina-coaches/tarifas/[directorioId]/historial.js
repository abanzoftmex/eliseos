/**
 * Endpoint: GET /api/finanzas/nomina-coaches/tarifas/[directorioId]/historial
 * Retorna el historial cronológico descendente de cambios de tarifa de un coach.
 */

import { adminDb } from '../../../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../../../lib/server/requirePermission.js';

export function createCoachTarifaHistorialHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ success: false, error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'finanzas.payroll.view');
    if (!actor) return;

    const { directorioId } = req.query || {};
    const cleanId = String(directorioId || '').trim();
    if (!cleanId) {
      return res.status(400).json({
        success: false,
        error: 'El identificador del coach es requerido.',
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
      const rateRef = dbSvc.collection('coachTarifas').doc(cleanId);
      const [rateSnap, histSnap] = await Promise.all([
        rateRef.get(),
        rateRef.collection('historial').orderBy('createdAt', 'desc').get().catch(() => ({ docs: [] })),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          directorioId: cleanId,
          tarifaActual: rateSnap.exists ? rateSnap.data() : null,
          historial: histSnap.docs.map((d) => ({
            id: d.id,
            ...d.data(),
          })),
        },
      });
    } catch (error) {
      console.error(
        `[api/finanzas/nomina-coaches/tarifas/${cleanId}/historial] Error:`,
        error?.code || error?.message
      );
      return res.status(500).json({
        success: false,
        error: 'Error interno al consultar el historial de tarifas.',
      });
    }
  };
}

export default createCoachTarifaHistorialHandler();
