/**
 * Motor seguro server-side para notificaciones de correo financiero en Elíseos.
 *
 * Principios de seguridad:
 * - No acepta `subject`, `html` ni destinatarios libres arbitrarios desde el cliente.
 * - Solo admite plantillas tipadas: `expense_request`, `admin_payment_notice`, `payment_receipt`.
 * - Verifica RBAC del actor, existencia de la operación en Firestore (`adminDb`),
 *   relación exacta `payment.transactionId === transactionId` y acceso del actor.
 * - Resuelve y verifica destinatarios exclusivamente en servidor; para `payment_receipt`,
 *   bloquea (403) cualquier correo alternativo que no pueda verificarse contra el proveedor,
 *   cliente asociado o configuración interna (`settings/emails`).
 * - Protege contra duplicados (reintento técnico `auto` vs reenvío manual `manual_resend`),
 *   aplica rate-limit por actor y valida la respuesta real de Resend.
 * - Usa exclusivamente `RESEND_API_KEY` (nunca `NEXT_PUBLIC_RESEND_API_KEY`) y `EMAIL_FROM`.
 */

import { Resend } from 'resend';
import { adminDb } from '../../src/core/firebase/admin.js';
import { hasEffectivePermission, hasAnyEffectivePermission } from '../permissions/resolver.js';

export const ALLOWED_EMAIL_TEMPLATES = Object.freeze([
  'expense_request',
  'admin_payment_notice',
  'payment_receipt',
]);

export const DEFAULT_EMAIL_FROM =
  'Elíseos Box & Fitness <noreply@email.jhernandez.mx>';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const DEFAULT_LIMITS = Object.freeze({
  dedupeWindowMs: 15 * 60 * 1000, // 15 min para reintento técnico `auto`
  manualResendCooldownMs: 60 * 1000, // 60s mínimo entre reenvíos manuales
  manualResendWindowMs: 15 * 60 * 1000,
  maxManualResendsPerWindow: 3,
  actorRateWindowMs: 60 * 1000, // 1 min
  maxEmailsPerActorPerWindow: 10,
});

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function isValidEmail(value) {
  const normalized = normalizeEmail(value);
  return normalized.length > 3 && normalized.length <= 254 && EMAIL_REGEX.test(normalized);
}

