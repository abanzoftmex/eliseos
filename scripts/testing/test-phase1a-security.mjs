/**
 * Suite de pruebas automatizadas — FASE 1A: Contención de Seguridad (Elíseos)
 * 100% en memoria con mocks (0 escrituras en Firebase / 0 envíos reales de Resend).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  MIN_CRON_SECRET_LENGTH,
  verifyCronSecret,
  requireCronAuth,
} from '../../lib/server/cronAuth.js';
import {
  sendPlanExpirationEmail,
  buildClientFullName,
} from '../../lib/email.js';
import {
  processFinancialEmailNotification,
  createEmailDeliveryState,
} from '../../lib/server/emailNotifications.js';
import {
  resolveValidityDays,
  isPaqueteExpirado,
  calcularFechaExpiracion,
} from '../../src/utils/packageUtils.js';

const require = createRequire(import.meta.url);
const cronScript = require('../verificar-expiracion-paquetes.js');

const VALID_CRON_SECRET = 'eliseos_cron_secret_2026_super_secure_token_64chars_xyz12345';
const VALID_RESEND_KEY = 're_test_mock_key_000000000000000000';

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err?.stack || err}`);
  }
}

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

function createMockDb(seed = {}) {
  const collections = new Map();
  for (const [colName, docsObj] of Object.entries(seed)) {
    const map = new Map();
    for (const [docId, data] of Object.entries(docsObj || {})) {
      map.set(String(docId), { ...data });
    }
    collections.set(colName, map);
  }

  return {
    collection(colName) {
      const colMap = collections.get(colName) || new Map();
      return {
        doc(docId) {
          return {
            async get() {
              const id = String(docId);
              if (!colMap.has(id)) {
                return { exists: false, id, data: () => undefined };
              }
              return { exists: true, id, data: () => ({ ...colMap.get(id) }) };
            },
          };
        },
        where(field, op, value) {
          return {
            async get() {
              const docs = [];
              for (const [id, data] of colMap.entries()) {
                if (op === '==' && data[field] === value) {
                  docs.push({ id, data: () => ({ ...data }) });
                }
              }
              return { empty: docs.length === 0, size: docs.length, docs };
            },
          };
        },
      };
    },
  };
}

function createMockResend({ failWithError = null, omitId = false, throwErr = null } = {}) {
  const sent = [];
  return {
    sent,
    emails: {
      async send(params) {
        sent.push(params);
        if (throwErr) throw throwErr;
        if (failWithError) return { data: null, error: { message: failWithError } };
        if (omitId) return { data: {}, error: null };
        return { data: { id: `email_mock_${sent.length}` }, error: null };
      },
    },
  };
}

function buildSeedDb() {
  return createMockDb({
    transactions: {
      tx_salida_1: {
        type: 'salida',
        amount: 2500,
        date: '2026-12-28T12:00:00.000Z',
        conceptId: 'concept_1',
        subconceptId: 'sub_1',
        generalId: 'gen_1',
        providerId: 'prov_1',
        description: 'Mantenimiento <script>alert(1)</script>',
        division: 'Operación',
        createdBy: 'uid_finanzas',
      },
      tx_salida_other: {
        type: 'salida',
        amount: 900,
        date: '2026-12-28T12:00:00.000Z',
        conceptId: 'concept_1',
        providerId: 'prov_1',
        createdBy: 'uid_otro_usuario',
      },
      tx_entrada_1: {
        type: 'entrada',
        amount: 1500,
        date: '2026-12-28T12:00:00.000Z',
        conceptId: 'concept_1',
        createdBy: 'uid_finanzas',
      },
    },
    payments: {
      pay_1: {
        transactionId: 'tx_salida_1',
        amount: 1000,
        date: '2026-12-29T12:00:00.000Z',
        notes: 'Anticipo 40%',
        attachments: [
          { fileName: 'recibo.pdf', fileUrl: 'https://storage.example.com/recibo.pdf' },
          { fileName: 'malicioso.pdf', fileUrl: 'javascript:alert(1)' },
        ],
      },
      pay_unrelated: {
        transactionId: 'tx_salida_other',
        amount: 900,
        date: '2026-12-29T12:00:00.000Z',
      },
    },
    providers: {
      prov_1: {
        name: 'Proveedor Eléctrico MX',
        rfc: 'PEM260101AAA',
        email: 'facturacion@proveedormx.com',
        contacts: [
          { name: 'Laura Cobranza', email: 'cobranza@proveedormx.com' },
        ],
        bankAccounts: [
          { bank: 'BBVA', accountNumber: '1234567890', clabe: '012180001234567890' },
        ],
      },
    },
    concepts: {
      concept_1: { name: 'Mantenimiento Instalaciones', generalId: 'gen_1' },
    },
    subconcepts: {
      sub_1: { name: 'Electricidad' },
    },
    generals: {
      gen_1: { name: 'Operación Gimnasio' },
    },
    settings: {
      emails: {
        adminEmails: ['admin-finanzas@eliseos.mx'],
        accountantEmails: ['contador@eliseos.mx'],
      },
    },
  });
}

console.log('\n=== Pruebas de Contención de Seguridad — FASE 1A (Elíseos) ===\n');

// 1. CRON_SECRET validation (missing, short, wrong length, wrong value, valid, never logged)
await runTest('CRON_SECRET ausente o inferior a 32 chars falla cerrado con 500 sin exponer secreto', async () => {
  const logs = [];
  const origErr = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  try {
    const rMissing = verifyCronSecret(
      { method: 'POST', headers: { authorization: `Bearer ${VALID_CRON_SECRET}` } },
      { env: {} }
    );
    assert.equal(rMissing.ok, false);
    assert.equal(rMissing.status, 500);

    const shortSecret = 'short_secret_31_chars_123456789';
    assert.equal(shortSecret.length, MIN_CRON_SECRET_LENGTH - 1);
    const rShort = verifyCronSecret(
      { method: 'POST', headers: { authorization: `Bearer ${shortSecret}` } },
      { env: { CRON_SECRET: shortSecret } }
    );
    assert.equal(rShort.ok, false);
    assert.equal(rShort.status, 500);

    assert.ok(!logs.join('\n').includes(shortSecret), 'El secreto corto no debe aparecer en logs');
    assert.ok(!logs.join('\n').includes(VALID_CRON_SECRET), 'El secreto no debe aparecer en logs');
  } finally {
    console.error = origErr;
  }
});

await runTest('CRON_SECRET ausente en header, prefijo inválido, longitud distinta y valor incorrecto retornan 401; correcto retorna 200', async () => {
  const env = { CRON_SECRET: VALID_CRON_SECRET };

  assert.equal(verifyCronSecret({ method: 'POST', headers: {} }, { env }).status, 401);
  assert.equal(
    verifyCronSecret({ method: 'POST', headers: { authorization: 'Basic abc' } }, { env }).status,
    401
  );
  assert.equal(
    verifyCronSecret({ method: 'POST', headers: { authorization: 'Bearer ' } }, { env }).status,
    401
  );
  assert.equal(
    verifyCronSecret({ method: 'POST', headers: { authorization: 'Bearer token_corto' } }, { env }).status,
    401
  );

  // Misma longitud pero 1 carácter distinto (timingSafeEqual)
  const sameLenWrong = VALID_CRON_SECRET.slice(0, -1) + 'X';
  assert.equal(sameLenWrong.length, VALID_CRON_SECRET.length);
  assert.equal(
    verifyCronSecret({ method: 'POST', headers: { authorization: `Bearer ${sameLenWrong}` } }, { env }).status,
    401
  );

  const resOk = createMockRes();
  const allowed = requireCronAuth(
    { method: 'POST', headers: { authorization: `Bearer ${VALID_CRON_SECRET}` } },
    resOk,
    { env }
  );
  assert.equal(allowed, true);
});

// 2. Métodos HTTP incorrectos -> 405
await runTest('requireCronAuth rechaza GET, PUT y DELETE con 405 y cabecera Allow: POST', async () => {
  const env = { CRON_SECRET: VALID_CRON_SECRET };
  for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
    const res = createMockRes();
    const ok = requireCronAuth(
      { method, headers: { authorization: `Bearer ${VALID_CRON_SECRET}` } },
      res,
      { env }
    );
    assert.equal(ok, false);
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.Allow, 'POST');
  }
});

// 3. Script cron verificar-expiracion-paquetes.js
await runTest('scripts/verificar-expiracion-paquetes.js exige CRON_SECRET >= 32, envía Bearer y mantiene BASE_URL configurable', async () => {
  assert.throws(() => cronScript.buildCronRequestConfig({}), /CRON_SECRET es obligatorio/);
  assert.throws(
    () => cronScript.buildCronRequestConfig({ CRON_SECRET: 'demasiado_corto' }),
    /al menos 32 caracteres/
  );

  const cfg = cronScript.buildCronRequestConfig({
    CRON_SECRET: VALID_CRON_SECRET,
    BASE_URL: 'https://eliseos.example.com',
  });
  assert.equal(cfg.url.toString(), 'https://eliseos.example.com/api/paquetes/verificar-expiracion');
  assert.equal(cfg.options.method, 'POST');
  assert.equal(cfg.options.headers.Authorization, `Bearer ${VALID_CRON_SECRET}`);
});

// 4. Vigencias de paquetes (30, 90, 120, 365 y null/undefined) + apellidos y branding en lib/email.js
await runTest('Expiración de paquetes respeta 30, 90, 120 y 365 días y nunca inventa expiración para null/undefined', async () => {
  const now = new Date('2026-12-29T18:00:00.000Z'); // 2026-12-29 MX

  // 30 días: asignado hace 29d -> activo; hace 30d -> expirado
  assert.equal(isPaqueteExpirado('2026-11-30', 30, 'active', true, now), false);
  assert.equal(isPaqueteExpirado('2026-11-29', 30, 'active', true, now), true);

  // 90 días: asignado hace 60d -> activo (antes con 30d fijo expiraba erróneamente); hace 95d -> expirado
  assert.equal(isPaqueteExpirado('2026-10-30', 90, 'active', true, now), false);
  assert.equal(isPaqueteExpirado('2026-09-20', 90, 'active', true, now), true);

  // 120 días: asignado hace 45d -> activo; hace 121d -> expirado
  assert.equal(isPaqueteExpirado('2026-11-14', 120, 'active', true, now), false);
  assert.equal(isPaqueteExpirado('2026-08-30', 120, 'active', true, now), true);

  // 365 días: asignado hace 200d -> activo; hace 366d -> expirado
  assert.equal(isPaqueteExpirado('2026-06-12', 365, 'active', true, now), false);
  assert.equal(isPaqueteExpirado('2025-12-28', 365, 'active', true, now), true);

  // null / undefined / 0 / "" -> sin vencimiento (NUNCA expira aunque lleve 500 días)
  for (const noValidity of [null, undefined, 0, -5, '']) {
    assert.equal(resolveValidityDays(noValidity), null);
    assert.equal(isPaqueteExpirado('2025-01-01', noValidity, 'active', true, now), false);
    assert.equal(calcularFechaExpiracion('2025-01-01', noValidity), null);
  }
});

await runTest('lib/email.js compone apellidos completos, usa EMAIL_FROM, elimina Science in Motion y valida respuesta de Resend', async () => {
  assert.equal(
    buildClientFullName({ nombre: 'Ana', apellidoPaterno: 'López', apellidoMaterno: 'Ruiz' }),
    'Ana López Ruiz'
  );

  const mockResend = createMockResend();
  const res = await sendPlanExpirationEmail(
    {
      nombre: 'Carlos',
      apellidoPaterno: 'Méndez',
      apellidoMaterno: 'Soto',
      email: 'carlos@example.com',
    },
    { nombre: 'Plan 120 Días', fechaExpiracion: '2026-12-29T18:00:00.000Z', diasRestantes: 0 },
    {
      resendClient: mockResend,
      env: {
        RESEND_API_KEY: VALID_RESEND_KEY,
        EMAIL_FROM: 'Elíseos <noreply@email.jhernandez.mx>',
        NEXT_PUBLIC_BASE_URL: 'https://eliseos.mx',
      },
    }
  );

  assert.equal(res.success, true);
  assert.equal(mockResend.sent.length, 1);
  const sent = mockResend.sent[0];
  assert.equal(sent.from, 'Elíseos <noreply@email.jhernandez.mx>');
  assert.ok(sent.html.includes('Carlos Méndez Soto'));
  assert.ok(!/science\s*in\s*motion/i.test(sent.subject));
  assert.ok(!/science\s*in\s*motion/i.test(sent.html));
  assert.ok(!/scienceinmotion\.com\.mx/i.test(sent.html));

  // Fallo si falta RESEND_API_KEY
  const missingRes = await sendPlanExpirationEmail(
    { nombre: 'Ana', email: 'ana@example.com' },
    { nombre: 'Plan', diasRestantes: 0 },
    { env: {} }
  );
  assert.equal(missingRes.success, false);

  // Fallo si Resend retorna error
  const errRes = await sendPlanExpirationEmail(
    { nombre: 'Ana', email: 'ana@example.com' },
    { nombre: 'Plan', diasRestantes: 0 },
    { resendClient: createMockResend({ failWithError: 'Invalid domain' }), env: { RESEND_API_KEY: VALID_RESEND_KEY } }
  );
  assert.equal(errRes.success, false);
});

// 5. Endpoints heredados retirados y /api/planes/tipos preservado
await runTest('Los 5 endpoints heredados fueron retirados y /api/planes/tipos permanece intacto', async () => {
  const root = process.cwd();
  const removed = [
    'src/pages/api/fix-package-types.js',
    'src/pages/api/sucursales/index.js',
    'src/pages/api/test.js',
    'src/pages/api/hello.js',
    'src/pages/api/recurring-expenses/migrate.js',
  ];
  for (const rel of removed) {
    assert.equal(fs.existsSync(path.join(root, rel)), false, `Debe haberse eliminado: ${rel}`);
  }
  assert.equal(
    fs.existsSync(path.join(root, 'src/pages/api/planes/tipos.js')),
    true,
    '/api/planes/tipos.js NO debe eliminarse'
  );
});

// 6. Email sin plantilla válida + HTML/asunto manipulados
await runTest('Email rechaza plantillas inválidas y manipulación de html/subject con 400', async () => {
  const db = buildSeedDb();
  const resend = createMockResend();
  const actor = { uid: 'uid_finanzas', isMaster: false, permissions: { 'finanzas.egresos.create': true } };

  const rNoTpl = await processFinancialEmailNotification({
    actor,
    body: { transactionId: 'tx_salida_1' },
    db,
    resendClient: resend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(rNoTpl.status, 400);

  const rHtml = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'expense_request',
      transactionId: 'tx_salida_1',
      html: '<p>Phishing</p>',
    },
    db,
    resendClient: resend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(rHtml.status, 400);

  const rSubject = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'expense_request',
      transactionId: 'tx_salida_1',
      subject: 'Asunto manipulado',
    },
    db,
    resendClient: resend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(rSubject.status, 400);
  assert.equal(resend.sent.length, 0);
});

// 7. Pago y transacción no relacionados
await runTest('Email rechaza con 400 cuando paymentId no corresponde a transactionId', async () => {
  const db = buildSeedDb();
  const resend = createMockResend();
  const actor = { uid: 'uid_finanzas', isMaster: false, permissions: { 'finanzas.egresos.create': true } };

  const r = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'admin_payment_notice',
      transactionId: 'tx_salida_1',
      paymentId: 'pay_unrelated',
    },
    db,
    resendClient: resend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(r.status, 400);
  assert.equal(resend.sent.length, 0);
});

// 8. Actor sin autenticación / sin permiso RBAC / sin acceso a transacción ajena
await runTest('Email bloquea actor no autenticado (401), sin RBAC (403) y sin acceso a gasto ajeno (403)', async () => {
  const db = buildSeedDb();
  const resend = createMockResend();

  const rUnauth = await processFinancialEmailNotification({
    actor: null,
    body: { template: 'expense_request', transactionId: 'tx_salida_1' },
    db,
    resendClient: resend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(rUnauth.status, 401);

  const rSoloLectura = await processFinancialEmailNotification({
    actor: { uid: 'u_ro', isMaster: false, permissions: { 'dashboard.view': true } },
    body: { template: 'expense_request', transactionId: 'tx_salida_1' },
    db,
    resendClient: resend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(rSoloLectura.status, 403);

  const rOtherTx = await processFinancialEmailNotification({
    actor: { uid: 'uid_finanzas', isMaster: false, permissions: { 'finanzas.egresos.create': true } },
    body: { template: 'expense_request', transactionId: 'tx_salida_other' },
    db,
    resendClient: resend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(rOtherTx.status, 403);
  assert.equal(resend.sent.length, 0);
});

// 9. Destinatarios no autorizados en payment_receipt vs destinatario verificado + XSS escaping
await runTest('payment_receipt bloquea correo arbitrario no verificable (403) y permite contacto verificado del proveedor (200)', async () => {
  const db = buildSeedDb();
  const resend = createMockResend();
  const auditEvents = [];
  const actor = { uid: 'uid_finanzas', isMaster: false, permissions: { 'finanzas.egresos.create': true } };

  const rBlocked = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'payment_receipt',
      transactionId: 'tx_salida_1',
      paymentId: 'pay_1',
      recipientEmail: 'atacante@externo.com',
    },
    db,
    resendClient: resend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: (e) => auditEvents.push(e),
  });
  assert.equal(rBlocked.status, 403);
  assert.equal(resend.sent.length, 0);
  assert.equal(auditEvents[0]?.status, 'blocked_unauthorized_recipient');

  const rOk = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'payment_receipt',
      transactionId: 'tx_salida_1',
      paymentId: 'pay_1',
      recipientEmail: 'COBRANZA@proveedormx.com',
      includeReceiptLinks: true,
    },
    db,
    resendClient: resend,
    env: {
      RESEND_API_KEY: VALID_RESEND_KEY,
      EMAIL_FROM: 'Elíseos <noreply@email.jhernandez.mx>',
      NEXT_PUBLIC_BASE_URL: 'https://eliseos.mx',
    },
    deliveryState: createEmailDeliveryState(),
    auditSink: (e) => auditEvents.push(e),
  });
  assert.equal(rOk.status, 200);
  assert.equal(resend.sent.length, 1);
  assert.equal(resend.sent[0].to, 'cobranza@proveedormx.com');
  assert.ok(resend.sent[0].html.includes('https://storage.example.com/recibo.pdf'));
  assert.ok(!resend.sent[0].html.includes('javascript:alert(1)'), 'URLs no-HTTP deben filtrarse');
  assert.ok(!/science\s*in\s*motion|santiago-fc|logo-santi/i.test(resend.sent[0].html));
});

// 10. Reintento técnico vs reenvío manual + fallos de Resend + fail-closed sin RESEND_API_KEY
await runTest('Reintento técnico deduplica tras éxito, permite reintento tras fallo de Resend, y reenvío manual respeta cooldown (429)', async () => {
  const db = buildSeedDb();
  const state = createEmailDeliveryState();
  const actor = { uid: 'uid_finanzas', isMaster: false, permissions: { 'finanzas.egresos.create': true } };
  let clock = 1_700_000_000_000;

  // A) Fallo de Resend -> 502 y NO marca como enviado
  const failingResend = createMockResend({ failWithError: 'Resend 503 temporary error' });
  const rFail = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'expense_request',
      transactionId: 'tx_salida_1',
      deliveryMode: 'auto',
      idempotencyKey: 'expense_request:tx_salida_1',
    },
    db,
    resendClient: failingResend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: state,
    nowFn: () => clock,
    auditSink: () => {},
  });
  assert.equal(rFail.status, 502);

  // B) Reintento técnico tras fallo -> SÍ envía y escapa HTML de description
  const okResend = createMockResend();
  const rRetry = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'expense_request',
      transactionId: 'tx_salida_1',
      deliveryMode: 'auto',
      idempotencyKey: 'expense_request:tx_salida_1',
    },
    db,
    resendClient: okResend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: state,
    nowFn: () => clock,
    auditSink: () => {},
  });
  assert.equal(rRetry.status, 200);
  assert.equal(rRetry.payload.deduplicated, false);
  assert.equal(okResend.sent.length, 1);
  assert.equal(okResend.sent[0].to, 'contador@eliseos.mx');
  assert.ok(!okResend.sent[0].html.includes('<script>alert(1)</script>'));
  assert.ok(okResend.sent[0].html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // C) Segundo reintento técnico 'auto' -> deduplicado sin llamar a Resend
  const rDedupe = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'expense_request',
      transactionId: 'tx_salida_1',
      deliveryMode: 'auto',
      idempotencyKey: 'expense_request:tx_salida_1',
    },
    db,
    resendClient: okResend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: state,
    nowFn: () => clock + 5000,
    auditSink: () => {},
  });
  assert.equal(rDedupe.status, 200);
  assert.equal(rDedupe.payload.deduplicated, true);
  assert.equal(okResend.sent.length, 1);

  // D) Reenvío manual: primero OK, segundo inmediato (<60s) -> 429 cooldown, tras 61s -> OK
  const rManual1 = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'payment_receipt',
      transactionId: 'tx_salida_1',
      paymentId: 'pay_1',
      recipientEmail: 'facturacion@proveedormx.com',
      deliveryMode: 'manual_resend',
    },
    db,
    resendClient: okResend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: state,
    nowFn: () => clock,
    auditSink: () => {},
  });
  assert.equal(rManual1.status, 200);

  const rManualCooldown = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'payment_receipt',
      transactionId: 'tx_salida_1',
      paymentId: 'pay_1',
      recipientEmail: 'facturacion@proveedormx.com',
      deliveryMode: 'manual_resend',
    },
    db,
    resendClient: okResend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: state,
    nowFn: () => clock + 10_000,
    auditSink: () => {},
  });
  assert.equal(rManualCooldown.status, 429);

  const rManualAfterCooldown = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'payment_receipt',
      transactionId: 'tx_salida_1',
      paymentId: 'pay_1',
      recipientEmail: 'facturacion@proveedormx.com',
      deliveryMode: 'manual_resend',
    },
    db,
    resendClient: okResend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: state,
    nowFn: () => clock + 65_000,
    auditSink: () => {},
  });
  assert.equal(rManualAfterCooldown.status, 200);

  // E) Resend sin ID en respuesta -> 502; sin RESEND_API_KEY (aunque exista NEXT_PUBLIC_RESEND_API_KEY) -> 500
  const noIdResend = createMockResend({ omitId: true });
  const rNoId = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'admin_payment_notice',
      transactionId: 'tx_salida_1',
      paymentId: 'pay_1',
    },
    db,
    resendClient: noIdResend,
    env: { RESEND_API_KEY: VALID_RESEND_KEY },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(rNoId.status, 502);

  const rNoKey = await processFinancialEmailNotification({
    actor,
    body: {
      template: 'admin_payment_notice',
      transactionId: 'tx_salida_1',
      paymentId: 'pay_1',
    },
    db,
    env: { NEXT_PUBLIC_RESEND_API_KEY: 're_public_should_never_be_used' },
    deliveryState: createEmailDeliveryState(),
    auditSink: () => {},
  });
  assert.equal(rNoKey.status, 500);
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
