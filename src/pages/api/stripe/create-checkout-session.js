import Stripe from 'stripe';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import { isSafeDocId } from '../../../../lib/server/inputValidation.js';
import { ALLOWED_STRIPE_ITEM_TYPES } from '../../../../lib/server/stripeAdminService.js';
import { roundMoney } from '../../../../lib/finance/cargoPaymentUtils.js';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://eliseos.mx';
const ALLOWED_MODES = new Set(['all', 'item']);

async function getSingleItemAdmin(dbSvc, userCollection, userId, itemId, itemType) {
  const userRef = dbSvc.collection(userCollection).doc(userId);

  if (itemType === 'clase') {
    const d = await userRef.collection('clasesAsignadas').doc(itemId).get();
    if (!d.exists) return null;
    const data = d.data() || {};
    if (data.isPaid === true) return { nombre: data.nombre || 'Sesión / Clase', amount: 0 };
    let price = roundMoney(data.precio || data.price || 0);
    if (data.idClase && price <= 0 && isSafeDocId(String(data.idClase))) {
      const cDoc = await dbSvc.collection('clases').doc(String(data.idClase)).get();
      if (cDoc.exists) price = roundMoney(cDoc.data()?.precio || 0);
    }
    const pending = Math.max(0, roundMoney(price - roundMoney(data.totalValidado || 0)));
    return { nombre: data.nombre || 'Sesión / Clase', amount: pending };
  }

  if (itemType === 'venta_pos') {
    const d = await userRef.collection('cargos').doc(itemId).get();
    if (!d.exists) return null;
    const data = d.data() || {};
    if (data.isPaid === true || data.estatus === 'pagado' || data.estatus === 'cancelado') {
      return { nombre: data.descripcion || 'Compra en tienda', amount: 0 };
    }
    const pending = Math.max(0, roundMoney(roundMoney(data.monto || 0) - roundMoney(data.totalValidado || 0)));
    return { nombre: data.descripcion || 'Compra en tienda', amount: pending };
  }

  if (itemType === 'plan') {
    const d = await userRef.collection('paquetesAsignados').doc(itemId).get();
    if (!d.exists) return null;
    const data = d.data() || {};
    const saldo = Math.max(
      0,
      roundMoney(roundMoney(data.precioFinal ?? data.precio ?? 0) - roundMoney(data.montoPagado || 0))
    );
    return { nombre: data.nombre || 'Plan', amount: saldo };
  }

  return null;
}