function formatCurrencyMXN(value) {
  const n = Number(value);
  const safe = Number.isFinite(n) ? n : 0;
  return safe.toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDateMX(value) {
  if (!value) return 'N/A';
  let d = null;
  if (typeof value?.toDate === 'function') d = value.toDate();
  else if (value instanceof Date) d = value;
  else if (typeof value === 'string' || typeof value === 'number') d = new Date(value);
  else if (typeof value === 'object' && typeof value._seconds === 'number') {
    d = new Date(value._seconds * 1000);
  }
  if (!d || Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City' });
}

function isSafeHttpUrl(url) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function createEmailDeliveryState() {
  return {
    inFlight: new Set(),
    completedAuto: new Map(), // dedupeKey -> { id, sentAt }
    manualResends: new Map(), // manualKey -> number[] (timestamps)
    actorTimestamps: new Map(), // actorUid -> number[] (timestamps)
  };
}

const defaultDeliveryState = createEmailDeliveryState();

function pruneOldTimestamps(list, cutoff) {
  return list.filter((ts) => ts >= cutoff);
}

/**
 * Valida estrictamente el payload entrante de `/api/email/send`.
 * Rechaza cualquier intento de enviar `html`, `subject` o plantillas no autorizadas.
 */
export function validateEmailNotificationPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, status: 400, error: 'Payload inválido.' };
  }

  // Bloqueo explícito contra manipulación de asunto o HTML desde el cliente
  if (
    Object.prototype.hasOwnProperty.call(body, 'html') ||
    Object.prototype.hasOwnProperty.call(body, 'subject') ||
    Object.prototype.hasOwnProperty.call(body, 'text')
  ) {
    return {
      valid: false,
      status: 400,
      error: 'No se permite enviar asunto ni HTML personalizado; utiliza una plantilla autorizada.',
    };
  }

  const template = typeof body.template === 'string' ? body.template.trim() : '';
  if (!ALLOWED_EMAIL_TEMPLATES.includes(template)) {
    return {
      valid: false,
      status: 400,
      error: 'Plantilla de correo inválida o no autorizada.',
    };
  }

  const transactionId =
    typeof body.transactionId === 'string' ? body.transactionId.trim() : '';
  if (!transactionId || transactionId.length > 128) {
    return {
      valid: false,
      status: 400,
      error: 'transactionId es obligatorio.',
    };
  }

  const paymentId =
    typeof body.paymentId === 'string' ? body.paymentId.trim() : '';
  if (
    (template === 'admin_payment_notice' || template === 'payment_receipt') &&
    (!paymentId || paymentId.length > 128)
  ) {
    return {
      valid: false,
      status: 400,
      error: 'paymentId es obligatorio para esta plantilla.',
    };
  }

  const deliveryMode =
    body.deliveryMode === undefined ? 'auto' : String(body.deliveryMode).trim();
  if (deliveryMode !== 'auto' && deliveryMode !== 'manual_resend') {
    return {
      valid: false,
      status: 400,
      error: 'deliveryMode inválido (usa "auto" o "manual_resend").',
    };
  }

  const idempotencyKey =
    typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim().slice(0, 160) : '';

  let recipientEmail = '';
  if (template === 'payment_receipt') {
    if (Array.isArray(body.recipientEmail) || Array.isArray(body.to)) {
      return {
        valid: false,
        status: 400,
        error: 'payment_receipt solo admite un único correo destinatario verificado.',
      };
    }
    const rawRecipient =
      typeof body.recipientEmail === 'string' ? body.recipientEmail : '';
    if (rawRecipient.includes(',') || rawRecipient.includes(';') || !isValidEmail(rawRecipient)) {
      return {
        valid: false,
        status: 400,
        error: 'recipientEmail válido es obligatorio para payment_receipt.',
      };
    }
    recipientEmail = normalizeEmail(rawRecipient);
  }

  return {
    valid: true,
    data: {
      template,
      transactionId,
      paymentId: paymentId || null,
      recipientEmail: recipientEmail || null,
      includeReceiptLinks: Boolean(body.includeReceiptLinks),
      deliveryMode,
      idempotencyKey,
    },
  };
}

/**
 * Renderiza el contenedor HTML corporativo de Elíseos Box & Fitness (sin branding legado).
 */
