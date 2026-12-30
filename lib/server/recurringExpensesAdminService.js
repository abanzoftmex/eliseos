/**
 * Servicio server-only (Firebase Admin SDK) para generación atómica e idempotente
 * de gastos recurrentes desde el cron `/api/recurring-expenses/generate`.
 * No modifica `recurringExpenseService.js` (usado por el navegador).
 */

import { FieldValue } from 'firebase-admin/firestore';
import { roundMoney } from '../finance/cargoPaymentUtils.js';
import { sanitizeString } from './inputValidation.js';

export const ALLOWED_RECURRING_FREQUENCIES = new Set([
  'daily',
  'weekly',
  'biweekly',
  'monthly',
]);

export function getMexicoDate(now = new Date()) {
  const mexicoDateStr = now.toLocaleString('en-US', { timeZone: 'America/Mexico_City' });
  return new Date(mexicoDateStr);
}

export function formatDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shouldGenerateForDate(currentDate, frequency, generatedDates = [], startDate = null) {
  if (!ALLOWED_RECURRING_FREQUENCIES.has(frequency)) return false;

  if (startDate) {
    const startObj = typeof startDate?.toDate === 'function' ? startDate.toDate() : new Date(startDate);
    if (!Number.isNaN(startObj.getTime()) && startObj > currentDate) {
      return false;
    }
  }

  const dateKey = formatDateKey(currentDate);
  if (Array.isArray(generatedDates) && generatedDates.includes(dateKey)) {
    return false;
  }

  switch (frequency) {
    case 'daily':
      return true;
    case 'weekly':
      return currentDate.getDay() === 1;
    case 'biweekly': {
      const day = currentDate.getDate();
      const lastDayOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
      return day === 15 || day === lastDayOfMonth - 1;
    }
    case 'monthly':
      return currentDate.getDate() === 1;
    default:
      return false;
  }
}

/**
 * Genera transacciones pendientes de gastos recurrentes de forma 100% atómica e idempotente.
 * Cada gasto+fecha usa un ID determinista `rec_${expenseId}_${todayKey}` dentro de `runTransaction`
 * para impedir duplicados ante reintentos o ejecuciones concurrentes.
 */
export async function generatePendingRecurringTransactionsAdmin(
  {
    actor = { uid: 'system-cron', email: 'system@eliseos.internal' },
    now = new Date(),
  } = {},
  dbSvc
) {
  const activeSnap = await dbSvc
    .collection('recurringExpenses')
    .where('isActive', '==', true)
    .get();

  const today = getMexicoDate(now);
  const todayKey = formatDateKey(today);
  const generatedTransactions = [];
  let skippedCount = 0;

  for (const expenseDoc of activeSnap.docs) {
    const expenseId = expenseDoc.id;
    const raw = expenseDoc.data() || {};
    const frequency = raw.frequency || 'monthly';
    const amount = roundMoney(raw.amount);

    if (!ALLOWED_RECURRING_FREQUENCIES.has(frequency) || !Number.isFinite(amount) || amount <= 0) {
      skippedCount += 1;
      continue;
    }

    const deterministicTxId = `rec_${expenseId}_${todayKey}`;
    const expenseRef = dbSvc.collection('recurringExpenses').doc(expenseId);
    const txRef = dbSvc.collection('transactions').doc(deterministicTxId);
    const logRef = dbSvc.collection('logs').doc();

    const result = await dbSvc.runTransaction(async (tx) => {
      // TODAS las lecturas antes de cualquier escritura
      const [expSnap, existingTxSnap] = await Promise.all([
        tx.get(expenseRef),
        tx.get(txRef),
      ]);

      if (!expSnap.exists) return { created: false };
      const expData = expSnap.data() || {};
      if (expData.isActive !== true) return { created: false };
      if (existingTxSnap.exists) return { created: false };

      const expFreq = expData.frequency || 'monthly';
      const expAmount = roundMoney(expData.amount);
      if (!ALLOWED_RECURRING_FREQUENCIES.has(expFreq) || !Number.isFinite(expAmount) || expAmount <= 0) {
        return { created: false };
      }

      const existingGeneratedDates = Array.isArray(expData.generatedDates)
        ? expData.generatedDates
        : Array.isArray(expData.generatedMonths)
        ? expData.generatedMonths
        : [];
      const existingGeneratedMonths = Array.isArray(expData.generatedMonths)
        ? expData.generatedMonths
        : [];

      const due = shouldGenerateForDate(today, expFreq, existingGeneratedDates, expData.startDate || null);
      if (!due) return { created: false };

      const cleanDesc = sanitizeString(expData.description || 'Gasto recurrente', 300);
      const txPayload = {
        type: 'salida',
        generalId: expData.generalId || null,
        conceptId: expData.conceptId || null,
        subconceptId: expData.subconceptId || null,
        description: `${cleanDesc} (Recurrente)`,
        amount: expAmount,
        date: today,
        providerId: expData.providerId || null,
        division: expData.division || null,
        isRecurring: true,
        recurringExpenseId: expenseId,
        recurringDateKey: todayKey,
        status: 'pendiente',
        payments: [],
        totalPaid: 0,
        balance: expAmount,
        createdBy: actor.uid,
        createdByEmail: actor.email,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      const updatedGeneratedDates = [...existingGeneratedDates, todayKey];
      const expenseUpdate = {
        lastGenerated: FieldValue.serverTimestamp(),
        generatedDates: updatedGeneratedDates,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (expFreq === 'monthly') {
        expenseUpdate.generatedMonths = existingGeneratedMonths.includes(todayKey)
          ? existingGeneratedMonths
          : [...existingGeneratedMonths, todayKey];
      }

      tx.set(txRef, txPayload);
      tx.update(expenseRef, expenseUpdate);
      tx.set(logRef, {
        action: 'create',
        entity: 'transaction',
        entityId: deterministicTxId,
        userId: actor.uid,
        userEmail: actor.email,
        details: {
          recurringExpenseId: expenseId,
          dateKey: todayKey,
          amount: expAmount,
        },
        timestamp: FieldValue.serverTimestamp(),
      });

      return { created: true, transactionId: deterministicTxId, amount: expAmount };
    });

    if (result.created) {
      generatedTransactions.push({
        id: result.transactionId,
        recurringExpenseId: expenseId,
        amount: result.amount,
        dateKey: todayKey,
      });
    } else {
      skippedCount += 1;
    }
  }

  return {
    generatedTransactions,
    skippedCount,
    dateKey: todayKey,
  };
}
