/**
 * Servicio server-only (Firebase Admin SDK) para aplicación atómica e idempotente
 * de pagos confirmados por Stripe (usado por verify-session, reconcile y webhook).
 * Nunca debe importarse desde componentes del navegador.
 */

import { FieldValue } from 'firebase-admin/firestore';
import { isSafeDocId } from './inputValidation.js';
import { roundMoney } from '../finance/cargoPaymentUtils.js';

export const ALLOWED_MEMBER_COLLECTIONS = new Set(['clientes', 'atletas']);
export const ALLOWED_STRIPE_ITEM_TYPES = new Set(['clase', 'venta_pos', 'plan']);

/**
 * Aplica de forma atómica e idempotente (vía `runTransaction`) los items pagados
 * de una Checkout Session de Stripe sobre Firestore Admin SDK.
 */
export async function applyPaidCheckoutSessionAdmin(stripeSession, dbSvc) {
  const metadata = stripeSession?.metadata || {};
  const { userId, userCollection, itemIds, itemTypes } = metadata;

  if (
    !isSafeDocId(userId) ||
    !ALLOWED_MEMBER_COLLECTIONS.has(String(userCollection || '')) ||
    typeof itemIds !== 'string' ||
    !itemIds.trim()
  ) {
    return { applied: 0, failures: [] };
  }

  const cleanUserId = userId.trim();
  const cleanCollection = String(userCollection).trim();
  const stripeSessionId = String(stripeSession.id || '').trim();
  if (!isSafeDocId(stripeSessionId)) {
    return { applied: 0, failures: ['Invalid stripeSession.id'] };
  }

  const ids = itemIds.split(',').map((s) => s.trim()).filter(Boolean);
  const tipos = typeof itemTypes === 'string'
    ? itemTypes.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  let applied = 0;
  const failures = [];
  const nowIso = new Date().toISOString();

  for (let i = 0; i < ids.length; i++) {
    const itemId = ids[i];
    const tipo = tipos[i] || 'clase';

    if (!isSafeDocId(itemId) || !ALLOWED_STRIPE_ITEM_TYPES.has(tipo)) {
      failures.push(`Invalid item ${itemId} (${tipo})`);
      continue;
    }

    try {
      if (tipo === 'clase') {
        const ref = dbSvc
          .collection(cleanCollection)
          .doc(cleanUserId)
          .collection('clasesAsignadas')
          .doc(itemId);

        const didApply = await dbSvc.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) return false;
          const data = snap.data() || {};
          const abonos = Array.isArray(data.abonosReportados) ? data.abonosReportados : [];
          if (data.isPaid === true || abonos.some((a) => a?.id === stripeSessionId)) {
            return false;
          }

          let amount = roundMoney(data.precio || data.price || 0);
          if (amount <= 0 && data.idClase && isSafeDocId(String(data.idClase))) {
            const classSnap = await tx.get(dbSvc.collection('clases').doc(String(data.idClase)));
            if (classSnap.exists) {
              amount = roundMoney(classSnap.data()?.precio || 0);
            }
          }

          const nuevoAbono = {
            id: stripeSessionId,
            monto: amount,
            estado: 'validado',
            metodo: 'stripe',
            fechaReporte: nowIso,
          };

          tx.update(ref, {
            isPaid: true,
            paymentPendingValidation: false,
            totalValidado: amount,
            stripeSessionId,
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
            abonosReportados: [...abonos, nuevoAbono],
          });
          return true;
        });

        if (didApply) applied += 1;
      } else if (tipo === 'venta_pos') {
        const ref = dbSvc
          .collection(cleanCollection)
          .doc(cleanUserId)
          .collection('cargos')
          .doc(itemId);

        const didApply = await dbSvc.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) return false;
          const data = snap.data() || {};
          const abonos = Array.isArray(data.abonosReportados) ? data.abonosReportados : [];
          if (
            data.isPaid === true ||
            data.estatus === 'pagado' ||
            abonos.some((a) => a?.id === stripeSessionId)
          ) {
            return false;
          }

          const montoTotal = roundMoney(data.monto || 0);
          const pendingAmount = Math.max(0, roundMoney(montoTotal - roundMoney(data.totalValidado || 0)));

          const nuevoAbono = {
            id: stripeSessionId,
            monto: pendingAmount,
            estado: 'validado',
            metodo: 'stripe',
            fechaReporte: nowIso,
          };

          tx.update(ref, {
            isPaid: true,
            paymentPendingValidation: false,
            estatus: 'pagado',
            totalValidado: montoTotal,
            montoPagado: montoTotal,
            stripeSessionId,
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
            abonosReportados: [...abonos, nuevoAbono],
          });
          return true;
        });

        if (didApply) applied += 1;
      } else if (tipo === 'plan') {
        const ref = dbSvc
          .collection(cleanCollection)
          .doc(cleanUserId)
          .collection('paquetesAsignados')
          .doc(itemId);

        const didApply = await dbSvc.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) return false;
          const data = snap.data() || {};
          const total = roundMoney(data.precioFinal ?? data.precio ?? 0);
          const already = roundMoney(data.montoPagado || 0);
          if (total - already <= 0) return false;

          tx.update(ref, {
            montoPagado: total,
            stripeSessionId,
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          return true;
        });

        if (didApply) applied += 1;
      }
    } catch (err) {
      console.error(`Error aplicando pago Stripe del item ${itemId} (${tipo}):`, err?.message);
      failures.push(`${itemId} (${tipo}): ${err?.message || 'error'}`);
    }
  }

  // Marcar el documento de reconciliación como aplicado si existe
  try {
    const checkoutRef = dbSvc
      .collection(cleanCollection)
      .doc(cleanUserId)
      .collection('stripeCheckouts')
      .doc(stripeSessionId);
    const checkoutSnap = await checkoutRef.get();
    if (checkoutSnap.exists && checkoutSnap.data()?.applied !== true) {
      await checkoutRef.update({
        applied: true,
        result: 'paid',
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  } catch (_) {
    // No fatal si no existe registro de reconciliación
  }

  return { applied, failures };
}
