/**
 * Suite real de integración y concurrencia sobre Firebase Emulator Suite (`demo-eliseos-test`)
 * para FASE 2C — Remediación y endurecimiento de las 12 APIs restantes (Ola 2C).
 *
 * Ejecutar SIEMPRE a través de:
 *   node scripts/testing/run-phase2a-emulator.mjs "node scripts/testing/test-phase2c-emulator.mjs"
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assertEmulatorSafeEnv, EMULATOR_PROJECT_ID } from '../../lib/server/emulatorPreflight.js';
import { clearAiRateLimit } from '../../lib/server/finanzasAiAdminService.js';

const preflight = assertEmulatorSafeEnv(process.env);
assert.equal(preflight.projectId, EMULATOR_PROJECT_ID);

const { adminDb } = await import('../../src/core/firebase/admin.js');
const { createAiAnalysisHandler } = await import('../../src/pages/api/ai/analysis.js');
const { createAiChatbotHandler } = await import('../../src/pages/api/ai/chatbot.js');
const { createCuentasPorCobrarHandler } = await import('../../src/pages/api/cuentas-por-cobrar.js');
const { createTriggerSyncHandler } = await import('../../src/pages/api/integration/trigger-sync.js');
const { createVerificarExpiracionHandler } = await import('../../src/pages/api/paquetes/verificar-expiracion.js');
const { createPlanesIndexHandler } = await import('../../src/pages/api/planes/index.js');
const { createProductosIndexHandler } = await import('../../src/pages/api/productos/index.js');
const { createProductosTiposHandler } = await import('../../src/pages/api/productos/tipos.js');
const { createRecurringExpensesGenerateHandler } = await import('../../src/pages/api/recurring-expenses/generate.js');
const { createVentasGeneralHandler } = await import('../../src/pages/api/ventas/general.js');
const { createVentasIndexHandler } = await import('../../src/pages/api/ventas/index.js');
const { createVentasPlanesHandler } = await import('../../src/pages/api/ventas/planes.js');

const TEST_CRON_SECRET = 'eliseos_test_cron_secret_phase2c_super_secure_48chars';
const TEST_API_KEY = 'eliseos_test_integration_api_key_phase2c_secure';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err?.stack || err?.message || err}`);
    failed += 1;
  }
}

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
      return this;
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
}

const MASTER_ACTOR = {
  uid: 'emu_master_2c',
  email: 'master-2c@eliseos-test.mx',
  nombre: 'Master 2C',
  rol: 'master',
  isMaster: true,
  permissions: {},
};

const STAFF_NO_PERMS = {
  uid: 'emu_staff_2c_empty',
  email: 'staff-2c@eliseos-test.mx',
  nombre: 'Staff Sin Permisos',
  rol: 'recepcion',
  isMaster: false,
  permissions: {},
};

function makeStrictPermChecker(actor) {
  return async (_req, res, perm) => {
    if (!actor) {
      res.status(401).json({ error: 'No autenticado' });
      return null;
    }
    if (actor.isMaster || actor.permissions?.[perm] === true) return actor;
    res.status(403).json({ error: `Falta permiso ${perm}` });
    return null;
  };
}

async function clearFirestoreEmulator() {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  const resp = await fetch(
    `http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  assert.equal(resp.ok, true, `No se pudo limpiar Firestore Emulator: HTTP ${resp.status}`);
}

const WAVE_2C_API_FILES = [
  'src/pages/api/ai/analysis.js',
  'src/pages/api/ai/chatbot.js',
  'src/pages/api/cuentas-por-cobrar.js',
  'src/pages/api/integration/trigger-sync.js',
  'src/pages/api/paquetes/verificar-expiracion.js',
  'src/pages/api/planes/index.js',
  'src/pages/api/productos/index.js',
  'src/pages/api/productos/tipos.js',
  'src/pages/api/recurring-expenses/generate.js',
  'src/pages/api/ventas/general.js',
  'src/pages/api/ventas/index.js',
  'src/pages/api/ventas/planes.js',
];

console.log('\n=== Suite Real en Firebase Emulator — FASE 2C (12 APIs Restantes) ===\n');

// 1. Grafo estático transitivo de las 12 APIs + verificación global de todas las 83 APIs
await test('Grafo estático transitivo: 0 de las 12 APIs de Ola 2C (y 0 de las 83 APIs totales) importan Firebase Client SDK', () => {
  const root = process.cwd();
  const forbiddenPackages = new Set(['firebase/firestore', 'firebase/auth', 'firebase/storage', 'firebase/app']);
  const forbiddenLocal = new Set(['lib/firebase.js', 'src/lib/firebase.js', 'src/core/firebase/config.js']);

  function walk(dir) {
    let out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...walk(p));
      else if (/\.(js|jsx|ts|tsx|mjs)$/.test(e.name)) out.push(path.relative(root, p));
    }
    return out.sort();
  }

  function resolveImport(fromFile, spec) {
    let base;
    if (spec.startsWith('@/lib/')) base = path.join(root, 'lib', spec.slice(6));
    else if (spec.startsWith('@/domain/')) base = path.join(root, 'lib/domain', spec.slice(9));
    else if (spec.startsWith('@finanzas/')) base = path.join(root, 'src/modules/finanzas', spec.slice(10));
    else if (spec.startsWith('@core/')) base = path.join(root, 'src/core', spec.slice(6));
    else if (spec.startsWith('@/')) base = path.join(root, 'src', spec.slice(2));
    else if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec);
    else return null;

    for (const cand of [
      base,
      `${base}.js`,
      `${base}.jsx`,
      `${base}.mjs`,
      path.join(base, 'index.js'),
      path.join(base, 'index.jsx'),
    ]) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
    }
    return null;
  }

  function parseSpecs(code) {
    const specs = new Set();
    const re = /(?:import\s+(?:[\s\S]*?from\s+)?|require\s*\(|import\s*\()\s*["']([^"']+)["']/g;
    let m;
    while ((m = re.exec(code))) specs.add(m[1]);
    return [...specs];
  }

  function checkList(files) {
    const hits = [];
    for (const rel of files) {
      const start = path.join(root, rel);
      assert.equal(fs.existsSync(start), true, `Falta archivo ${rel}`);
      const seen = new Set();
      const q = [start];
      while (q.length) {
        const cur = q.shift();
        if (seen.has(cur)) continue;
        seen.add(cur);
        const code = fs.readFileSync(cur, 'utf8');
        for (const s of parseSpecs(code)) {
          if (forbiddenPackages.has(s)) hits.push(`${rel} -> ${path.relative(root, cur)} -> ${s}`);
          const resolved = resolveImport(cur, s);
          if (resolved) {
            const rRel = path.relative(root, resolved);
            if (forbiddenLocal.has(rRel)) hits.push(`${rel} -> ${path.relative(root, cur)} -> ${rRel}`);
            q.push(resolved);
          }
        }
      }
    }
    return hits;
  }

  assert.deepEqual(checkList(WAVE_2C_API_FILES), [], 'Ola 2C aún tiene dependencias de Client SDK');
  const allApis = walk(path.join(root, 'src/pages/api'));
  assert.deepEqual(checkList(allApis), [], 'Existen APIs con Client SDK residual en src/pages/api');
});

// 2. Auth fail-closed, RBAC, Cron Auth, API Key Auth y Cache-Control: no-store en las 12 APIs
await test('Auth fail-closed y no-store en las 12 APIs: 401 anónimo/portal, 403 sin RBAC, 405 método inválido y 500 sin secretos', async () => {
  const rbacRoutes = [
    { name: 'ai/analysis', fn: createAiAnalysisHandler, method: 'POST', body: {} },
    { name: 'ai/chatbot', fn: createAiChatbotHandler, method: 'POST', body: { question: 'hola' } },
    { name: 'integration/trigger-sync', fn: createTriggerSyncHandler, method: 'POST', body: { type: 'clientes' } },
  ];

  for (const r of rbacRoutes) {
    const hReal = r.fn({ adminDb });
    const rAnon = createMockRes();
    await hReal({ method: r.method, headers: {}, body: r.body }, rAnon);
    assert.equal(rAnon.statusCode, 401, `${r.name} debe responder 401 sin cookie`);
    assert.ok(String(rAnon.headers['cache-control'] || '').includes('no-store'));

    const rPortal = createMockRes();
    await hReal({ method: r.method, headers: { cookie: 'portal-user-session=portal-fake' }, body: r.body }, rPortal);
    assert.equal(rPortal.statusCode, 401, `${r.name} debe rechazar cookie portal con 401`);

    const hNoPerm = r.fn({ adminDb, requirePermission: makeStrictPermChecker(STAFF_NO_PERMS) });
    const r403 = createMockRes();
    await hNoPerm({ method: r.method, headers: {}, body: r.body }, r403);
    assert.equal(r403.statusCode, 403, `${r.name} debe responder 403 sin permiso`);

    const r405 = createMockRes();
    await hReal({ method: 'GET', headers: {} }, r405);
    assert.equal(r405.statusCode, 405);
  }

  // Cron routes
  const prevCron = process.env.CRON_SECRET;
  const cronRoutes = [
    { name: 'paquetes/verificar-expiracion', fn: createVerificarExpiracionHandler },
    { name: 'recurring-expenses/generate', fn: createRecurringExpensesGenerateHandler },
  ];
  try {
    for (const r of cronRoutes) {
      const h = r.fn({ adminDb });
      delete process.env.CRON_SECRET;
      const r500 = createMockRes();
      await h({ method: 'POST', headers: {} }, r500);
      assert.equal(r500.statusCode, 500, `${r.name} debe fallar cerrado (500) sin CRON_SECRET`);

      process.env.CRON_SECRET = TEST_CRON_SECRET;
      const r405 = createMockRes();
      await h({ method: 'GET', headers: { authorization: `Bearer ${TEST_CRON_SECRET}` } }, r405);
      assert.equal(r405.statusCode, 405);

      const r401 = createMockRes();
      await h({ method: 'POST', headers: { cookie: 'portal-user-session=fake' } }, r401);
      assert.equal(r401.statusCode, 401);
      assert.ok(String(r401.headers['cache-control'] || '').includes('no-store'));
    }
  } finally {
    if (prevCron === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCron;
  }

  // Integration API key routes (7)
  const prevApiKey = process.env.API_INTEGRATION_SECRET;
  const apiKeyRoutes = [
    { name: 'cuentas-por-cobrar', fn: createCuentasPorCobrarHandler },
    { name: 'planes/index', fn: createPlanesIndexHandler },
    { name: 'productos/index', fn: createProductosIndexHandler },
    { name: 'productos/tipos', fn: createProductosTiposHandler },
    { name: 'ventas/general', fn: createVentasGeneralHandler },
    { name: 'ventas/index', fn: createVentasIndexHandler },
    { name: 'ventas/planes', fn: createVentasPlanesHandler },
  ];
  try {
    for (const r of apiKeyRoutes) {
      const h = r.fn({ adminDb });
      const r405 = createMockRes();
      await h({ method: 'POST', headers: {} }, r405);
      assert.equal(r405.statusCode, 405);

      delete process.env.API_INTEGRATION_SECRET;
      const r500 = createMockRes();
      await h({ method: 'GET', headers: {} }, r500);
      assert.equal(r500.statusCode, 500, `${r.name} debe fallar cerrado (500) sin API_INTEGRATION_SECRET`);

      process.env.API_INTEGRATION_SECRET = TEST_API_KEY;
      const r401 = createMockRes();
      await h({ method: 'GET', headers: { 'x-api-key': 'wrong-key' } }, r401);
      assert.equal(r401.statusCode, 401);
      assert.ok(String(r401.headers['cache-control'] || '').includes('no-store'));
    }
  } finally {
    if (prevApiKey === undefined) delete process.env.API_INTEGRATION_SECRET;
    else process.env.API_INTEGRATION_SECRET = prevApiKey;
  }
});

// 3. AI (analysis y chatbot): redacción de PII, fail-closed 503 sin clave, validación y rate limit 429
await test('AI analysis y chatbot: redacta PII antes de enviar a Gemini, valida entradas, 503 sin API key y 429 rate limit', async () => {
  await clearFirestoreEmulator();
  clearAiRateLimit();

  await adminDb.collection('concepts').doc('c_mant').set({ name: 'Mantenimiento', type: 'salida', generalId: 'g_op' });
  await adminDb.collection('generals').doc('g_op').set({ name: 'Operación', type: 'salida' });
  await adminDb.collection('subconcepts').doc('sc_1').set({ name: 'Electricidad', conceptId: 'c_mant' });
  await adminDb.collection('providers').doc('p_1').set({
    name: 'Proveedor Eléctrico',
    email: 'secreto-prov@privado.mx',
    rfc: 'PEM260101AAA',
    bankAccounts: [{ clabe: '012180001234567890' }],
  });
  await adminDb.collection('transactions').doc('tx_pii').set({
    type: 'salida',
    amount: 3500,
    status: 'pendiente',
    conceptId: 'c_mant',
    providerId: 'p_1',
    generalId: 'g_op',
    subconceptId: 'sc_1',
    date: new Date(),
    createdAt: new Date(),
    createdBy: 'uid_confidencial_999',
    clienteEmail: 'cliente.privado@gmail.com',
    description: 'Pago a juan.perez@secreto.com tel 2221234567 CLABE 012180001234567890 RFC PEM260101AAA',
  });

  // Sin GOOGLE_AI_API_KEY -> 503 fail-closed
  const analysisNoKey = createAiAnalysisHandler({
    adminDb,
    requirePermission: makeStrictPermChecker(MASTER_ACTOR),
    env: {},
  });
  const r503 = createMockRes();
  await analysisNoKey({ method: 'POST', body: { timeframe: 'month' } }, r503);
  assert.equal(r503.statusCode, 503);

  // timeframe inválido -> 400
  const rBadTf = createMockRes();
  await analysisNoKey({ method: 'POST', body: { timeframe: 'decade_evil' } }, rBadTf);
  assert.equal(rBadTf.statusCode, 400);

  // Capturar prompt de analysis y verificar 0 PII
  clearAiRateLimit();
  let capturedAnalysisPrompt = '';
  const analysisHandler = createAiAnalysisHandler({
    adminDb,
    requirePermission: makeStrictPermChecker(MASTER_ACTOR),
    generateContent: async (prompt) => {
      capturedAnalysisPrompt = prompt;
      return JSON.stringify({ resumenEjecutivo: { totalTransacciones: 1, balanceNeto: -3500, tendenciaGeneral: 'stable', insight: 'OK' } });
    },
  });
  const rAnOk = createMockRes();
  await analysisHandler({ method: 'POST', body: { timeframe: 'month' } }, rAnOk);
  assert.equal(rAnOk.statusCode, 200);
  assert.equal(capturedAnalysisPrompt.includes('secreto-prov@privado.mx'), false);
  assert.equal(capturedAnalysisPrompt.includes('cliente.privado@gmail.com'), false);
  assert.equal(capturedAnalysisPrompt.includes('uid_confidencial_999'), false);
  assert.equal(capturedAnalysisPrompt.includes('012180001234567890'), false);
  assert.equal(capturedAnalysisPrompt.includes('PEM260101AAA'), false);

  // Chatbot: question vacía o >1000 chars -> 400; prompt redacta PII; rate limit -> 429
  clearAiRateLimit();
  let capturedChatPrompt = '';
  const chatHandler = createAiChatbotHandler({
    adminDb,
    requirePermission: makeStrictPermChecker(MASTER_ACTOR),
    rateLimitOpts: { maxRequests: 2, windowMs: 60_000 },
    generateContent: async (prompt) => {
      capturedChatPrompt = prompt;
      return JSON.stringify({ text: 'Total gastos $3,500 MXN', data: { metrics: {}, percentages: [], chartData: null } });
    },
  });

  const rLongQ = createMockRes();
  await chatHandler({ method: 'POST', body: { question: 'a'.repeat(1001) } }, rLongQ);
  assert.equal(rLongQ.statusCode, 400);

  const rChatOk = createMockRes();
  await chatHandler({ method: 'POST', body: { question: '¿Cuáles fueron mis gastos este mes?' } }, rChatOk);
  assert.equal(rChatOk.statusCode, 200);
  assert.equal(capturedChatPrompt.includes('juan.perez@secreto.com'), false);
  assert.equal(capturedChatPrompt.includes('2221234567'), false);
  assert.equal(capturedChatPrompt.includes('012180001234567890'), false);
  assert.equal(capturedChatPrompt.includes('PEM260101AAA'), false);

  // 3ra solicitud inmediata (límite 2) -> 429 con Retry-After
  const r429 = createMockRes();
  await chatHandler({ method: 'POST', body: { question: '¿Gastos hoy?' } }, r429);
  assert.equal(r429.statusCode, 429);
  assert.ok(Number(r429.headers['retry-after']) >= 1);
});

// 4. Cuentas por cobrar: redondeo, exclusión de cancelados, filtro por clienteId y anti-traversal
await test('Cuentas por cobrar: excluye cancelados, calcula saldos con roundMoney y rechaza clienteId inválido (400)', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('clientes').doc('cli_cxc_1').set({ nombre: 'Elena', apellidoPaterno: 'Cobro', email: 'elena@test.mx' });
  await adminDb.collection('clientes').doc('cli_cxc_1').collection('paquetesAsignados').doc('p_pend').set({
    idPaquete: 'pkg_1',
    nombre: 'Plan 120',
    precioFinal: 1000.5,
    montoPagado: 400.25,
    status: 'active',
    fechaAsignacion: new Date('2026-10-01T12:00:00Z'),
  });
  await adminDb.collection('clientes').doc('cli_cxc_1').collection('paquetesAsignados').doc('p_cancel').set({
    idPaquete: 'pkg_2',
    nombre: 'Plan Cancelado',
    precioFinal: 2000,
    montoPagado: 0,
    status: 'cancelled',
    fechaAsignacion: new Date('2026-10-01T12:00:00Z'),
  });

  const handler = createCuentasPorCobrarHandler({ adminDb, requireIntegrationApiKey: () => true });

  const rBadId = createMockRes();
  await handler({ method: 'GET', query: { clienteId: '../users/admin' } }, rBadId);
  assert.equal(rBadId.statusCode, 400);

  const rOk = createMockRes();
  await handler({ method: 'GET', query: { clienteId: 'cli_cxc_1' } }, rOk);
  assert.equal(rOk.statusCode, 200);
  assert.equal(rOk.body.cuentas.length, 1);
  assert.equal(rOk.body.cuentas[0].saldo, 600.25);
  assert.equal(rOk.body.totales.saldoPendiente, 600.25);
});

// 5. Integration / trigger-sync: enum, anti-spoofing y concurrencia (1x 200, 1x 409)
await test('Integration trigger-sync: valida enum, usa actor real y serializa ejecuciones concurrentes (1x 200, 1x 409)', async () => {
  await clearFirestoreEmulator();
  await adminDb.collection('clientes').doc('c_sync_1').set({ nombre: 'Sync 1' });

  const handler = createTriggerSyncHandler({
    adminDb,
    requirePermission: makeStrictPermChecker(MASTER_ACTOR),
  });

  const rBadType = createMockRes();
  await handler({ method: 'POST', body: { type: 'drop_table' } }, rBadType);
  assert.equal(rBadType.statusCode, 400);

  const r1 = createMockRes();
  const r2 = createMockRes();
  await Promise.all([
    handler({ method: 'POST', body: { type: 'clientes', uid: 'impostor', rol: 'master' } }, r1),
    handler({ method: 'POST', body: { type: 'clientes', uid: 'impostor', rol: 'master' } }, r2),
  ]);
  assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 409]);

  const okRes = r1.statusCode === 200 ? r1 : r2;
  assert.equal(okRes.body.results.clientes.updated, 1);
  const lockSnap = await adminDb.collection('integrationSyncLocks').doc('clientes').get();
  assert.equal(lockSnap.data().triggeredByUid, MASTER_ACTOR.uid);
});

// 6. Paquetes / verificar-expiracion: concurrencia real (1 correo, 0 duplicados) y respeto de vigencias (30/90/120/365/null)
await test('Paquetes verificar-expiracion: concurrencia real expira solo vencidos, respeta 30/90/120/365/null y envía exactamente 1 email', async () => {
  await clearFirestoreEmulator();

  const fixedNow = new Date('2026-12-29T18:00:00.000Z');
  await adminDb.collection('clientes').doc('cli_exp').set({
    nombre: 'Mario',
    apellidoPaterno: 'López',
    apellidoMaterno: 'Ruiz',
    email: 'mario@eliseos-test.mx',
  });

  const col = adminDb.collection('clientes').doc('cli_exp').collection('paquetesAsignados');
  await Promise.all([
    // Vencido (30 días, asignado hace 35d) -> DEBE expirar
    col.doc('pkg_30_expired').set({ nombre: 'Plan 30d', status: 'active', activo: true, validityDays: 30, fechaAsignacion: '2026-11-24' }),
    // Vigente (90 días, asignado hace 60d) -> NO debe expirar
    col.doc('pkg_90_active').set({ nombre: 'Plan 90d', status: 'active', activo: true, validityDays: 90, fechaAsignacion: '2026-10-30' }),
    // Vigente (120 días, asignado hace 45d) -> NO debe expirar
    col.doc('pkg_120_active').set({ nombre: 'Plan 120d', status: 'active', activo: true, validityDays: 120, fechaAsignacion: '2026-11-14' }),
    // Vigente (365 días, asignado hace 200d) -> NO debe expirar
    col.doc('pkg_365_active').set({ nombre: 'Plan 365d', status: 'active', activo: true, validityDays: 365, fechaAsignacion: '2026-06-12' }),
    // Sin vencimiento (null, asignado hace 500d) -> NUNCA debe expirar
    col.doc('pkg_null_forever').set({ nombre: 'Plan Ilimitado', status: 'active', activo: true, validityDays: null, fechaAsignacion: '2025-08-01' }),
  ]);

  const sentEmails = [];
  const handler = createVerificarExpiracionHandler({
    adminDb,
    requireCronAuth: () => true,
    now: () => fixedNow,
    sendPlanExpirationEmail: async (clientInfo, pkgInfo) => {
      sentEmails.push({ clientInfo, pkgInfo });
      return { success: true };
    },
  });

  // 2 ejecuciones concurrentes simultáneas
  const r1 = createMockRes();
  const r2 = createMockRes();
  await Promise.all([
    handler({ method: 'POST', headers: {} }, r1),
    handler({ method: 'POST', headers: {} }, r2),
  ]);
  assert.equal(r1.statusCode, 200);
  assert.equal(r2.statusCode, 200);

  // Suma total de paquetes expirados y correos entre ambas corridas concurrentes === 1
  assert.equal(r1.body.paquetesActualizados + r2.body.paquetesActualizados, 1);
  assert.equal(sentEmails.length, 1, 'Debe enviarse exactamente 1 correo ante ejecuciones concurrentes');
  assert.equal(sentEmails[0].clientInfo.apellido, 'López Ruiz');

  assert.equal((await col.doc('pkg_30_expired').get()).data().status, 'expired');
  assert.equal((await col.doc('pkg_90_active').get()).data().status, 'active');
  assert.equal((await col.doc('pkg_120_active').get()).data().status, 'active');
  assert.equal((await col.doc('pkg_365_active').get()).data().status, 'active');
  assert.equal((await col.doc('pkg_null_forever').get()).data().status, 'active');
});

// 7. Planes y Productos (3 APIs): compatibilidad ES/EN y tipos ordenados
await test('Planes y Productos (3 APIs): lectura Admin SDK con compatibilidad ES/EN y tipos únicos ordenados', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('packages').doc('pl_en').set({ name: 'Mensualidad Box', price: 1200, sessions: 20, validityDays: 30, tipo: 'grupal' });
  await adminDb.collection('packages').doc('pl_es').set({ nombre: 'Anualidad VIP', precio: 10000, sesiones: 300, validityDays: 365, tipo: 'personalizado' });
  await adminDb.collection('productos').doc('pr_1').set({ name: 'Agua', price: 20, tipo: 'Cafeteria', inventarioInicial: 50, inventarioActual: 40 });
  await adminDb.collection('productos').doc('pr_2').set({ name: 'Creatina', price: 650, tipo: 'Suplementos', inventarioInicial: 10, inventarioActual: 8 });

  const planesH = createPlanesIndexHandler({ adminDb, requireIntegrationApiKey: () => true });
  const rPl = createMockRes();
  await planesH({ method: 'GET' }, rPl);
  assert.equal(rPl.statusCode, 200);
  assert.equal(rPl.body.total, 2);
  assert.equal(rPl.body.planes[0].nombre, 'Anualidad VIP');
  assert.equal(rPl.body.planes[1].nombre, 'Mensualidad Box');
  assert.equal(rPl.body.planes[1].precio, 1200);

  const prodH = createProductosIndexHandler({ adminDb, requireIntegrationApiKey: () => true });
  const rPr = createMockRes();
  await prodH({ method: 'GET' }, rPr);
  assert.equal(rPr.statusCode, 200);
  assert.equal(rPr.body.total, 2);

  const tiposH = createProductosTiposHandler({ adminDb, requireIntegrationApiKey: () => true });
  const rTp = createMockRes();
  await tiposH({ method: 'GET' }, rTp);
  assert.equal(rTp.statusCode, 200);
  assert.deepEqual(rTp.body.tipos, ['Cafeteria', 'Suplementos']);
});

// 8. Recurring Expenses: idempotencia determinista ante concurrencia + reintentos
await test('Recurring expenses generate: 2 ejecuciones concurrentes + 1 reintento generan exactamente 1 transacción por gasto debido', async () => {
  await clearFirestoreEmulator();

  // Día 1 del mes (2026-12-01 18:00 UTC -> 2026-12-01 12:00 MX)
  const firstOfMonth = new Date('2026-12-01T18:00:00.000Z');
  await adminDb.collection('recurringExpenses').doc('exp_renta').set({
    description: 'Renta local',
    amount: 25000,
    frequency: 'monthly',
    isActive: true,
    generatedDates: [],
  });
  await adminDb.collection('recurringExpenses').doc('exp_diario').set({
    description: 'Limpieza diaria',
    amount: 300,
    frequency: 'daily',
    isActive: true,
    generatedDates: [],
  });
  await adminDb.collection('recurringExpenses').doc('exp_inactivo').set({
    description: 'Gasto pausado',
    amount: 999,
    frequency: 'daily',
    isActive: false,
    generatedDates: [],
  });
  await adminDb.collection('recurringExpenses').doc('exp_futuro').set({
    description: 'Gasto futuro',
    amount: 500,
    frequency: 'daily',
    isActive: true,
    startDate: new Date('2027-01-15T12:00:00Z'),
    generatedDates: [],
  });

  const handler = createRecurringExpensesGenerateHandler({
    adminDb,
    requireCronAuth: () => true,
    now: () => firstOfMonth,
  });

  // 2 corridas concurrentes + 1 reintento secuencial
  const r1 = createMockRes();
  const r2 = createMockRes();
  await Promise.all([
    handler({ method: 'POST', headers: {} }, r1),
    handler({ method: 'POST', headers: {} }, r2),
  ]);
  const r3 = createMockRes();
  await handler({ method: 'POST', headers: {} }, r3);

  assert.equal(r1.statusCode, 200);
  assert.equal(r2.statusCode, 200);
  assert.equal(r3.statusCode, 200);
  assert.equal(r1.body.count + r2.body.count + r3.body.count, 2);

  const txSnap = await adminDb.collection('transactions').get();
  assert.equal(txSnap.size, 2, 'Deben existir exactamente 2 transacciones (renta + limpieza), 0 duplicados');
  const ids = txSnap.docs.map((d) => d.id).sort();
  assert.deepEqual(ids, ['rec_exp_diario_2026-12-01', 'rec_exp_renta_2026-12-01']);

  const rentaSnap = await adminDb.collection('recurringExpenses').doc('exp_renta').get();
  assert.deepEqual(rentaSnap.data().generatedDates, ['2026-12-01']);
});

// 9. Ventas (index, general, planes): validación de fechas/IDs, redondeo y filtros
await test('Ventas (3 APIs): rechaza fechas/IDs inválidos (400), expande items con roundMoney y filtra planes', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('ventas').doc('v_1').set({
    createdAt: new Date('2026-12-15T12:00:00Z'),
    client: { id: 'cli_v1', nombre: 'Laura', apellidoPaterno: 'Gil' },
    items: [
      { id: 'pr_1', name: 'Shake', tipo: 'Cafeteria', quantity: 2, price: 85.5 },
    ],
  });
  await adminDb.collection('clientes').doc('cli_v1').set({ nombre: 'Laura', apellidoPaterno: 'Gil' });
  await adminDb.collection('clientes').doc('cli_v1').collection('paquetesAsignados').doc('vp_1').set({
    idPaquete: 'pl_1',
    nombre: 'Plan Grupal',
    tipo: 'grupal',
    precioFinal: 1200,
    montoPagado: 600,
    fechaAsignacion: new Date('2026-12-15T12:00:00Z'),
    status: 'active',
  });

  const vIdx = createVentasIndexHandler({ adminDb, requireIntegrationApiKey: () => true });
  const rBadDate = createMockRes();
  await vIdx({ method: 'GET', query: { startDate: '2026-12-20', endDate: '2026-12-01' } }, rBadDate);
  assert.equal(rBadDate.statusCode, 400);

  const rBadId = createMockRes();
  await vIdx({ method: 'GET', query: { clienteId: '../evil' } }, rBadId);
  assert.equal(rBadId.statusCode, 400);

  const rVOk = createMockRes();
  await vIdx({ method: 'GET', query: { startDate: '2026-12-01', endDate: '2026-12-31', clienteId: 'cli_v1' } }, rVOk);
  assert.equal(rVOk.statusCode, 200);
  assert.equal(rVOk.body.ventas.length, 1);
  assert.equal(rVOk.body.totales.totalVentas, 171);

  const vGen = createVentasGeneralHandler({ adminDb, requireIntegrationApiKey: () => true });
  const rGenOk = createMockRes();
  await vGen({ method: 'GET', query: { startDate: '2026-12-01', endDate: '2026-12-31' } }, rGenOk);
  assert.equal(rGenOk.statusCode, 200);
  assert.equal(rGenOk.body.totales.totalVentas, 171);

  const vPl = createVentasPlanesHandler({ adminDb, requireIntegrationApiKey: () => true });
  const rPlOk = createMockRes();
  await vPl({ method: 'GET', query: { tipoPlan: 'Clase Grupal', clienteId: 'cli_v1' } }, rPlOk);
  assert.equal(rPlOk.statusCode, 200);
  assert.equal(rPlOk.body.ventas.length, 1);
  assert.equal(rPlOk.body.ventas[0].estado, 'parcial');
  assert.equal(rPlOk.body.ventas[0].saldo, 600);
});

// 10. Errores internos de Firestore -> 500 limpio sin filtrar mensajes internos ni stack traces
await test('Errores internos de Firestore responden 500 limpio sin filtrar stack traces ni detalles crudos', async () => {
  const brokenDb = {
    collection() {
      throw new Error('SECRET_INTERNAL_STACK_2C_XYZ');
    },
    collectionGroup() {
      throw new Error('SECRET_INTERNAL_STACK_2C_XYZ');
    },
  };

  const handler = createVentasIndexHandler({ adminDb: brokenDb, requireIntegrationApiKey: () => true });
  const rErr = createMockRes();
  await handler({ method: 'GET', query: {} }, rErr);
  assert.equal(rErr.statusCode, 500);
  assert.equal(JSON.stringify(rErr.body).includes('SECRET_INTERNAL_STACK_2C_XYZ'), false);
});

await clearFirestoreEmulator();

console.log(`\nResultado Fase 2C Emulator: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
