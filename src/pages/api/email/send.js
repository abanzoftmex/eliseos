import { requireAuth } from '../../../../lib/server/requirePermission';
import { processFinancialEmailNotification } from '../../../../lib/server/emailNotifications';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ success: false, error: 'Método no permitido' });
  }

  const actor = await requireAuth(req, res);
  if (!actor) return;

  const result = await processFinancialEmailNotification({
    actor,
    body: req.body,
  });

  return res.status(result.status).json(result.payload);
}
