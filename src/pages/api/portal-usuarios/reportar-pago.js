import crypto from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import {
  computeActivityFinancials,
  validateReportAmount,
  isValidEvidenceUrl,
  roundMoney,
} from '../../../../lib/finance/cargoPaymentUtils.js';
import { isSafeDocId, sanitizeString } from '../../../../lib/server/inputValidation.js';

export function createReportarPagoHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const session = await requireSession(req, res, dbSvc);
    if (!session) return;

    try {
      const body = req.body || {};
      const targetId = body.assignmentId || body.activityId;

      if (!isSafeDocId(targetId)) {
        return res.status(400).json({ error: 'ID de actividad inválido o no proporcionado' });
      }
      const cleanTargetId = targetId.trim();

      const rawAmount = body.amount !== undefined ? body.amount : body.monto;
      const preCheck = validateReportAmount(rawAmount);
      if (!preCheck.valid) {
        return res.status(400).json({ error: preCheck.error });
      }

      const rawEvidenceUrl = body.evidenceUrl !== undefined ? body.evidenceUrl : body.evidenciaUrl;
      if (!isValidEvidenceUrl(rawEvidenceUrl)) {
        return res.status(400).json({
          error: 'La URL de evidencia es obligatoria y debe ser válida.',
        });
      }

      const cleanEvidenceUrl = rawEvidenceUrl.trim();
      const cleanNotes =
        sanitizeString(body.notes !== undefined ? body.notes : body.notas, 500) ||
        'Abono reportado desde portal';

      const userCollection = session.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const asignadasCol = dbSvc
        .collection(userCollection)
        .doc(session.userId)
        .collection('clasesAsignadas');

      // Resolver referencia estrictamente bajo session.userId (ignora userId/userCollection del body)
      let assignmentRef = asignadasCol.doc(cleanTargetId);
      const directSnap = await assignmentRef.get();
      if (!directSnap.exists) {
        const listSnap = await asignadasCol.get();
        const match = (listSnap.docs || []).find(
          (d) => d.id === cleanTargetId || d.data()?.idClase === cleanTargetId
        );
        if (!match) {
          return res.status(404).json({
            error: 'No pudimos localizar la actividad. Por favor, refresca el listado de deudas e intenta de nuevo.',
          });
        }
        assignmentRef = match.ref;
      }

      // Transacción atómica: valida saldo reportable real y evita sobre-reporte concurrente
      const txResult = await dbSvc.runTransaction(async (tx) => {
        const snap = await tx.get(assignmentRef);
        if (!snap.exists) {
          return { status: 404, body: { error: 'Actividad no encontrada para este usuario.' } };
        }

        const data = snap.data() || {};
        if (data.isPaid === true) {
          return { status: 409, body: { error: 'Esta actividad ya se encuentra pagada.' } };
        }

        let precio = roundMoney(data.precio || data.price || 0);
        if (precio <= 0 && data.idClase && isSafeDocId(String(data.idClase))) {
          const classSnap = await tx.get(dbSvc.collection('clases').doc(String(data.idClase)));
          if (classSnap.exists) {
            precio = roundMoney(classSnap.data()?.precio || 0);
          }
        }

        const abonos = Array.isArray(data.abonosReportados) ? data.abonosReportados : [];
        const fin = computeActivityFinancials({ ...data, precio, price: precio });

        // Validar importe contra saldo reportable si existe precio definido
        const balanceCheck =
          fin.montoOriginal > 0
            ? validateReportAmount(rawAmount, fin.saldoReportable)
            : preCheck;
        if (!balanceCheck.valid) {
          return { status: 400, body: { error: balanceCheck.error } };
        }

        const nowIso = new Date().toISOString();
        const nuevoAbono = {
          id: crypto.randomUUID(),
          monto: balanceCheck.amount,
          evidenciaUrl: cleanEvidenceUrl,
          notas: cleanNotes,
          fechaReporte: nowIso,
          estado: 'pendiente',
        };

        const nextAbonos = [...abonos, nuevoAbono];
        const nextTotalReportado = roundMoney(
          fin.totalValidado + fin.totalPendienteValidacion + balanceCheck.amount
        );

        tx.update(assignmentRef, {
          paymentPendingValidation: true,
          paymentAmountReported: balanceCheck.amount,
          paymentEvidenceUrl: cleanEvidenceUrl,
          paymentNotes: cleanNotes,
          paymentReportedAt: FieldValue.serverTimestamp(),
          abonosReportados: nextAbonos,
          totalReportado: nextTotalReportado,
          updatedAt: FieldValue.serverTimestamp(),
        });

        return {
          status: 200,
          body: {
            success: true,
            abonoId: nuevoAbono.id,
            message: 'Abono registrado correctamente',
            totalReportado: nextTotalReportado,
          },
        };
      });

      return res.status(txResult.status).json(txResult.body);
    } catch (error) {
      console.error('API Error [reportar-pago]:', error?.message);
      return res.status(500).json({ error: 'Error al procesar el pago' });
    }
  };
}

export default createReportarPagoHandler();
