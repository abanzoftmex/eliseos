/**
 * Endpoint: GET /api/finanzas/nomina-coaches/[id]/export?format=pdf|xlsx
 * Exporta la nómina guardada (snapshots inmutables) en PDF o Excel (.xlsx) real
 * utilizando exactamente los mismos datos desde `coachPayrollExport.js`.
 */

import { adminDb } from '../../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../../lib/server/requirePermission.js';
import {
  generatePayrollPdfBuffer,
  generatePayrollExcelBuffer,
} from '../../../../../../lib/payroll/coachPayrollExport.js';

export function createExportNominaHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ success: false, error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'finanzas.payroll.export');
    if (!actor) return;

    const { id, format = 'pdf' } = req.query || {};
    const cleanId = String(id || '').trim();
    const cleanFormat = String(format || 'pdf').trim().toLowerCase();

    if (!cleanId) {
      return res.status(400).json({
        success: false,
        error: 'El identificador de la nómina es requerido.',
      });
    }

    if (cleanFormat !== 'pdf' && cleanFormat !== 'xlsx') {
      return res.status(400).json({
        success: false,
        error: 'Formato no válido. Utiliza "pdf" o "xlsx".',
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
      const nominaRef = dbSvc.collection('nominasCoaches').doc(cleanId);
      const snap = await nominaRef.get();
      if (!snap.exists) {
        return res.status(404).json({
          success: false,
          error: 'Nómina no encontrada.',
        });
      }

      const nominaData = { id: snap.id, ...snap.data() };
      const actorInfo = {
        uid: actor.uid,
        email: actor.email || '',
        nombre: actor.nombre || actor.email || '',
      };

      const fileSlug = `nomina-coaches-${nominaData.periodoInicio || 'periodo'}_${nominaData.periodoFin || ''}`.replace(
        /[^a-zA-Z0-9_-]/g,
        ''
      );

      let buffer;
      let contentType;
      let filename;

      if (cleanFormat === 'pdf') {
        buffer = generatePayrollPdfBuffer(nominaData, actorInfo);
        contentType = 'application/pdf';
        filename = `${fileSlug}.pdf`;
      } else {
        buffer = generatePayrollExcelBuffer(nominaData, actorInfo);
        contentType =
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        filename = `${fileSlug}.xlsx`;
      }

      // Auditoría no bloqueante de exportación
      try {
        await nominaRef.collection('auditoria').add({
          action: cleanFormat === 'pdf' ? 'payroll_exported_pdf' : 'payroll_exported_xlsx',
          nominaId: cleanId,
          format: cleanFormat,
          actorUid: actor.uid,
          actorEmail: actor.email || '',
          actorName: actor.nombre || actor.email || '',
          timestamp: new Date().toISOString(),
        });
      } catch (_) {
        // No bloquear la descarga si falla el log de auditoría
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', buffer.length);
      return res.status(200).send(buffer);
    } catch (error) {
      console.error(
        `[api/finanzas/nomina-coaches/${cleanId}/export] Error:`,
        error?.code || error?.message
      );
      return res.status(500).json({
        success: false,
        error: 'Error interno al exportar la nómina.',
      });
    }
  };
}

export default createExportNominaHandler();