export function createStripeCheckoutSessionHandler(deps = {}) {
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

    const session = await requireSession(req, res, dbSvc);
    if (!session) return;

    const stripe = getStripeClient();
    if (!stripe) {
      return res.status(503).json({
        error:
          'El pago en línea con tarjeta no está disponible en este momento. Puedes reportar tu comprobante de pago.',
        stripeAvailable: false,
      });
    }

    try {
      const userCollection = session.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const userType = userCollection === 'atletas' ? 'atleta' : 'cliente';
      const userRef = dbSvc.collection(userCollection).doc(session.userId);
      const userSnap = await userRef.get();

      if (!userSnap.exists) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }
      const userData = userSnap.data() || {};

      const body = req.body || {};
      const mode = body.mode ? String(body.mode).trim() : 'all';
      if (!ALLOWED_MODES.has(mode)) {
        return res.status(400).json({ error: 'Modo de pago no válido. Usa: all | item' });
      }

      const lineItems = [];
      const itemsMeta = [];

      if (mode === 'item') {
        const { itemId, itemType } = body;
        if (!isSafeDocId(itemId) || !ALLOWED_STRIPE_ITEM_TYPES.has(String(itemType || ''))) {
          return res.status(400).json({ error: 'itemId y itemType válidos son requeridos para mode=item' });
        }
        const cleanItemId = itemId.trim();
        const cleanItemType = String(itemType).trim();

        const item = await getSingleItemAdmin(
          dbSvc,
          userCollection,
          session.userId,
          cleanItemId,
          cleanItemType
        );
        if (!item) return res.status(404).json({ error: 'Cargo no encontrado' });
        if (item.amount <= 0) {
          return res.status(400).json({ error: 'El monto de este cargo ya está saldado' });
        }

        lineItems.push({
          price_data: {
            currency: 'mxn',
            product_data: { name: item.nombre },
            unit_amount: Math.round(item.amount * 100),
          },
          quantity: 1,
        });
        itemsMeta.push({ id: cleanItemId, tipo: cleanItemType });
      } else {
        const [activitiesSnap, cargosSnap, paquetesSnap] = await Promise.all([
          userRef
            .collection('clasesAsignadas')
            .orderBy('fechaAsignacion', 'desc')
            .get()
            .catch(() => userRef.collection('clasesAsignadas').get()),
          userRef
            .collection('cargos')
            .orderBy('createdAt', 'desc')
            .get()
            .catch(() => userRef.collection('cargos').get()),
          userRef.collection('paquetesAsignados').get(),
        ]);

        for (const d of activitiesSnap.docs || []) {
          const data = d.data() || {};
          if (data.isPaid || data.paymentPendingValidation) continue;
          let price = roundMoney(data.precio || data.price || 0);
          if (data.idClase && price <= 0 && isSafeDocId(String(data.idClase))) {
            const cDoc = await dbSvc.collection('clases').doc(String(data.idClase)).get();
            if (cDoc.exists) price = roundMoney(cDoc.data()?.precio || price);
          }
          const pending = Math.max(0, roundMoney(price - roundMoney(data.totalValidado || 0)));
          if (pending <= 0) continue;
          lineItems.push({
            price_data: {
              currency: 'mxn',
              product_data: { name: data.nombre || 'Sesión / Clase' },
              unit_amount: Math.round(pending * 100),
            },
            quantity: 1,
          });
          itemsMeta.push({ id: d.id, tipo: 'clase' });
        }

        for (const d of cargosSnap.docs || []) {
          const data = d.data() || {};
          if (data.isPaid || data.paymentPendingValidation || data.estatus === 'cancelado' || data.estatus === 'pagado') {
            continue;
          }
          const pending = Math.max(0, roundMoney(roundMoney(data.monto || 0) - roundMoney(data.totalValidado || 0)));
          if (pending <= 0) continue;
          lineItems.push({
            price_data: {
              currency: 'mxn',
              product_data: { name: data.descripcion || 'Compra en tienda' },
              unit_amount: Math.round(pending * 100),
            },
            quantity: 1,
          });
          itemsMeta.push({ id: d.id, tipo: 'venta_pos' });
        }

        for (const d of paquetesSnap.docs || []) {
          const data = d.data() || {};
          if (data.status !== 'active' && data.status !== 'expired') continue;
          const saldo = Math.max(
            0,
            roundMoney(roundMoney(data.precioFinal ?? data.precio ?? 0) - roundMoney(data.montoPagado || 0))
          );
          if (saldo <= 0) continue;
          lineItems.push({
            price_data: {
              currency: 'mxn',
              product_data: { name: data.nombre || 'Plan' },
              unit_amount: Math.round(saldo * 100),
            },
            quantity: 1,
          });
          itemsMeta.push({ id: d.id, tipo: 'plan' });
        }
      }

      if (lineItems.length === 0) {
        return res.status(400).json({ error: 'No hay cargos pendientes por pagar' });
      }

      const total = lineItems.reduce((sum, li) => sum + li.price_data.unit_amount, 0);
      const clienteName =
        [userData.nombre, userData.apellidoPaterno].filter(Boolean).join(' ') || 'Cliente';
      const emailValido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(userData.email || ''));

      const checkoutSession = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        line_items: lineItems,
        mode: 'payment',
        customer_email: emailValido ? userData.email : undefined,
        success_url: `${BASE_URL}/portal/pago-exitoso?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${BASE_URL}/portal/estado-de-cuenta`,
        locale: 'es',
        metadata: {
          userId: session.userId,
          userType,
          userCollection,
          itemIds: itemsMeta.map((i) => i.id).join(','),
          itemTypes: itemsMeta.map((i) => i.tipo).join(','),
          clienteName,
        },
        payment_intent_data: {
          metadata: {
            userId: session.userId,
            userType,
            platform: 'eliseos-portal',
          },
        },
      });

      try {
        await userRef.collection('stripeCheckouts').doc(checkoutSession.id).set({
          itemIds: itemsMeta.map((i) => i.id).join(','),
          itemTypes: itemsMeta.map((i) => i.tipo).join(','),
          amountTotal: total,
          applied: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (err) {
        console.warn('No se pudo registrar el checkout para reconciliación:', err?.message);
      }

      return res.status(200).json({ url: checkoutSession.url, sessionId: checkoutSession.id });
    } catch (error) {
      console.error('Error creando checkout session:', error?.message);
      return res.status(500).json({ error: 'Error al iniciar el pago' });
    }
  };
}

export default createStripeCheckoutSessionHandler();
