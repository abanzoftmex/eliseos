import Stripe from 'stripe';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import { applyPaidCheckoutSessionAdmin } from '../../../../lib/server/stripeAdminService.js';

export function createStripeReconcileHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;
  const getStripeClient = () => {
    if (deps.stripe) return deps.stripe;
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return null;
    return new Stripe(key);
  };

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const portalSession = await requireSession(req, res, dbSvc);
    if (!portalSession) return;

    const stripe = getStripeClient();
    if (!stripe) {
      return res.status(200).json({
        ok: true,
        stripeAvailable: false,
        skipped: true,
        checked: 0,
        applied: 0,
      });
    }

    try {
      const userCollection = portalSession.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const pendientesSnap = await dbSvc
        .collection(userCollection)
        .doc(portalSession.userId)
        .collection('stripeCheckouts')
        .where('applied', '==', false)
        .limit(25)
        .get();

      let applied = 0;
      let checked = 0;

      for (const d of pendientesSnap.docs || []) {
        checked += 1;
        const sessionId = d.id;
        let stripeSession;
        try {
          stripeSession = await stripe.checkout.sessions.retrieve(sessionId);
        } catch {
          continue;
        }

        // Ownership estricto: solo aplicar sesiones pertenecientes al miembro autenticado
        if (String(stripeSession.metadata?.userId || '') !== String(portalSession.userId)) {
          continue;
        }

        if (stripeSession.payment_status === 'paid') {
          const r = await applyPaidCheckoutSessionAdmin(stripeSession, dbSvc);
          applied += r.applied;
          await d.ref.update({
            applied: true,
            result: 'paid',
            updatedAt: FieldValue.serverTimestamp(),
          });
        } else if (stripeSession.status === 'expired') {
          await d.ref.update({
            applied: true,
            result: 'expired',
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      return res.status(200).json({ ok: true, stripeAvailable: true, checked, applied });
    } catch (error) {
      console.error('Error en reconcile:', error?.message);
      return res.status(500).json({ error: 'Error al reconciliar pagos' });
    }
  };
}

export default createStripeReconcileHandler();
