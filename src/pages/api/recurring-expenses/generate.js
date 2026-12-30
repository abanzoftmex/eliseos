import { adminDb } from '../../../core/firebase/admin.js';
import { requireCronAuth } from '../../../../lib/server/cronAuth.js';
import { applyNoStoreHeaders } from '../../../../lib/server/memberLookupAdmin.js';
import { generatePendingRecurringTransactionsAdmin } from '../../../../lib/server/recurringExpensesAdminService.js';

export function createRecurringExpensesGenerateHandler(deps = {}) {
  const checkCronAuth = deps.requireCronAuth || requireCronAuth;
  const dbSvc = deps.adminDb || adminDb;
  const nowFn = deps.now || (() => new Date());

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (!checkCronAuth(req, res)) {
      return;
    }

    try {
      const { generatedTransactions, skippedCount, dateKey } =
        await generatePendingRecurringTransactionsAdmin(
          {
            actor: {
              uid: 'system-cron',
              email: 'system@eliseos.internal',
            },
            now: nowFn(),
          },
          dbSvc
        );

      return res.status(200).json({
        success: true,
        message: `Generated ${generatedTransactions.length} pending transactions`,
        count: generatedTransactions.length,
        skipped: skippedCount,
        dateKey,
      });
    } catch (error) {
      console.error('[cron/recurring-expenses] Error generating recurring transactions:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error al generar transacciones recurrentes',
      });
    }
  };
}

export default createRecurringExpensesGenerateHandler();
