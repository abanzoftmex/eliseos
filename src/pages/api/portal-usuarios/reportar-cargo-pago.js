import crypto from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../../src/core/firebase/admin';
import { getSessionFromRequest } from '../../../../lib/portalAuth';
import {
  computeCargoFinancials,
  validateReportAmount,
  isValidEvidenceUrl,
  roundMoney,
} from '../../../../lib/finance/cargoPaymentUtils';
import { isSafeDocId } from '../../../../lib/server/inputValidation';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    // 1. Autenticación obligatoria antes de cualquier operación
    const session = await getSessionFromRequest(req);
    if (!session?.userId) {
      return res.status(401).json({ error: 'Sesión no válida' });
    }

    const { cargoId, monto, evidenciaUrl, notas, idempotencyKey: bodyIdempKey } = req.body || {};

    if (!isSafeDocId(cargoId)) {
      return res.status(400).json({ error: 'El identificador del cargo es obligatorio y debe ser válido.' });
    }

    if (!isValidEvidenceUrl(evidenciaUrl)) {
      return res.status(400).json({ error: 'La URL de evidencia es obligatoria y debe ser válida.' });
    }

    // Validación preliminar estricta del formato/rango del importe (sin mutar silenciosamente)
    const preCheck = validateReportAmount(monto);
    if (!preCheck.valid) {
      return res.status(400).json({ error: preCheck.error });
    }

    const rawIdempKey = req.headers['idempotency-key'] || bodyIdempKey || null;
    const idempotencyKey =
      typeof rawIdempKey === 'string' && rawIdempKey.trim()
        ? rawIdempKey.trim().slice(0, 128)
        : null;

    const cleanCargoId = cargoId.trim();
    const cleanEvidenceUrl = evidenciaUrl.trim();
    const cleanNotas =
      typeof notas === 'string' && notas.trim()
        ? notas.trim().slice(0, 500)
        : 'Abono reportado desde portal';

    // Determinar colección del usuario autenticado
    const clienteRef = adminDb.collection('clientes').doc(session.userId);
    const clienteSnap = await clienteRef.get();
    let userCollection = 'clientes';
    if (!clienteSnap.exists) {
      const atletaSnap = await adminDb.collection('atletas').doc(session.userId).get();
      if (!atletaSnap.exists) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }
      userCollection = 'atletas';
    }

    const cargoRef = adminDb
      .collection(userCollection)
      .doc(session.userId)
      .collection('cargos')
      .doc(cleanCargoId);

    // 2. Transacción atómica para protección contra concurrencia y doble envío
    const txResult = await adminDb.runTransaction(async (tx) => {
      const cargoSnap = await tx.get(cargoRef);
      if (!cargoSnap.exists) {
        return { status: 404, body: { error: 'No se encontró el cargo para este usuario' } };
      }

      const data = cargoSnap.data() || {};
      const abonos = Array.isArray(data.abonosReportados) ? data.abonosReportados : [];

      // 2a. Idempotencia explícita por idempotencyKey
      if (idempotencyKey) {
        const existingByKey = abonos.find((a) => a?.idempotencyKey === idempotencyKey);
        if (existingByKey) {
          return {
            status: 200,
            body: {
              success: true,
              duplicate: true,
              abonoId: existingByKey.id,
              message: 'Abono ya registrado previamente',
            },
          };
        }
      }

      // 2b. Protección contra doble envío rápido con idéntica evidencia y monto
      const nowMs = Date.now();
      const recentDuplicate = abonos.find((a) => {
        if (a?.estado !== 'pendiente') return false;
        if (a?.evidenciaUrl !== cleanEvidenceUrl) return false;
        if (roundMoney(a?.monto) !== preCheck.amount) return false;
        const ts = a?.fechaReporte ? new Date(a.fechaReporte).getTime() : 0;
        return Number.isFinite(ts) && Math.abs(nowMs - ts) <= 60_000;
      });
      if (recentDuplicate) {
        return {
          status: 200,
          body: {
            success: true,
            duplicate: true,
            abonoId: recentDuplicate.id,
            message: 'Abono ya registrado previamente',
          },
        };
      }

      if (data.isPaid || data.estatus === 'pagado') {
        return { status: 409, body: { error: 'Este cargo ya se encuentra liquidado.' } };
      }
      if (data.estatus === 'cancelado') {
        return { status: 409, body: { error: 'Este cargo se encuentra cancelado.' } };
      }

      // 2c. Validar monto contra saldo reportable real dentro de la transacción
      const financials = computeCargoFinancials(data);
      const balanceCheck = validateReportAmount(monto, financials.saldoReportable);
      if (!balanceCheck.valid) {
        return { status: 400, body: { error: balanceCheck.error } };
      }

      const nuevoAbono = {
        id: crypto.randomUUID(),
        ...(idempotencyKey ? { idempotencyKey } : {}),
        monto: balanceCheck.amount,
        evidenciaUrl: cleanEvidenceUrl,
        notas: cleanNotas,
        fechaReporte: new Date(nowMs).toISOString(),
        estado: 'pendiente',
      };

      const nextAbonos = [...abonos, nuevoAbono];
      const nextTotalReportado = roundMoney(
        financials.totalValidado + financials.totalPendienteValidacion + balanceCheck.amount
      );

      tx.update(cargoRef, {
        paymentPendingValidation: true,
        abonosReportados: nextAbonos,
        totalReportado: nextTotalReportado,
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        status: 200,
        body: {
          success: true,
          abonoId: nuevoAbono.id,
          saldoRestanteReportable: roundMoney(financials.saldoReportable - balanceCheck.amount),
          message: 'Abono registrado correctamente',
        },
      };
    });

    return res.status(txResult.status).json(txResult.body);
  } catch (error) {
    console.error('API Error [reportar-cargo-pago]:', error);
    return res.status(500).json({ error: error.message || 'Error interno' });
  }
}
