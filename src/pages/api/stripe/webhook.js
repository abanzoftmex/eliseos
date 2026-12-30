import Stripe from 'stripe';
import { adminDb } from '../../../core/firebase/admin.js';
import { applyPaidCheckoutSessionAdmin } from '../../../../lib/server/stripeAdminService.js';

// Disable Next.js body parsing — Stripe needs the raw body to verify HMAC signatures
export const config = {
  api: { bodyParser: false },
};

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function createStripeWebhookHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const getRawBodyFn = deps.getRawBody || readRawBody;
  const getStripeClient = () => {
    if (deps.stripe) return deps.stripe;
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return null;
    return new Stripe(key);
  };

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).end('Method Not Allowed');
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const rawBody = await getRawBodyFn(req);
    const sig = req.headers?.['stripe-signature'];
    const webhookSecret =
      deps.webhookSecret !== undefined ? deps.webhookSecret : process.env.STRIPE_WEBHOOK_SECRET;

    let event;
    if (webhookSecret) {
      const stripe = getStripeClient();
      if (!stripe) {
        return res.status(500).send('Webhook misconfigured');
      }
      if (!sig) {
        return res.status(400).send('Webhook Error: Missing stripe-signature header');
      }
      try {
        event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
      } catch (err) {
        console.error('Stripe webhook signature verification failed:', err?.message);
        return res.status(400).send(`Webhook Error: ${err?.message || 'Invalid signature'}`);
      }
    } else if (process.env.NODE_ENV === 'development') {
      try {
        event = JSON.parse(rawBody.toString());
      } catch {
        return res.status(400).send('Invalid JSON');
      }
    } else {
      // Fail-closed en producción y entornos de prueba si falta STRIPE_WEBHOOK_SECRET
      console.error('STRIPE_WEBHOOK_SECRET is not set — refusing unsigned webhook.');
      return res.status(500).send('Webhook misconfigured');
    }

    try {
      if (event.type === 'checkout.session.completed') {
        const session = event.data?.object;
        if (session?.payment_status === 'paid') {
          const result = await applyPaidCheckoutSessionAdmin(session, dbSvc);
          if (result.failures.length > 0) {
            throw new Error(`Failed to mark ${result.failures.length} item(s): ${result.failures.join('; ')}`);
          }
        }
      } else if (event.type === 'payment_intent.payment_failed') {
        console.warn('Payment failed for intent:', event.data?.object?.id);
      }
    } catch (error) {
      console.error('Error processing webhook event:', error?.message);
      return res.status(500).json({ error: 'Error procesando el evento; Stripe reintentará' });
    }

    return res.status(200).json({ received: true });
  };
}

export default createStripeWebhookHandler();
