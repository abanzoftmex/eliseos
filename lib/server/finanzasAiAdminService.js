/**
 * Servicio server-only (Firebase Admin SDK) para endpoints de IA financiera (/api/ai/*).
 * Reemplaza los servicios Client SDK de Finanzas en el servidor, redacta PII antes de
 * enviar datos a Gemini y aplica rate limiting por actor.
 * Nunca debe importarse desde componentes del navegador.
 */

import { clampPositiveInt } from './memberLookupAdmin.js';

const AI_RATE_LIMIT_BUCKETS = new Map();

/**
 * Redacta correos electrónicos, teléfonos de 10+ dígitos, CLABEs (18 dígitos) y RFCs
 * en textos libres antes de enviarlos a modelos externos de IA.
 */
export function redactPiiText(text, maxLen = 200) {
  if (typeof text !== 'string') return '';
  let out = text.trim();
  if (!out) return '';

  // Emails
  out = out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTADO]');
  // CLABE (18 dígitos)
  out = out.replace(/\b\d{18}\b/g, '[CLABE_REDACTADA]');
  // RFC mexicano (persona física/moral)
  out = out.replace(/\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b/gi, '[RFC_REDACTADO]');
  // Teléfonos (10-15 dígitos con separadores opcionales)
  out = out.replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}/g, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 10 ? '[TEL_REDACTADO]' : match;
  });

  if (out.length > maxLen) {
    out = `${out.slice(0, maxLen)}…`;
  }
  return out;
}

function toSafeDate(value) {
  if (!value) return new Date(0);
  if (typeof value?.toDate === 'function') return value.toDate();
  if (value instanceof Date) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

/**
 * Carga un snapshot financiero acotado y libre de PII usando exclusivamente Admin SDK.
 */
export async function loadFinanzasAiSnapshotAdmin(
  { limit = 100, includeGeneralsAndSubconcepts = false } = {},
  dbSvc
) {
  const safeLimit = clampPositiveInt(limit, 100, 1, 1000);

  const loadTransactions = async () => {
    try {
      const snap = await dbSvc
        .collection('transactions')
        .orderBy('createdAt', 'desc')
        .limit(safeLimit)
        .get();
      return snap.docs;
    } catch {
      const snap = await dbSvc.collection('transactions').get();
      return snap.docs
        .sort((a, b) => toSafeDate(b.data()?.createdAt || b.data()?.date) - toSafeDate(a.data()?.createdAt || a.data()?.date))
        .slice(0, safeLimit);
    }
  };

  const promises = [
    loadTransactions(),
    dbSvc.collection('concepts').get(),
    dbSvc.collection('providers').get(),
  ];
  if (includeGeneralsAndSubconcepts) {
    promises.push(dbSvc.collection('generals').get());
    promises.push(dbSvc.collection('subconcepts').get());
  }

  const results = await Promise.all(promises);
  const [txDocs, conceptsSnap, providersSnap, generalsSnap, subconceptsSnap] = results;

  // Proyección estricta: sin clienteId, clienteEmail, createdBy, attachments, payments ni datos bancarios
  const transactions = txDocs.map((d) => {
    const raw = d.data() || {};
    return {
      id: d.id,
      type: raw.type === 'entrada' ? 'entrada' : 'salida',
      amount: Number.isFinite(Number(raw.amount)) ? Number(raw.amount) : 0,
      date: toSafeDate(raw.date || raw.createdAt),
      status: typeof raw.status === 'string' ? raw.status : 'pendiente',
      conceptId: raw.conceptId || null,
      subconceptId: raw.subconceptId || null,
      generalId: raw.generalId || null,
      providerId: raw.providerId || null,
      division: raw.division || null,
      description: redactPiiText(raw.description || '', 160),
    };
  });

  const concepts = conceptsSnap.docs.map((d) => {
    const data = d.data() || {};
    return {
      id: d.id,
      name: redactPiiText(data.name || 'Sin nombre', 120),
      type: data.type || null,
      generalId: data.generalId || null,
    };
  });

  // Proveedores: solo id y nombre (nunca email, rfc, contacts ni bankAccounts)
  const providers = providersSnap.docs.map((d) => {
    const data = d.data() || {};
    return {
      id: d.id,
      name: redactPiiText(data.name || 'Sin nombre', 120),
    };
  });

  const generals = generalsSnap
    ? generalsSnap.docs.map((d) => {
        const data = d.data() || {};
        return {
          id: d.id,
          name: redactPiiText(data.name || 'Sin nombre', 120),
          type: data.type || null,
        };
      })
    : [];

  const subconcepts = subconceptsSnap
    ? subconceptsSnap.docs.map((d) => {
        const data = d.data() || {};
        return {
          id: d.id,
          name: redactPiiText(data.name || 'Sin nombre', 120),
          conceptId: data.conceptId || null,
        };
      })
    : [];

  return {
    transactions,
    concepts,
    providers,
    generals,
    subconcepts,
  };
}

/**
 * Rate limiter por actor (ventana deslizante en memoria) para prevenir abuso de llamadas a Gemini.
 */
export function checkAiRateLimit(
  actorUid,
  { maxRequests = 15, windowMs = 60_000, now = Date.now() } = {}
) {
  const key = String(actorUid || 'anonymous');
  const existing = AI_RATE_LIMIT_BUCKETS.get(key) || [];
  const cutoff = now - windowMs;
  const recent = existing.filter((ts) => ts > cutoff);

  if (recent.length >= maxRequests) {
    const oldest = recent[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    AI_RATE_LIMIT_BUCKETS.set(key, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(now);
  AI_RATE_LIMIT_BUCKETS.set(key, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

export function clearAiRateLimit(actorUid = null) {
  if (actorUid) {
    AI_RATE_LIMIT_BUCKETS.delete(String(actorUid));
  } else {
    AI_RATE_LIMIT_BUCKETS.clear();
  }
}