export function renderEliseosEmailLayout({ title, contentHtml, baseUrl = '' }) {
  const safeTitle = escapeHtml(title);
  const cleanBase =
    typeof baseUrl === 'string' && isSafeHttpUrl(baseUrl)
      ? baseUrl.trim().replace(/\/$/, '')
      : '';

  const logoBlock = cleanBase
    ? `<img src="${escapeHtml(`${cleanBase}/img/logo_light.png`)}" alt="Elíseos Box &amp; Fitness" style="max-height:52px;width:auto;display:block;margin:0 auto 8px;" />`
    : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:'Helvetica Neue',Arial,sans-serif;color:#1e293b;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);max-width:600px;width:100%;">
          <tr>
            <td style="background:#1c4040;padding:28px 32px;text-align:center;">
              ${logoBlock}
              <h1 style="color:#ffffff;font-size:22px;font-weight:800;margin:0;letter-spacing:-0.3px;">
                Elíseos Box &amp; Fitness
              </h1>
              <p style="color:rgba(255,255,255,0.8);font-size:12px;margin:6px 0 0;text-transform:uppercase;letter-spacing:1px;">
                Administración y Finanzas
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h2 style="color:#1c4040;font-size:20px;font-weight:800;margin:0 0 16px;">
                ${safeTitle}
              </h2>
              ${contentHtml}
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;padding:20px 32px;text-align:center;border-top:1px solid #e2e8f0;">
              <p style="font-size:12px;color:#64748b;margin:0;">
                Este es un correo automático generado por Elíseos Box &amp; Fitness. Por favor no respondas a este mensaje.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function renderProviderBlock(provider) {
  if (!provider) return '';
  let html = `<li><strong>Proveedor:</strong> ${escapeHtml(provider.name || 'N/A')}`;
  if (provider.rfc) {
    html += `<br />RFC: ${escapeHtml(provider.rfc)}`;
  }
  html += '</li>';

  if (Array.isArray(provider.bankAccounts) && provider.bankAccounts.length > 0) {
    const account = provider.bankAccounts[0] || {};
    html += `<li><strong>Cuenta bancaria:</strong>
      <ul>
        <li>Banco: ${escapeHtml(account.bank || 'N/A')}</li>
        <li>Cuenta: ${escapeHtml(account.accountNumber || 'N/A')}</li>
        <li>CLABE: ${escapeHtml(account.clabe || 'N/A')}</li>
      </ul>
    </li>`;
  }
  return html;
}

function extractSettingsEmails(settingsData = {}) {
  const adminEmails = (
    Array.isArray(settingsData.adminEmails)
      ? settingsData.adminEmails
      : settingsData.adminEmail
        ? [settingsData.adminEmail]
        : []
  )
    .map(normalizeEmail)
    .filter(isValidEmail);

  const accountantEmails = (
    Array.isArray(settingsData.accountantEmails)
      ? settingsData.accountantEmails
      : settingsData.accountantEmail
        ? [settingsData.accountantEmail]
        : []
  )
    .map(normalizeEmail)
    .filter(isValidEmail);

  return {
    adminEmails: Array.from(new Set(adminEmails)),
    accountantEmails: Array.from(new Set(accountantEmails)),
  };
}

function extractProviderAuthorizedEmails(provider = null) {
  if (!provider || typeof provider !== 'object') return [];
  const emails = [];
  if (isValidEmail(provider.email)) emails.push(normalizeEmail(provider.email));
  if (Array.isArray(provider.contacts)) {
    for (const c of provider.contacts) {
      if (isValidEmail(c?.email)) emails.push(normalizeEmail(c.email));
    }
  }
  return Array.from(new Set(emails));
}

async function getDocData(dbSvc, collectionName, docId) {
  if (!dbSvc || !docId) return null;
  const snap = await dbSvc.collection(collectionName).doc(String(docId)).get();
  if (!snap.exists) return null;
  return { id: snap.id, ...(snap.data() || {}) };
}

async function getPaymentsTotalForTransaction(dbSvc, transactionId, fallbackAmount = 0) {
  if (!dbSvc || !transactionId) return Number(fallbackAmount) || 0;
  const snap = await dbSvc
    .collection('payments')
    .where('transactionId', '==', String(transactionId))
    .get();
  if (!snap || !Array.isArray(snap.docs) || snap.docs.length === 0) {
    return Number(fallbackAmount) || 0;
  }
  return snap.docs.reduce((acc, docSnap) => {
    const val = Number(docSnap.data()?.amount || 0);
    return acc + (Number.isFinite(val) ? val : 0);
  }, 0);
}

function checkActorPermissionsForTemplate(actor, template, transaction) {
  const isMaster = actor?.isMaster === true;
  const perms = actor?.permissions || {};

  if (template === 'expense_request') {
    if (!hasEffectivePermission(perms, 'finanzas.egresos.create', isMaster)) {
      return {
        allowed: false,
        error: 'No tienes permiso para notificar solicitudes de egresos.',
      };
    }

    // Verificar acceso a la operación concreta:
    // Si la transacción fue creada por otro usuario, exigir permiso de edición o configuración.
    const txOwner =
      typeof transaction?.createdBy === 'string'
        ? transaction.createdBy
        : transaction?.createdBy?.uid || null;
    if (
      txOwner &&
      actor?.uid &&
      txOwner !== actor.uid &&
      !hasAnyEffectivePermission(
        perms,
        ['finanzas.movimientos.edit', 'finanzas.configuracion.manage'],
        isMaster
      )
    ) {
      return {
        allowed: false,
        error: 'No tienes autorización sobre esta transacción.',
      };
    }

    return { allowed: true };
  }

  // admin_payment_notice y payment_receipt
  const allowedPaymentPerms = [
    'finanzas.egresos.create',
    'finanzas.movimientos.edit',
    'finanzas.cuentasPorCobrar.manage',
  ];
  if (!hasAnyEffectivePermission(perms, allowedPaymentPerms, isMaster)) {
    return {
      allowed: false,
      error: 'No tienes permiso para enviar notificaciones de pagos.',
    };
  }

  return { allowed: true };
}

function defaultAuditSink(entry) {
  console.info('[emailAudit]', JSON.stringify(entry));
}

/**
 * Procesa de extremo a extremo una notificación financiera server-side.
 * Todas las dependencias (db, resendClient, env, deliveryState, nowFn, auditSink, limits)
 * son inyectables para permitir pruebas unitarias 100% deterministas sin tocar Firebase.
 */
export async function processFinancialEmailNotification({
  actor,
  body,
  db = adminDb,
  resendClient = null,
  env = process.env,
  deliveryState = defaultDeliveryState,
  nowFn = () => Date.now(),
  auditSink = defaultAuditSink,
  limits = DEFAULT_LIMITS,
}) {
  if (!actor || !actor.uid) {
    return { status: 401, payload: { success: false, error: 'No autenticado.' } };
  }

  // 1. Validar configuración Resend exclusivamente con RESEND_API_KEY (nunca NEXT_PUBLIC_*)
  const apiKey =
    typeof env?.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  const effectiveResend = resendClient || (apiKey ? new Resend(apiKey) : null);
  if (!effectiveResend) {
    console.error('[email/send] RESEND_API_KEY no configurada en el servidor.');
    return {
      status: 500,
      payload: { success: false, error: 'Servicio de correo no configurado en el servidor.' },
    };
  }

  if (!db) {
    console.error('[email/send] Firebase Admin Firestore no está inicializado.');
    return {
      status: 500,
      payload: { success: false, error: 'Servicio de base de datos no disponible.' },
    };
  }

  // 2. Validación estricta del payload (bloquea html/subject manipulados y plantillas inválidas)
  const validated = validateEmailNotificationPayload(body);
  if (!validated.valid) {
    return {
      status: validated.status,
      payload: { success: false, error: validated.error },
    };
  }

  const {
    template,
    transactionId,
    paymentId,
    recipientEmail,
    includeReceiptLinks,
    deliveryMode,
    idempotencyKey,
  } = validated.data;

  // 3. Verificar existencia de la transacción y pago en Firestore + relación estricta
  const transaction = await getDocData(db, 'transactions', transactionId);
  if (!transaction) {
    return {
      status: 404,
      payload: { success: false, error: 'Transacción no encontrada.' },
    };
  }

  if (template === 'expense_request' && transaction.type !== 'salida') {
    return {
      status: 400,
      payload: {
        success: false,
        error: 'expense_request solo es válida para transacciones de tipo salida.',
      },
    };
  }

  let payment = null;
  if (template === 'admin_payment_notice' || template === 'payment_receipt') {
    payment = await getDocData(db, 'payments', paymentId);
    if (!payment) {
      return {
        status: 404,
        payload: { success: false, error: 'Pago no encontrado.' },
      };
    }

    if (String(payment.transactionId || '') !== String(transactionId)) {
      return {
        status: 400,
        payload: {
          success: false,
          error: 'El pago no corresponde a la transacción indicada.',
        },
      };
    }
  }

  // 4. Autorización RBAC + acceso del actor a la operación concreta
  const authz = checkActorPermissionsForTemplate(actor, template, transaction);
  if (!authz.allowed) {
    return {
      status: 403,
      payload: { success: false, error: authz.error },
    };
  }

  // 5. Resolver entidades relacionadas y destinatarios autorizados en servidor
  const [settingsData, provider, concept, subconcept, general] = await Promise.all([
    getDocData(db, 'settings', 'emails'),
    transaction.providerId ? getDocData(db, 'providers', transaction.providerId) : null,
    transaction.conceptId ? getDocData(db, 'concepts', transaction.conceptId) : null,
    transaction.subconceptId ? getDocData(db, 'subconcepts', transaction.subconceptId) : null,
    transaction.generalId ? getDocData(db, 'generals', transaction.generalId) : null,
  ]);

  const { adminEmails, accountantEmails } = extractSettingsEmails(settingsData || {});
  let recipients = [];

  if (template === 'expense_request') {
    recipients = accountantEmails;
  } else if (template === 'admin_payment_notice') {
    recipients = adminEmails;
  } else if (template === 'payment_receipt') {
    const providerEmails = extractProviderAuthorizedEmails(provider);
    let clientEmails = [];
    if (transaction.clienteId) {
      const cliente =
        (await getDocData(db, 'clientes', transaction.clienteId)) ||
        (await getDocData(db, 'atletas', transaction.clienteId));
      if (isValidEmail(cliente?.email)) {
        clientEmails = [normalizeEmail(cliente.email)];
      }
    }

    const authorizedSet = new Set([
      ...providerEmails,
      ...clientEmails,
      ...adminEmails,
      ...accountantEmails,
    ]);

    if (!authorizedSet.has(recipientEmail)) {
      auditSink({
        timestamp: new Date(nowFn()).toISOString(),
        actorUid: actor.uid,
        template,
        transactionId,
        paymentId,
        deliveryMode,
        status: 'blocked_unauthorized_recipient',
      });
      return {
        status: 403,
        payload: {
          success: false,
          error:
            'Destinatario no autorizado para esta operación financiera. Registra el correo en el proveedor o configuración autorizada.',
        },
      };
    }

    recipients = [recipientEmail];
  }

  if (recipients.length === 0) {
    return {
      status: 200,
      payload: {
        success: true,
        skipped: true,
        reason: 'no_recipients_configured',
      },
    };
  }

  // 6. Rate-limit por actor + Deduplicación (reintento técnico vs reenvío manual)
  const now = nowFn();
  const dedupeKey =
    idempotencyKey ||
    `${template}:${transactionId}:${paymentId || 'tx'}:${recipients.join(',')}`;
  const manualKey = `${actor.uid}:${template}:${transactionId}:${paymentId || 'tx'}:${recipients.join(',')}`;

  // Rate limit global por actor
  const actorHistory = pruneOldTimestamps(
    deliveryState.actorTimestamps.get(actor.uid) || [],
    now - limits.actorRateWindowMs
  );
  deliveryState.actorTimestamps.set(actor.uid, actorHistory);
  if (actorHistory.length >= limits.maxEmailsPerActorPerWindow) {
    return {
      status: 429,
      payload: {
        success: false,
        error: 'Has excedido el límite de envíos de correo por minuto. Intenta más tarde.',
      },
    };
  }

  if (deliveryState.inFlight.has(dedupeKey)) {
    return {
      status: 409,
      payload: {
        success: false,
        error: 'Ya existe un envío en curso para esta notificación.',
      },
    };
  }

  if (deliveryMode === 'auto') {
    const existing = deliveryState.completedAuto.get(dedupeKey);
    if (existing && now - existing.sentAt < limits.dedupeWindowMs) {
      auditSink({
        timestamp: new Date(now).toISOString(),
        actorUid: actor.uid,
        template,
        transactionId,
        paymentId,
        recipientsCount: recipients.length,
        deliveryMode,
        deduplicated: true,
        status: 'deduplicated',
        emailId: existing.id,
      });
      return {
        status: 200,
        payload: {
          success: true,
          deduplicated: true,
          deliveryMode: 'auto',
          id: existing.id,
        },
      };
    }
  } else {
    // manual_resend: respetar cooldown y límite de reenvíos manuales
    const manualHistory = pruneOldTimestamps(
      deliveryState.manualResends.get(manualKey) || [],
      now - limits.manualResendWindowMs
    );
    deliveryState.manualResends.set(manualKey, manualHistory);

    const lastManual = manualHistory[manualHistory.length - 1];
    if (lastManual && now - lastManual < limits.manualResendCooldownMs) {
      return {
        status: 429,
        payload: {
          success: false,
          error: 'Espera al menos 60 segundos antes de reenviar manualmente este correo.',
        },
      };
    }

    if (manualHistory.length >= limits.maxManualResendsPerWindow) {
      return {
        status: 429,
        payload: {
          success: false,
          error: 'Has alcanzado el límite máximo de reenvíos manuales para esta operación.',
        },
      };
    }
  }

  // 7. Construir asunto y HTML exclusivamente en servidor con datos verificados de Firestore
  const baseUrl =
    typeof env?.NEXT_PUBLIC_BASE_URL === 'string' && env.NEXT_PUBLIC_BASE_URL.trim()
      ? env.NEXT_PUBLIC_BASE_URL.trim().replace(/\/$/, '')
      : '';
  const detailUrl = baseUrl
    ? `${baseUrl}/finanzas/transacciones/detalle/${encodeURIComponent(transactionId)}`
    : '';

  const conceptName = concept?.name || 'N/A';
  const subconceptName = subconcept?.name || '';
  const generalName = general?.name || '';
  const providerHtml = renderProviderBlock(provider);
  const shortTxId = String(transactionId).slice(-8);

  let subject = '';
  let title = '';
  let contentHtml = '';

  if (template === 'expense_request') {
    title = 'Solicitud de Pago';
    subject = `Solicitud de pago — ${conceptName} — #${shortTxId} — Elíseos`;
    contentHtml = `
      <p style="margin:0 0 16px;">Se ha registrado un nuevo gasto que requiere ser cubierto:</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <ul style="list-style:none;padding:0;margin:0;line-height:1.8;">
          <li><strong>Monto:</strong> $${formatCurrencyMXN(transaction.amount)} MXN</li>
          <li><strong>Fecha:</strong> ${escapeHtml(formatDateMX(transaction.date))}</li>
          ${generalName ? `<li><strong>General:</strong> ${escapeHtml(generalName)}</li>` : ''}
          <li><strong>Concepto:</strong> ${escapeHtml(conceptName)}</li>
          ${subconceptName ? `<li><strong>Subconcepto:</strong> ${escapeHtml(subconceptName)}</li>` : ''}
          ${transaction.description ? `<li><strong>Descripción:</strong> ${escapeHtml(transaction.description)}</li>` : ''}
          ${providerHtml}
          ${transaction.division ? `<li><strong>División:</strong> ${escapeHtml(transaction.division)}</li>` : ''}
          <li><strong>ID de Transacción:</strong> ${escapeHtml(transactionId)}</li>
        </ul>
      </div>
      ${detailUrl ? `<p style="margin:0;"><a href="${escapeHtml(detailUrl)}" style="display:inline-block;background:#1c4040;color:#ffffff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:700;">Ver detalle en Elíseos</a></p>` : ''}
    `;
  } else {
    const totalAmount = Number(transaction.amount || 0);
    const totalPaid = await getPaymentsTotalForTransaction(db, transactionId, payment?.amount || 0);
    const remainingBalance = Math.max(0, totalAmount - totalPaid);
    const notesBlock = payment?.notes
      ? `<p style="margin:12px 0;"><strong>Notas:</strong> ${escapeHtml(payment.notes)}</p>`
      : '';

    let attachmentsBlock = '';
    if (
      template === 'payment_receipt' &&
      includeReceiptLinks &&
      Array.isArray(payment?.attachments) &&
      payment.attachments.length > 0
    ) {
      const validLinks = payment.attachments.filter((a) => isSafeHttpUrl(a?.fileUrl));
      if (validLinks.length > 0) {
        attachmentsBlock = `
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px 20px;margin-top:16px;">
            <p style="margin:0 0 8px;font-weight:700;">Comprobantes adjuntos:</p>
            <ul style="margin:0;padding-left:18px;">
              ${validLinks
                .map(
                  (a) =>
                    `<li><a href="${escapeHtml(a.fileUrl)}" style="color:#0ea5e9;">${escapeHtml(a.fileName || 'Comprobante')}</a></li>`
                )
                .join('')}
            </ul>
          </div>`;
      }
    }

    if (template === 'admin_payment_notice') {
      title = 'Nuevo Pago Registrado';
      subject = `Pago registrado de $${formatCurrencyMXN(payment.amount)} MXN — ${conceptName} — Elíseos`;
    } else {
      title = 'Comprobante de Pago';
      subject = `Comprobante de pago — ${conceptName} — #${shortTxId} — Elíseos`;
    }

    contentHtml = `
      <p style="margin:0 0 16px;">${
        template === 'admin_payment_notice'
          ? 'Se ha registrado un nuevo pago en el sistema financiero de Elíseos:'
          : 'Compartimos el comprobante del pago registrado en Elíseos Box &amp; Fitness:'
      }</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px 20px;margin-bottom:16px;">
        <ul style="list-style:none;padding:0;margin:0;line-height:1.8;">
          <li><strong>Monto del pago:</strong> $${formatCurrencyMXN(payment.amount)} MXN</li>
          <li><strong>Fecha del pago:</strong> ${escapeHtml(formatDateMX(payment.date))}</li>
          <li><strong>Concepto:</strong> ${escapeHtml(conceptName)}</li>
          ${providerHtml}
          <li><strong>Monto total:</strong> $${formatCurrencyMXN(totalAmount)} MXN</li>
          <li><strong>Total pagado:</strong> $${formatCurrencyMXN(totalPaid)} MXN</li>
          <li><strong>Saldo restante:</strong> $${formatCurrencyMXN(remainingBalance)} MXN</li>
          <li><strong>ID de Transacción:</strong> ${escapeHtml(transactionId)}</li>
          <li><strong>ID de Pago:</strong> ${escapeHtml(paymentId)}</li>
        </ul>
      </div>
      ${notesBlock}
      ${attachmentsBlock}
      ${detailUrl && template === 'admin_payment_notice' ? `<p style="margin:16px 0 0;"><a href="${escapeHtml(detailUrl)}" style="display:inline-block;background:#1c4040;color:#ffffff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:700;">Ver detalle en Elíseos</a></p>` : ''}
    `;
  }

  const html = renderEliseosEmailLayout({ title, contentHtml, baseUrl });
  const from =
    (typeof env?.EMAIL_FROM === 'string' && env.EMAIL_FROM.trim()) ||
    DEFAULT_EMAIL_FROM;

  // 8. Envío controlado a Resend validando estrictamente la respuesta
  deliveryState.inFlight.add(dedupeKey);
  try {
    const sentIds = [];
    for (const to of recipients) {
      const response = await effectiveResend.emails.send({
        from,
        to,
        subject,
        html,
      });

      if (response?.error) {
        throw new Error(response.error.message || 'Error reportado por Resend');
      }

      const emailId = response?.data?.id || response?.id || null;
      if (!emailId) {
        throw new Error('Respuesta inválida del proveedor de correo (sin ID)');
      }

      sentIds.push(emailId);
    }

    const primaryId = sentIds[0] || null;
    const completedAt = nowFn();

    // Registrar métricas solo tras éxito real (si falla, permite reintento técnico)
    const updatedActorHistory = pruneOldTimestamps(
      deliveryState.actorTimestamps.get(actor.uid) || [],
      completedAt - limits.actorRateWindowMs
    );
    updatedActorHistory.push(completedAt);
    deliveryState.actorTimestamps.set(actor.uid, updatedActorHistory);

    if (deliveryMode === 'auto') {
      deliveryState.completedAuto.set(dedupeKey, { id: primaryId, sentAt: completedAt });
    } else {
      const updatedManual = pruneOldTimestamps(
        deliveryState.manualResends.get(manualKey) || [],
        completedAt - limits.manualResendWindowMs
      );
      updatedManual.push(completedAt);
      deliveryState.manualResends.set(manualKey, updatedManual);
    }

    auditSink({
      timestamp: new Date(completedAt).toISOString(),
      actorUid: actor.uid,
      actorEmail: actor.email || null,
      template,
      transactionId,
      paymentId,
      recipientsCount: recipients.length,
      deliveryMode,
      deduplicated: false,
      status: 'sent',
      emailId: primaryId,
    });

    return {
      status: 200,
      payload: {
        success: true,
        id: primaryId,
        sentCount: sentIds.length,
        deliveryMode,
        deduplicated: false,
      },
    };
  } catch (err) {
    auditSink({
      timestamp: new Date(nowFn()).toISOString(),
      actorUid: actor.uid,
      template,
      transactionId,
      paymentId,
      recipientsCount: recipients.length,
      deliveryMode,
      deduplicated: false,
      status: 'provider_error',
    });
    console.error('[email/send] Fallo al enviar correo vía Resend:', err?.message || err);
    return {
      status: 502,
      payload: {
        success: false,
        error: 'No fue posible entregar el correo mediante el proveedor.',
      },
    };
  } finally {
    deliveryState.inFlight.delete(dedupeKey);
  }
}
