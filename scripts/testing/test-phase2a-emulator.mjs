/**
 * Suite de integración real sobre Firebase Emulator Suite (`demo-eliseos-test`)
 * para FASE 2A — Migración de las 17 APIs de Ola 2A a Firebase Admin SDK.
 *
 * Ejecutar exclusivamente mediante:
 *   node scripts/testing/run-phase2a-emulator.mjs
 *
 * NUNCA conecta con `elise-7e942`.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  assertEmulatorSafeEnv,
  EMULATOR_PROJECT_ID,
} from '../../lib/server/emulatorPreflight.js';

// 1. Preflight obligatorio ANTES de importar Firebase Admin
const preflight = assertEmulatorSafeEnv(process.env);
assert.equal(preflight.projectId, EMULATOR_PROJECT_ID);

const { adminDb, adminAuth } = await import('../../src/core/firebase/admin.js');
const {
  PORTAL_COOKIE_NAME,
  buildPortalCredentialsDoc,
  createPortalSession,
  revokeAllPortalSessionsForUser,
} = await import('../../lib/portalAuth.js');

const { CONSTANCY_STAMP_TYPES } = await import('../../lib/domain/passportConstants.js');
const { createPortalAccesosHandler } = await import('../../src/pages/api/portal-usuarios/accesos.js');
const { createPortalClinicaListHandler } = await import('../../src/pages/api/portal-usuarios/clinica/index.js');
const { createPortalClinicaByIdHandler } = await import('../../src/pages/api/portal-usuarios/clinica/[id].js');
const { createPortalCupoPorFechaHandler } = await import('../../src/pages/api/portal-usuarios/cupo-por-fecha.js');
const { createPortalEstadoDeCuentaHandler } = await import('../../src/pages/api/portal-usuarios/estado-de-cuenta.js');
const { createPortalMiQrHandler } = await import('../../src/pages/api/portal-usuarios/mi-qr.js');
const { createPortalMiScienceHandler } = await import('../../src/pages/api/portal-usuarios/mi-science.js');
const { createPortalPasaporteHandler } = await import('../../src/pages/api/portal-usuarios/pasaporte/index.js');
const { createPortalElegirRecompensaHandler } = await import('../../src/pages/api/portal-usuarios/pasaporte/elegir-recompensa.js');
const { createPortalProductosHandler } = await import('../../src/pages/api/portal-usuarios/productos.js');
const { createPortalRegistrarClaseHandler } = await import('../../src/pages/api/portal-usuarios/registrar-clase.js');
const { createReportarPagoHandler } = await import('../../src/pages/api/portal-usuarios/reportar-pago.js');
const { createPortalUpdateProfileHandler } = await import('../../src/pages/api/portal-usuarios/update-profile.js');
const { createStripeCheckoutSessionHandler } = await import('../../src/pages/api/stripe/create-checkout-session.js');
const { createStripeReconcileHandler } = await import('../../src/pages/api/stripe/reconcile.js');
const { createStripeVerifySessionHandler } = await import('../../src/pages/api/stripe/verify-session.js');
const { createStripeWebhookHandler } = await import('../../src/pages/api/stripe/webhook.js');

const WAVE_2A_FILES = [
  'src/pages/api/portal-usuarios/accesos.js',
  'src/pages/api/portal-usuarios/clinica/index.js',
  'src/pages/api/portal-usuarios/clinica/[id].js',
  'src/pages/api/portal-usuarios/cupo-por-fecha.js',
  'src/pages/api/portal-usuarios/estado-de-cuenta.js',
  'src/pages/api/portal-usuarios/mi-qr.js',
  'src/pages/api/portal-usuarios/mi-science.js',
  'src/pages/api/portal-usuarios/pasaporte/index.js',
  'src/pages/api/portal-usuarios/pasaporte/elegir-recompensa.js',
  'src/pages/api/portal-usuarios/productos.js',
  'src/pages/api/portal-usuarios/registrar-clase.js',
  'src/pages/api/portal-usuarios/reportar-pago.js',
  'src/pages/api/portal-usuarios/update-profile.js',
  'src/pages/api/stripe/create-checkout-session.js',
  'src/pages/api/stripe/reconcile.js',
  'src/pages/api/stripe/verify-session.js',
  'src/pages/api/stripe/webhook.js',
];

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err.stack || err.message}`);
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
    send(payload) {
      this.body = payload;
      return this;
    },
    end(payload) {
      this.body = payload ?? null;
      return this;
    },
  };
}

function getFutureDateStr(daysAhead = 5) {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function collectTransitiveImports(entryAbsPath, visited = new Set()) {
  if (visited.has(entryAbsPath) || !fs.existsSync(entryAbsPath)) return visited;
  visited.add(entryAbsPath);
  const src = fs.readFileSync(entryAbsPath, 'utf8');
  const importRegex = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  let match;
  while ((match = importRegex.exec(src)) !== null) {
    const spec = match[1] || match[2];
    if (!spec) continue;
    if (spec.startsWith('firebase/')) {
      visited.add(`PKG:${spec}`);
      continue;
    }
    if (spec.startsWith('.') || spec.startsWith('@/')) {
      const base = spec.startsWith('@/')
        ? path.join(process.cwd(), spec.slice(2))
        : path.resolve(path.dirname(entryAbsPath), spec);
      const candidates = [base, `${base}.js`, `${base}.mjs`, path.join(base, 'index.js')];
      const found = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
      if (found) {
        collectTransitiveImports(found, visited);
      }
    }
  }
  return visited;
}

console.log('\n=== Pruebas de Integración FASE 2A sobre Firebase Emulator Suite (demo-eliseos-test) ===\n');

// Inicializar @firebase/rules-unit-testing para limpiar y verificar emulador
const [fsHost, fsPortStr] = preflight.firestoreHost.split(':');
const testEnv = await initializeTestEnvironment({
  projectId: EMULATOR_PROJECT_ID,
  firestore: {
    host: fsHost,
    port: Number(fsPortStr),
  },
});

try {
  await testEnv.clearFirestore();

  // Semilla sintética aislada en emulador (0 datos reales)
  const memberAId = 'emu_member_A';
  const memberBId = 'emu_member_B';
  const futureDate = getFutureDateStr(7);

  await adminDb.collection('clientes').doc(memberAId).set({
    nombre: 'Atleta',
    apellidoPaterno: 'Alpha',
    email: 'alpha@demo-eliseos.test',
    status: 'active',
    activo: true,
    portalAccessEnabled: true,
  });
  await adminDb.collection('clientes').doc(memberBId).set({
    nombre: 'Atleta',
    apellidoPaterno: 'Beta',
    email: 'beta@demo-eliseos.test',
    status: 'active',
    activo: true,
    portalAccessEnabled: true,
  });

  await adminDb
    .collection('portalUserCredentials')
    .doc(memberAId)
    .set(
      buildPortalCredentialsDoc({
        userId: memberAId,
        email: 'alpha@demo-eliseos.test',
        password: 'DemoPassword2026!',
      })
    );
  await adminDb
    .collection('portalUserCredentials')
    .doc(memberBId)
    .set(
      buildPortalCredentialsDoc({
        userId: memberBId,
        email: 'beta@demo-eliseos.test',
        password: 'DemoPassword2026!',
      })
    );

  const sessionA = await createPortalSession(memberAId, adminDb);
  const sessionB = await createPortalSession(memberBId, adminDb);
  const cookieA = `${PORTAL_COOKIE_NAME}=${sessionA.token}`;
  const cookieB = `${PORTAL_COOKIE_NAME}=${sessionB.token}`;

  // Verificar también Auth Emulator
  await test('Entorno Emulador: Auth Emulator, Firestore Emulator y @firebase/rules-unit-testing operativos en demo-eliseos-test', async () => {
    assert.ok(adminDb);
    assert.ok(adminAuth);
    const createdAuth = await adminAuth.createUser({
      email: 'emu-smoke@demo-eliseos.test',
      password: 'DemoPassword2026!',
    });
    assert.ok(createdAuth.uid);
    await adminAuth.deleteUser(createdAuth.uid);
  });

  // Auditoría estática transitiva: 0 Client SDK en las 17 APIs de Ola 2A
  await test('Auditoría transitiva: 0 de las 17 APIs de Ola 2A dependen directa o transitivamente de Firebase Client SDK', () => {
    const root = process.cwd();
    assert.equal(WAVE_2A_FILES.length, 17);
    const forbiddenSuffixes = [
      'lib/firebase.js',
      'lib/firebase/passportService.js',
      'lib/firebase/packagesService.js',
      'lib/firebase/classesService.js',
      'lib/domain/payment/service.js',
      'lib/stripe/applyCheckoutPayment.js',
    ];

    for (const rel of WAVE_2A_FILES) {
      const abs = path.join(root, rel);
      const graph = collectTransitiveImports(abs);
      for (const node of graph) {
        assert.equal(
          node.startsWith('PKG:firebase/'),
          false,
          `${rel} importa transitivamente Client SDK: ${node}`
        );
        for (const suf of forbiddenSuffixes) {
          assert.equal(
            node.endsWith(suf),
            false,
            `${rel} importa transitivamente módulo Client SDK: ${suf}`
          );
        }
      }
    }
  });

  // Sembrar recursos sintéticos para las 17 APIs
  await adminDb.collection('accesos').doc('acc_A1').set({
    userId: memberAId,
    registradoPor: 'Recepción Demo',
    timestamp: new Date('2026-12-28T10:00:00.000Z'),
  });
  await adminDb.collection('accesos').doc('acc_B1').set({
    userId: memberBId,
    registradoPor: 'Recepción Demo',
    timestamp: new Date('2026-12-28T11:00:00.000Z'),
  });

  await adminDb.collection('consultas').doc('cons_A1').set({
    clienteId: memberAId,
    type: 'normal',
    status: 'completed',
    answers: { diagnosticoMedico: 'Control Alpha', fechaEvaluacion: '2026-12-20' },
    createdAt: '2026-12-20T10:00:00.000Z',
  });
  await adminDb.collection('consultas').doc('cons_B1').set({
    clienteId: memberBId,
    type: 'normal',
    status: 'completed',
    answers: { diagnosticoMedico: 'Privado Beta' },
    createdAt: '2026-12-20T10:00:00.000Z',
  });
  await adminDb.collection('consultasRapidas').doc('cr_A1').set({
    clienteId: memberAId,
    fechaEvaluacion: '2026-12-21',
    diagnosticoMedico: 'Rápida Alpha',
    createdAt: '2026-12-21T10:00:00.000Z',
  });
  await adminDb.collection('clientes').doc(memberAId).collection('notasClinicas').doc('nota_A1').set({
    fecha: '2026-12-22T10:00:00.000Z',
    subjetivo: 'Evolución favorable',
  });

  await adminDb.collection('clases').doc('clase_grupal_1').set({
    nombre: 'Box Funcional',
    tipo: 'grupal',
    status: 'programada',
    maxParticipantes: 10,
    participantesActuales: 0,
    precio: 250,
    modoProgramacion: 'recurrente',
    horaInicio: '18:00',
  });
  await adminDb.collection('clases').doc('clase_cupo_1').set({
    nombre: 'Sesión Cupo Limitado',
    tipo: 'grupal',
    status: 'programada',
    maxParticipantes: 1,
    participantesActuales: 0,
    precio: 200,
    modoProgramacion: 'recurrente',
    horaInicio: '19:00',
  });
  await adminDb.collection('clases').doc('clase_privada_B').set({
    nombre: 'Rehab Privada Beta',
    tipo: 'personalizado',
    status: 'programada',
    maxParticipantes: 1,
    clienteAsignado: memberBId,
    precio: 500,
  });

  await adminDb.collection('packages').doc('pkg_cat_1').set({
    nombre: 'Plan 12 Sesiones',
    validityDays: 30,
  });
  await adminDb.collection('clientes').doc(memberAId).collection('paquetesAsignados').doc('paq_A1').set({
    idPaquete: 'pkg_cat_1',
    nombre: 'Plan 12 Sesiones',
    precioFinal: 1200,
    montoPagado: 200,
    status: 'active',
    fechaAsignacion: '2026-12-20T00:00:00.000Z',
  });
  await adminDb.collection('clientes').doc(memberAId).collection('productosAsignados').doc('prod_A1').set({
    nombre: 'Vendas Box',
    cantidad: 1,
    fechaAsignacion: '2026-12-20T00:00:00.000Z',
  });
  await adminDb.collection('clientes').doc(memberAId).collection('cargos').doc('cargo_A1').set({
    descripcion: 'Bebida Isotónica',
    monto: 240,
    totalValidado: 100,
    isPaid: false,
    estatus: 'pendiente',
    abonosReportados: [{ id: 'ab_1', monto: 100, estado: 'validado' }],
    createdAt: '2026-12-25T10:00:00.000Z',
  });
  await adminDb.collection('clientes').doc(memberBId).collection('cargos').doc('cargo_B1').set({
    descripcion: 'Cargo de Beta',
    monto: 500,
    totalValidado: 0,
    isPaid: false,
    estatus: 'pendiente',
    createdAt: '2026-12-25T10:00:00.000Z',
  });
  await adminDb.collection('clientes').doc(memberAId).collection('clasesAsignadas').doc('asig_pago_A1').set({
    idClase: 'clase_grupal_1',
    nombre: 'Box Funcional',
    precio: 250,
    paymentMode: 'custom',
    isPaid: false,
    paymentPendingValidation: false,
    abonosReportados: [],
    fechaAsignacion: '2026-12-26T10:00:00.000Z',
    fechaAsignacionString: futureDate,
    estado: 'activa',
  });

  // 1. Auth fail-closed en todas las rutas del Portal (sin cookie + cookie interna eliseos_session)
  await test('Autenticación Portal: sin cookie y con eliseos_session retornan 401 con no-store', async () => {
    const handlers = [
      { fn: createPortalAccesosHandler({ adminDb }), method: 'GET' },
      { fn: createPortalClinicaListHandler({ adminDb }), method: 'GET' },
      { fn: createPortalClinicaByIdHandler({ adminDb }), method: 'GET', query: { id: 'cons_A1' } },
      { fn: createPortalCupoPorFechaHandler({ adminDb }), method: 'GET', query: { fecha: futureDate } },
      { fn: createPortalEstadoDeCuentaHandler({ adminDb }), method: 'GET' },
      { fn: createPortalMiQrHandler({ adminDb }), method: 'GET' },
      { fn: createPortalMiScienceHandler({ adminDb }), method: 'GET' },
      { fn: createPortalPasaporteHandler({ adminDb }), method: 'GET' },
      { fn: createPortalElegirRecompensaHandler({ adminDb }), method: 'POST', body: {} },
      { fn: createPortalProductosHandler({ adminDb }), method: 'GET' },
      { fn: createPortalRegistrarClaseHandler({ adminDb }), method: 'POST', body: {} },
      { fn: createReportarPagoHandler({ adminDb }), method: 'POST', body: {} },
      { fn: createPortalUpdateProfileHandler({ adminDb }), method: 'PATCH', body: {} },
      { fn: createStripeCheckoutSessionHandler({ adminDb }), method: 'POST', body: {} },
      { fn: createStripeReconcileHandler({ adminDb }), method: 'POST' },
      { fn: createStripeVerifySessionHandler({ adminDb }), method: 'GET', query: { session_id: 'cs_1' } },
    ];

    for (const h of handlers) {
      const rNoCookie = createMockRes();
      await h.fn({ method: h.method, headers: {}, query: h.query || {}, body: h.body || {} }, rNoCookie);
      assert.equal(rNoCookie.statusCode, 401);
      assert.ok(String(rNoCookie.headers['cache-control']).includes('no-store'));

      const rAdminCookie = createMockRes();
      await h.fn(
        { method: h.method, headers: { cookie: 'eliseos_session=internal_token' }, query: h.query || {}, body: h.body || {} },
        rAdminCookie
      );
      assert.equal(rAdminCookie.statusCode, 401);
    }
  });

  // 2. accesos, clinica/index, clinica/[id] (propio + IDOR + ID inválido)
  await test('Portal accesos y clínica: acceso propio 200, IDOR cross-member 403 e ID inválido 400', async () => {
    const rAcc = createMockRes();
    await createPortalAccesosHandler({ adminDb })({ method: 'GET', headers: { cookie: cookieA } }, rAcc);
    assert.equal(rAcc.statusCode, 200);
    assert.equal(rAcc.body.accesos.length, 1);
    assert.equal(rAcc.body.accesos[0].id, 'acc_A1');

    const rClin = createMockRes();
    await createPortalClinicaListHandler({ adminDb })({ method: 'GET', headers: { cookie: cookieA } }, rClin);
    assert.equal(rClin.statusCode, 200);
    assert.equal(rClin.body.fichasMedicas.length, 1);
    assert.equal(rClin.body.consultasRapidas.length, 1);
    assert.equal(rClin.body.notasClinicas.length, 1);

    // Propio -> 200
    const rClinOwn = createMockRes();
    await createPortalClinicaByIdHandler({ adminDb })(
      { method: 'GET', headers: { cookie: cookieA }, query: { id: 'cons_A1' } },
      rClinOwn
    );
    assert.equal(rClinOwn.statusCode, 200);
    assert.equal(rClinOwn.body.record.id, 'cons_A1');

    // IDOR ajeno -> 403
    const rClinIdor = createMockRes();
    await createPortalClinicaByIdHandler({ adminDb })(
      { method: 'GET', headers: { cookie: cookieA }, query: { id: 'cons_B1' } },
      rClinIdor
    );
    assert.equal(rClinIdor.statusCode, 403);

    // Path traversal / tipo inválido -> 400
    const rClinBad = createMockRes();
    await createPortalClinicaByIdHandler({ adminDb })(
      { method: 'GET', headers: { cookie: cookieA }, query: { id: '../secret' } },
      rClinBad
    );
    assert.equal(rClinBad.statusCode, 400);
  });

  // 3. estado-de-cuenta, productos, mi-science (oculta clase privada ajena), cupo-por-fecha
  await test('Portal estado-de-cuenta, productos, mi-science y cupo-por-fecha sobre Firestore Emulator', async () => {
    const rEdo = createMockRes();
    await createPortalEstadoDeCuentaHandler({ adminDb })({ method: 'GET', headers: { cookie: cookieA } }, rEdo);
    assert.equal(rEdo.statusCode, 200);
    // Cargo 240 - 100 validado = 140; Clase = 250; Plan 1200 - 200 = 1000 -> total 1390
    assert.equal(rEdo.body.summary.totalPendiente, 1390);
    assert.equal(rEdo.body.planes[0].validityDays, 30);

    const rProd = createMockRes();
    await createPortalProductosHandler({ adminDb })({ method: 'GET', headers: { cookie: cookieA } }, rProd);
    assert.equal(rProd.statusCode, 200);
    assert.equal(rProd.body.misProductos.length, 1);
    assert.equal(rProd.body.misCompras.length, 1);
    assert.equal(rProd.body.misPaquetes.length, 1);

    const rSci = createMockRes();
    await createPortalMiScienceHandler({ adminDb })({ method: 'GET', headers: { cookie: cookieA } }, rSci);
    assert.equal(rSci.statusCode, 200);
    const classIds = rSci.body.clases.map((c) => c.id);
    assert.equal(classIds.includes('clase_grupal_1'), true);
    assert.equal(classIds.includes('clase_privada_B'), false, 'No debe exponer clase privada de Beta');

    const rCupoBad = createMockRes();
    await createPortalCupoPorFechaHandler({ adminDb })(
      { method: 'GET', headers: { cookie: cookieA }, query: { fecha: '2026-99-99' } },
      rCupoBad
    );
    assert.equal(rCupoBad.statusCode, 400);

    const rCupoOk = createMockRes();
    await createPortalCupoPorFechaHandler({ adminDb })(
      { method: 'GET', headers: { cookie: cookieA }, query: { fecha: futureDate } },
      rCupoOk
    );
    assert.equal(rCupoOk.statusCode, 200);
    assert.equal(rCupoOk.body.counts.clase_grupal_1, 1);
  });

  // 4. mi-qr concurrente (exactamente 1 UUID generado y compartido)
  await test('Portal mi-qr: 2 solicitudes concurrentes generan exactamente el mismo qrToken atómicamente', async () => {
    const qrHandler = createPortalMiQrHandler({ adminDb });
    const r1 = createMockRes();
    const r2 = createMockRes();
    await Promise.all([
      qrHandler({ method: 'GET', headers: { cookie: cookieA } }, r1),
      qrHandler({ method: 'GET', headers: { cookie: cookieA } }, r2),
    ]);
    assert.equal(r1.statusCode, 200);
    assert.equal(r2.statusCode, 200);
    assert.ok(r1.body.qrToken);
    assert.equal(r1.body.qrToken, r2.body.qrToken);
  });

  // 5. pasaporte y elegir-recompensa (elegibilidad, opción inválida, campo privilegiado estado)
  await test('Portal pasaporte y elegir-recompensa: crea pasaporte, bloquea inelegibles/manipulados y guarda elección válida', async () => {
    const passHandler = createPortalPasaporteHandler({ adminDb });
    const rewHandler = createPortalElegirRecompensaHandler({ adminDb });

    const rPass = createMockRes();
    await passHandler({ method: 'GET', headers: { cookie: cookieA }, query: { year: '2026' } }, rPass);
    assert.equal(rPass.statusCode, 200);
    assert.equal(rPass.body.passport.userId, memberAId);

    // Intento de forjar estado: 'entregada' -> 403
    const rPriv = createMockRes();
    await rewHandler(
      { method: 'POST', headers: { cookie: cookieA }, body: { tipo: 'mensual', periodo: 'enero', opcionId: 'q1_m_1', estado: 'entregada' } },
      rPriv
    );
    assert.equal(rPriv.statusCode, 403);

    // Sin 4 sellos -> 400
    const rInelig = createMockRes();
    await rewHandler(
      { method: 'POST', headers: { cookie: cookieA }, body: { tipo: 'mensual', periodo: 'enero', opcionId: 'q1_m_1' } },
      rInelig
    );
    assert.equal(rInelig.statusCode, 400);

    // Sembrar los 4 sellos reales de enero desde CONSTANCY_STAMP_TYPES en emulador
    const passportRef = adminDb.collection('pasaportes').doc(`${memberAId}_2026`);
    for (const stampDef of Object.values(CONSTANCY_STAMP_TYPES)) {
      await passportRef.collection('sellos').doc(`enero_${stampDef.id}`).set({
        categoria: 'constancia',
        tipo: stampDef.id,
        periodo: 'enero',
        obtenido: true,
      });
    }

    // Opción inventada -> 400
    const rBadOpt = createMockRes();
    await rewHandler(
      { method: 'POST', headers: { cookie: cookieA }, body: { tipo: 'mensual', periodo: 'enero', opcionId: 'opcion_falsa' } },
      rBadOpt
    );
    assert.equal(rBadOpt.statusCode, 400);

    // Obtener primera opción real de enero desde el pasaporte y elegirla -> 200
    const rPass2 = createMockRes();
    await passHandler({ method: 'GET', headers: { cookie: cookieA }, query: { year: '2026' } }, rPass2);
    const validOptId = rPass2.body.meses[0].recompensaMensual.opciones[0].id;

    const rOkRew = createMockRes();
    await rewHandler(
      { method: 'POST', headers: { cookie: cookieA }, body: { tipo: 'mensual', periodo: 'enero', opcionId: validOptId } },
      rOkRew
    );
    assert.equal(rOkRew.statusCode, 200);
    assert.equal(rOkRew.body.reward.estado, 'solicitada');
  });

  // 6. update-profile: whitelist estricta bloquea Mass Assignment de campos privilegiados
  await test('Portal update-profile: aplica whitelist estricta e ignora isMaster/status/portalAccessEnabled/qrToken/email', async () => {
    const updHandler = createPortalUpdateProfileHandler({ adminDb });

    const rOnlyBad = createMockRes();
    await updHandler(
      { method: 'PATCH', headers: { cookie: cookieA }, body: { isMaster: true, status: 'inactive', email: 'hack@evil.com' } },
      rOnlyBad
    );
    assert.equal(rOnlyBad.statusCode, 400);

    const rMixed = createMockRes();
    await updHandler(
      {
        method: 'PATCH',
        headers: { cookie: cookieA },
        body: { ocupacion: 'Corredor', isMaster: true, qrToken: 'forged', email: 'hack@evil.com' },
      },
      rMixed
    );
    assert.equal(rMixed.statusCode, 200);
    const docA = (await adminDb.collection('clientes').doc(memberAId).get()).data();
    assert.equal(docA.ocupacion, 'Corredor');
    assert.equal(docA.email, 'alpha@demo-eliseos.test');
    assert.equal(docA.isMaster, undefined);
    assert.notEqual(docA.qrToken, 'forged');
  });

  // 7. registrar-clase: bloquea clase privada ajena (403) + concurrencia real sin overbooking
  await test('Portal registrar-clase: bloquea clase privada ajena (403) y serializa reservas concurrentes sin overbooking', async () => {
    const regHandler = createPortalRegistrarClaseHandler({ adminDb });

    // Intento de inscribirse en clase privada de Beta -> 403
    const rPriv = createMockRes();
    await regHandler(
      { method: 'POST', headers: { cookie: cookieA }, body: { classId: 'clase_privada_B', targetDate: futureDate } },
      rPriv
    );
    assert.equal(rPriv.statusCode, 403);

    // Concurrencia: Alpha y Beta intentan reservar simultáneamente el ÚNICO cupo de clase_cupo_1
    const rConc1 = createMockRes();
    const rConc2 = createMockRes();
    await Promise.all([
      regHandler({ method: 'POST', headers: { cookie: cookieA }, body: { classId: 'clase_cupo_1', targetDate: futureDate } }, rConc1),
      regHandler({ method: 'POST', headers: { cookie: cookieB }, body: { classId: 'clase_cupo_1', targetDate: futureDate } }, rConc2),
    ]);
    const statuses = [rConc1.statusCode, rConc2.statusCode].sort();
    assert.deepEqual(statuses, [200, 400]);

    const classSnap = await adminDb.collection('clases').doc('clase_cupo_1').get();
    assert.equal(classSnap.data().participantesActuales, 1);
  });

  // 8. reportar-pago: transacción atómica bloquea sobre-reporte concurrente e IDOR
  await test('Portal reportar-pago: transacción atómica impide sobre-reporte concurrente y Mass Assignment', async () => {
    const repHandler = createReportarPagoHandler({ adminDb });

    // Dos reportes simultáneos de $200 sobre actividad de $250 -> solo 1 pasa (200), el otro falla (400)
    const r1 = createMockRes();
    const r2 = createMockRes();
    await Promise.all([
      repHandler(
        {
          method: 'POST',
          headers: { cookie: cookieA },
          body: {
            assignmentId: 'asig_pago_A1',
            amount: 200,
            evidenceUrl: 'https://storage.googleapis.com/demo/recibo1.jpg',
            isPaid: true,
            status: 'validado',
          },
        },
        r1
      ),
      repHandler(
        {
          method: 'POST',
          headers: { cookie: cookieA },
          body: {
            assignmentId: 'asig_pago_A1',
            amount: 200,
            evidenceUrl: 'https://storage.googleapis.com/demo/recibo2.jpg',
          },
        },
        r2
      ),
    ]);
    assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 400]);
    const asigSnap = await adminDb
      .collection('clientes')
      .doc(memberAId)
      .collection('clasesAsignadas')
      .doc('asig_pago_A1')
      .get();
    assert.equal(asigSnap.data().totalReportado, 200);
    assert.equal(asigSnap.data().isPaid, false);
  });

  // 9. Las 4 APIs de Stripe sobre Firestore Emulator (checkout, verify-session IDOR, webhook firma + idempotencia concurrente, reconcile)
  await test('Stripe 4 APIs: checkout, verify-session (IDOR 403), webhook (firma 400 + concurrencia idempotente) y reconcile', async () => {
    let createdCheckoutSession = null;
    const mockStripe = {
      checkout: {
        sessions: {
          async create(params) {
            createdCheckoutSession = {
              id: 'cs_test_emu_001',
              url: 'https://checkout.stripe.com/pay/cs_test_emu_001',
              payment_status: 'paid',
              status: 'complete',
              amount_total: params.line_items.reduce((s, li) => s + li.price_data.unit_amount, 0),
              currency: 'mxn',
              customer_email: params.customer_email,
              metadata: params.metadata,
            };
            return createdCheckoutSession;
          },
          async retrieve(id) {
            if (id === 'cs_test_emu_001' && createdCheckoutSession) return createdCheckoutSession;
            throw new Error('No such checkout session');
          },
        },
      },
      webhooks: {
        constructEvent(rawBody, sig, secret) {
          if (sig !== `valid_${secret}`) throw new Error('Invalid signature');
          return JSON.parse(rawBody.toString());
        },
      },
    };

    // 9a. create-checkout-session: cargo ajeno (cargo_B1) -> 404
    const checkoutHandler = createStripeCheckoutSessionHandler({ adminDb, stripe: mockStripe });
    const rIdorCheckout = createMockRes();
    await checkoutHandler(
      { method: 'POST', headers: { cookie: cookieA }, body: { mode: 'item', itemId: 'cargo_B1', itemType: 'venta_pos' } },
      rIdorCheckout
    );
    assert.equal(rIdorCheckout.statusCode, 404);

    // 9b. create-checkout-session propio sobre cargo_A1 (saldo pendiente 140 MXN) -> 200
    const rCheckoutOk = createMockRes();
    await checkoutHandler(
      { method: 'POST', headers: { cookie: cookieA }, body: { mode: 'item', itemId: 'cargo_A1', itemType: 'venta_pos' } },
      rCheckoutOk
    );
    assert.equal(rCheckoutOk.statusCode, 200);
    assert.equal(rCheckoutOk.body.sessionId, 'cs_test_emu_001');
    assert.equal(createdCheckoutSession.amount_total, 14000); // 140 MXN en centavos

    // 9c. verify-session: Beta intenta verificar sesión de Alpha -> 403 IDOR
    const verifyHandler = createStripeVerifySessionHandler({ adminDb, stripe: mockStripe });
    const rVerifyIdor = createMockRes();
    await verifyHandler(
      { method: 'GET', headers: { cookie: cookieB }, query: { session_id: 'cs_test_emu_001' } },
      rVerifyIdor
    );
    assert.equal(rVerifyIdor.statusCode, 403);

    // 9d. webhook: firma inválida -> 400
    const webhookHandler = createStripeWebhookHandler({
      adminDb,
      stripe: mockStripe,
      webhookSecret: 'whsec_test',
      getRawBody: async (req) => Buffer.from(JSON.stringify(req.rawEvent)),
    });
    const rBadSig = createMockRes();
    await webhookHandler(
      {
        method: 'POST',
        headers: { 'stripe-signature': 'forged_sig' },
        rawEvent: { type: 'checkout.session.completed', data: { object: createdCheckoutSession } },
      },
      rBadSig
    );
    assert.equal(rBadSig.statusCode, 400);

    // 9e. Concurrencia: verify-session + webhook simultáneos -> idempotente (exactamente 1 abono Stripe)
    const rVerOk = createMockRes();
    const rWhOk = createMockRes();
    await Promise.all([
      verifyHandler({ method: 'GET', headers: { cookie: cookieA }, query: { session_id: 'cs_test_emu_001' } }, rVerOk),
      webhookHandler(
        {
          method: 'POST',
          headers: { 'stripe-signature': 'valid_whsec_test' },
          rawEvent: { type: 'checkout.session.completed', data: { object: createdCheckoutSession } },
        },
        rWhOk
      ),
    ]);
    assert.equal(rVerOk.statusCode, 200);
    assert.equal(rWhOk.statusCode, 200);

    const cargoAfter = (
      await adminDb.collection('clientes').doc(memberAId).collection('cargos').doc('cargo_A1').get()
    ).data();
    assert.equal(cargoAfter.isPaid, true);
    assert.equal(cargoAfter.estatus, 'pagado');
    const stripeAbonos = cargoAfter.abonosReportados.filter((a) => a.id === 'cs_test_emu_001');
    assert.equal(stripeAbonos.length, 1, 'No debe duplicar abonos ante verify-session + webhook concurrentes');

    // 9f. reconcile: ya aplicado -> checked: 0, applied: 0
    const reconcileHandler = createStripeReconcileHandler({ adminDb, stripe: mockStripe });
    const rRec = createMockRes();
    await reconcileHandler({ method: 'POST', headers: { cookie: cookieA } }, rRec);
    assert.equal(rRec.statusCode, 200);
    assert.equal(rRec.body.applied, 0);
  });

  // 10. Sesión revocada + manejo limpio de errores de Firestore
  await test('Revocación de sesión y manejo limpio de errores Firestore (500 sin fuga de stack)', async () => {
    await revokeAllPortalSessionsForUser(memberAId, 'emu_revoke_test', adminDb);
    const rRevoked = createMockRes();
    await createPortalAccesosHandler({ adminDb })({ method: 'GET', headers: { cookie: cookieA } }, rRevoked);
    assert.equal(rRevoked.statusCode, 401);
    assert.ok(String(rRevoked.headers['set-cookie']).includes('Max-Age=0'));

    // Error simulado de Firestore -> 500 limpio
    const brokenDb = {
      collection() {
        throw new Error('SENSITIVE_INTERNAL_DB_FAILURE');
      },
    };
    const rErr = createMockRes();
    await createPortalAccesosHandler({
      adminDb: brokenDb,
      requirePortalSession: async () => ({ userId: memberAId, collectionName: 'clientes' }),
    })({ method: 'GET', headers: {} }, rErr);
    assert.equal(rErr.statusCode, 500);
    assert.equal(JSON.stringify(rErr.body).includes('SENSITIVE_INTERNAL_DB_FAILURE'), false);
  });
} finally {
  await testEnv.cleanup();
}

console.log(`\nResultado Emulador Fase 2A: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
