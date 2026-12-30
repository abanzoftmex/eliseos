import Stripe from 'stripe';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import { isSafeDocId } from '../../../../lib/server/inputValidation.js';
import { applyPaidCheckoutSessionAdmin } from '../../../../lib/server/stripeAdminService.js';

export function createStripeVerifySessionHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;
  const getStripeClient = () => {
    if (deps.stripe) return deps.stripe;
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return null;
    return new Stripe(key);
  };

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const portalSession = await requireSession(req, res, dbSvc);
    if (!portalSession) return;

    const { session_id } = req.query || {};
    if (!isSafeDocId(session_id)) {
      return res.status(400).json({ error: 'session_id válido requerido' });
    }
    const cleanSessionId = session_id.trim();

    const stripe = getStripeClient();
    if (!stripe) {
      return res.status(503).json({ error: 'Servicio de pagos Stripe no configurado' });
    }

    try {
      let stripeSession;
      try {
        stripeSession = await stripe.checkout.sessions.retrieve(cleanSessionId);
      } catch {
        return res.status(404).json({ error: 'Sesión de pago no encontrada' });
      }

      // Ownership estricto: impedir IDOR consultando/aplicando sesiones de otro miembro
      if (String(stripeSession.metadata?.userId || '') !== String(portalSession.userId)) {
        return res.status(403).json({ error: 'Acceso denegado' });
      }

      const isPaid = stripeSession.payment_status === 'paid';

      if (isPaid) {
        await applyPaidCheckoutSessionAdmin(stripeSession, dbSvc);
      }

      return res.status(200).json({
        ok: true,
        isPaid,
        status: stripeSession.payment_status,
        amountTotal: stripeSession.amount_total,
        currency: stripeSession.currency,
        customerEmail: stripeSession.customer_email,
        itemCount: stripeSession.metadata?.itemIds
          ? stripeSession.metadata.itemIds.split(',').filter(Boolean).length
          : 0,
      });
    } catch (error) {
      console.error('Error en verify-session:', error?.message);
      return res.status(500).json({ error: 'Error al verificar el pago' });
    }
  };
}

export default createStripeVerifySessionHandler();
