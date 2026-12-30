/**
 * Suite real de integración y concurrencia sobre Firebase Emulator Suite (`demo-eliseos-test`)
 * para FASE 2B — Migración y endurecimiento de las 24 APIs administrativas (Ola 2B).
 *
 * Ejecutar SIEMPRE a través de:
 *   node scripts/testing/run-phase2a-emulator.mjs "node scripts/testing/test-phase2b-emulator.mjs"
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assertEmulatorSafeEnv, EMULATOR_PROJECT_ID } from '../../lib/server/emulatorPreflight.js';

const preflight = assertEmulatorSafeEnv(process.env);
assert.equal(preflight.projectId, EMULATOR_PROJECT_ID);

const { adminDb } = await import('../../src/core/firebase/admin.js');
const { createValidarCargoAbonoHandler } = await import('../../src/pages/api/admin/cargos/validar-abono.js');
const { createValidarClaseAbonoHandler } = await import('../../src/pages/api/admin/clases/validar-abono.js');
const { createAgendarEspecificaHandler } = await import('../../src/pages/api/admin/clases/agendar-especifica.js');
const { createMarcarAsistenciaHandler } = await import('../../src/pages/api/admin/clases/marcar-asistencia.js');
const { createClasesIndexHandler } = await import('../../src/pages/api/clases/index.js');
const { createClaseUsuariosHandler } = await import('../../src/pages/api/clases/[id]/usuarios.js');
const { createClaseUsuarioDeleteHandler } = await import('../../src/pages/api/clases/[id]/usuarios/[assignmentId].js');
const { createClientesIndexHandler } = await import('../../src/pages/api/clientes/index.js');
const { createConsultaRapidaHandler } = await import('../../src/pages/api/clientes/[id]/consulta-rapida.js');
const { createNotasClinicasHandler } = await import('../../src/pages/api/clientes/[id]/notas-clinicas.js');
const { createClientePaquetesHandler } = await import('../../src/pages/api/clientes/[id]/paquetes.js');
const { createClientePaqueteUpdateHandler } = await import('../../src/pages/api/clientes/[id]/paquetes/[packageId].js');
const { createClienteProductosHandler } = await import('../../src/pages/api/clientes/[id]/productos.js');
const { createPaquetesIndexHandler } = await import('../../src/pages/api/paquetes.js');
const { createPaqueteUsuariosHandler } = await import('../../src/pages/api/paquetes/[id]/usuarios.js');
const { createPaqueteUsuarioDeleteHandler } = await import('../../src/pages/api/paquetes/[id]/usuarios/[assignmentId].js');
const { createUsuarioQrLookupHandler } = await import('../../src/pages/api/admin/usuario-qr/[token].js');
const { createQrPasaporteResumenHandler } = await import('../../src/pages/api/admin/usuario-qr/[token]/pasaporte-resumen.js');
const { createRegistrarAccesoHandler } = await import('../../src/pages/api/admin/usuario-qr/[token]/registrar-acceso.js');
const { createAdminPasaporteIndexHandler } = await import('../../src/pages/api/admin/pasaporte/[userId]/index.js');
const { createAdminPasaporteComposicionHandler } = await import('../../src/pages/api/admin/pasaporte/[userId]/composicion.js');
const { createAdminPasaporteFotoHandler } = await import('../../src/pages/api/admin/pasaporte/[userId]/foto.js');
const { createAdminPasaporteMarcarEntregaHandler } = await import('../../src/pages/api/admin/pasaporte/[userId]/recompensa/marcar-entrega.js');
const { createAdminPasaporteSelloHandler } = await import('../../src/pages/api/admin/pasaporte/[userId]/sello.js');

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
    end(payload) {
      this.body = payload;
      return this;
    },
  };
}

const MASTER_ACTOR = {
  uid: 'emu_master_uid',
  email: 'master-emu@eliseos-test.mx',
  nombre: 'Master Emulador',
  rol: 'master',
  isMaster: true,
  permissions: {},
};

const STAFF_NO_PERMS = {
  uid: 'emu_staff_empty',
  email: 'staff-empty@eliseos-test.mx',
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

function makeStrictAnyPermChecker(actor) {
  return async (_req, res, perms) => {
    if (!actor) {
      res.status(401).json({ error: 'No autenticado' });
      return null;
    }
    if (actor.isMaster || perms.some((p) => actor.permissions?.[p] === true)) return actor;
    res.status(403).json({ error: 'Sin permisos' });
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

const WAVE_2B_API_FILES = [
  'src/pages/api/admin/cargos/validar-abono.js',
  'src/pages/api/admin/clases/validar-abono.js',
  'src/pages/api/admin/clases/agendar-especifica.js',
  'src/pages/api/admin/clases/marcar-asistencia.js',
  'src/pages/api/clases/index.js',
  'src/pages/api/clases/[id]/usuarios.js',
  'src/pages/api/clases/[id]/usuarios/[assignmentId].js',
  'src/pages/api/clientes/index.js',
  'src/pages/api/clientes/[id]/consulta-rapida.js',
  'src/pages/api/clientes/[id]/notas-clinicas.js',
  'src/pages/api/clientes/[id]/paquetes.js',
  'src/pages/api/clientes/[id]/paquetes/[packageId].js',
  'src/pages/api/clientes/[id]/productos.js',
  'src/pages/api/paquetes.js',
  'src/pages/api/paquetes/[id]/usuarios.js',
  'src/pages/api/paquetes/[id]/usuarios/[assignmentId].js',
  'src/pages/api/admin/usuario-qr/[token].js',
  'src/pages/api/admin/usuario-qr/[token]/pasaporte-resumen.js',
  'src/pages/api/admin/usuario-qr/[token]/registrar-acceso.js',
  'src/pages/api/admin/pasaporte/[userId]/index.js',
  'src/pages/api/admin/pasaporte/[userId]/composicion.js',
  'src/pages/api/admin/pasaporte/[userId]/foto.js',
  'src/pages/api/admin/pasaporte/[userId]/recompensa/marcar-entrega.js',
  'src/pages/api/admin/pasaporte/[userId]/sello.js',
];

console.log('\n=== Suite Real en Firebase Emulator — FASE 2B (24 APIs Administrativas) ===\n');

// 1. Grafo estático transitivo (con resolución completa de aliases jsconfig.json)
await test('Grafo estático transitivo: 0 de las 24 APIs de Ola 2B importan Firebase Client SDK directa o transitivamente', () => {
  const root = process.cwd();
  const forbiddenPackages = new Set(['firebase/firestore', 'firebase/auth', 'firebase/storage', 'firebase/app']);
  const forbiddenLocal = new Set(['lib/firebase.js', 'src/lib/firebase.js', 'src/core/firebase/config.js']);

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

  const hits = [];
  for (const rel of WAVE_2B_API_FILES) {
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
  assert.deepEqual(hits, [], `Dependencias Client SDK residuales: ${hits.join(', ')}`);
});

// 2. Auth fail-closed (401 sin cookie / cookie portal) y RBAC (403 sin permiso) en las 24 APIs
await test('Auth y RBAC fail-closed: las 24 APIs rechazan anónimos (401), cookie de portal (401) y staff sin permiso (403) con no-store', async () => {
  const routes = [
    { name: 'cargos/validar-abono', fn: createValidarCargoAbonoHandler, method: 'POST', query: {}, body: {} },
    { name: 'clases/validar-abono', fn: createValidarClaseAbonoHandler, method: 'POST', query: {}, body: {} },
    { name: 'clases/agendar-especifica', fn: createAgendarEspecificaHandler, method: 'POST', query: {}, body: {} },
    { name: 'clases/marcar-asistencia', fn: createMarcarAsistenciaHandler, method: 'POST', query: {}, body: {} },
    { name: 'clases/index', fn: createClasesIndexHandler, method: 'GET', query: {}, body: {} },
    { name: 'clases/[id]/usuarios', fn: createClaseUsuariosHandler, method: 'GET', query: { id: 'c1' }, body: {} },
    { name: 'clases/[id]/usuarios/[assignmentId]', fn: createClaseUsuarioDeleteHandler, method: 'DELETE', query: { id: 'c1', assignmentId: 'a1' }, body: {} },
    { name: 'clientes/index', fn: createClientesIndexHandler, method: 'GET', query: {}, body: {} },
    { name: 'clientes/[id]/consulta-rapida', fn: createConsultaRapidaHandler, method: 'GET', query: { id: 'u1' }, body: {} },
    { name: 'clientes/[id]/notas-clinicas', fn: createNotasClinicasHandler, method: 'GET', query: { id: 'u1' }, body: {} },
    { name: 'clientes/[id]/paquetes', fn: createClientePaquetesHandler, method: 'GET', query: { id: 'u1' }, body: {} },
    { name: 'clientes/[id]/paquetes/[packageId]', fn: createClientePaqueteUpdateHandler, method: 'PUT', query: { id: 'u1', packageId: 'p1' }, body: {} },
    { name: 'clientes/[id]/productos', fn: createClienteProductosHandler, method: 'GET', query: { id: 'u1' }, body: {} },
    { name: 'paquetes', fn: createPaquetesIndexHandler, method: 'GET', query: {}, body: {} },
    { name: 'paquetes/[id]/usuarios', fn: createPaqueteUsuariosHandler, method: 'GET', query: { id: 'p1' }, body: {} },
    { name: 'paquetes/[id]/usuarios/[assignmentId]', fn: createPaqueteUsuarioDeleteHandler, method: 'DELETE', query: { id: 'p1', assignmentId: 'a1' }, body: {} },
    { name: 'usuario-qr/[token]', fn: createUsuarioQrLookupHandler, method: 'GET', query: { token: 'qr1' }, body: {} },
    { name: 'usuario-qr/[token]/pasaporte-resumen', fn: createQrPasaporteResumenHandler, method: 'GET', query: { token: 'qr1' }, body: {} },
    { name: 'usuario-qr/[token]/registrar-acceso', fn: createRegistrarAccesoHandler, method: 'POST', query: { token: 'qr1' }, body: {} },
    { name: 'pasaporte/[userId]/index', fn: createAdminPasaporteIndexHandler, method: 'GET', query: { userId: 'u1' }, body: {} },
    { name: 'pasaporte/[userId]/composicion', fn: createAdminPasaporteComposicionHandler, method: 'POST', query: { userId: 'u1' }, body: {} },
    { name: 'pasaporte/[userId]/foto', fn: createAdminPasaporteFotoHandler, method: 'POST', query: { userId: 'u1' }, body: {} },
    { name: 'pasaporte/[userId]/recompensa/marcar-entrega', fn: createAdminPasaporteMarcarEntregaHandler, method: 'POST', query: { userId: 'u1' }, body: {} },
    { name: 'pasaporte/[userId]/sello', fn: createAdminPasaporteSelloHandler, method: 'POST', query: { userId: 'u1' }, body: {} },
  ];

  assert.equal(routes.length, 24);

  for (const r of routes) {
    // 1) Sin sesión (requirePermission real de servidor) -> 401
    const realHandler = r.fn({ adminDb });
    const resAnon = createMockRes();
    await realHandler({ method: r.method, headers: {}, query: r.query, body: r.body }, resAnon);
    assert.equal(resAnon.statusCode, 401, `${r.name} debe responder 401 sin cookie`);
    assert.ok(String(resAnon.headers['cache-control'] || '').includes('no-store'), `${r.name} debe enviar no-store`);

    // 2) Cookie de portal (no interna) -> 401
    const resPortal = createMockRes();
    await realHandler(
      { method: r.method, headers: { cookie: 'portal-user-session=fake-portal-token' }, query: r.query, body: r.body },
      resPortal
    );
    assert.equal(resPortal.statusCode, 401, `${r.name} debe rechazar cookie de portal con 401`);

    // 3) Staff autenticado sin permiso -> 403
    const noPermHandler = r.fn({
      adminDb,
      requirePermission: makeStrictPermChecker(STAFF_NO_PERMS),
      requireAnyPermission: makeStrictAnyPermChecker(STAFF_NO_PERMS),
    });
    const resForbidden = createMockRes();
    await noPermHandler({ method: r.method, headers: {}, query: r.query, body: r.body }, resForbidden);
    assert.equal(resForbidden.statusCode, 403, `${r.name} debe responder 403 sin permiso`);
  }
});

// 3. Cargos y Clases validar-abono: concurrencia real, idempotencia, conflictos 409 y auditoría
await test('Cargos y Clases validar-abono: concurrencia real sin doble conteo, idempotencia, 409 en transición conflictiva y 404 inexistente', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('clientes').doc('cli_abono').set({ nombre: 'Carlos', apellidoPaterno: 'Pago' });
  await adminDb.collection('clientes').doc('cli_abono').collection('cargos').doc('cargo_1').set({
    monto: 240,
    montoPagado: 0,
    estatus: 'pendiente',
    isPaid: false,
    totalValidado: 0,
    totalReportado: 100,
    abonosReportados: [{ id: 'ab_1', monto: 100, estado: 'pendiente' }],
  });
  await adminDb.collection('clientes').doc('cli_abono').collection('cargos').doc('cargo_cancel').set({
    monto: 200,
    estatus: 'cancelado',
    abonosReportados: [{ id: 'ab_c', monto: 50, estado: 'pendiente' }],
  });
  await adminDb.collection('clases').doc('clase_abono').set({ nombre: 'Box', precio: 150 });
  await adminDb.collection('clientes').doc('cli_abono').collection('clasesAsignadas').doc('asig_abono').set({
    idClase: 'clase_abono',
    totalValidado: 0,
    totalReportado: 150,
    abonosReportados: [{ id: 'ab_cl_1', monto: 150, estado: 'pendiente' }],
  });

  const cargoHandler = createValidarCargoAbonoHandler({
    adminDb,
    requirePermission: makeStrictPermChecker(MASTER_ACTOR),
  });

  // Concurrencia: 2 validaciones simultáneas sobre el mismo abono -> totalValidado === 100 (NO 200)
  const rC1 = createMockRes();
  const rC2 = createMockRes();
  await Promise.all([
    cargoHandler(
      { method: 'POST', body: { userId: 'cli_abono', userType: 'cliente', cargoId: 'cargo_1', abonoId: 'ab_1', action: 'validate' } },
      rC1
    ),
    cargoHandler(
      { method: 'POST', body: { userId: 'cli_abono', userType: 'cliente', cargoId: 'cargo_1', abonoId: 'ab_1', action: 'validate' } },
      rC2
    ),
  ]);
  assert.equal(rC1.statusCode, 200);
  assert.equal(rC2.statusCode, 200);
  const cargoSnap = await adminDb.collection('clientes').doc('cli_abono').collection('cargos').doc('cargo_1').get();
  assert.equal(cargoSnap.data().totalValidado, 100);
  assert.equal(cargoSnap.data().estatus, 'parcial');
  assert.equal(cargoSnap.data().isPaid, false);
  assert.equal(cargoSnap.data().abonosReportados[0].validadoPorUid, MASTER_ACTOR.uid);

  // Rechazar un abono YA validado -> 409
  const rRejAfterVal = createMockRes();
  await cargoHandler(
    { method: 'POST', body: { userId: 'cli_abono', userType: 'cliente', cargoId: 'cargo_1', abonoId: 'ab_1', action: 'reject', reason: 'error' } },
    rRejAfterVal
  );
  assert.equal(rRejAfterVal.statusCode, 409);

  // Cargo cancelado -> 409
  const rCancel = createMockRes();
  await cargoHandler(
    { method: 'POST', body: { userId: 'cli_abono', userType: 'cliente', cargoId: 'cargo_cancel', abonoId: 'ab_c', action: 'validate' } },
    rCancel
  );
  assert.equal(rCancel.statusCode, 409);

  // Abono inexistente -> 404
  const rMissing = createMockRes();
  await cargoHandler(
    { method: 'POST', body: { userId: 'cli_abono', userType: 'cliente', cargoId: 'cargo_1', abonoId: 'no_existe', action: 'validate' } },
    rMissing
  );
  assert.equal(rMissing.statusCode, 404);

  // Clases validar-abono: concurrencia + fallback de precio desde clases/{idClase}
  const claseHandler = createValidarClaseAbonoHandler({
    adminDb,
    requirePermission: makeStrictPermChecker(MASTER_ACTOR),
  });
  const rCl1 = createMockRes();
  const rCl2 = createMockRes();
  await Promise.all([
    claseHandler(
      { method: 'POST', body: { userId: 'cli_abono', userType: 'cliente', assignmentId: 'asig_abono', abonoId: 'ab_cl_1', action: 'validate' } },
      rCl1
    ),
    claseHandler(
      { method: 'POST', body: { userId: 'cli_abono', userType: 'cliente', assignmentId: 'asig_abono', abonoId: 'ab_cl_1', action: 'validate' } },
      rCl2
    ),
  ]);
  assert.equal(rCl1.statusCode, 200);
  assert.equal(rCl2.statusCode, 200);
  const asigSnap = await adminDb.collection('clientes').doc('cli_abono').collection('clasesAsignadas').doc('asig_abono').get();
  assert.equal(asigSnap.data().totalValidado, 150);
  assert.equal(asigSnap.data().isPaid, true);

  // Rechazar tras validar -> 409
  const rClRej = createMockRes();
  await claseHandler(
    { method: 'POST', body: { userId: 'cli_abono', userType: 'cliente', assignmentId: 'asig_abono', abonoId: 'ab_cl_1', action: 'reject' } },
    rClRej
  );
  assert.equal(rClRej.statusCode, 409);
});

// 4. Clases: agendar-especifica concurrencia en última sesión de paquete + mass assignment
await test('Clases agendar-especifica: concurrencia real en última sesión de paquete (1x 200, 1x 400, 0 huérfanos) y allowlist estricta', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('clientes').doc('cli_sched').set({ nombre: 'Ana', apellidoPaterno: 'Sched' });
  await adminDb.collection('clientes').doc('cli_sched').collection('paquetesAsignados').doc('pkg_1sess').set({
    idPaquete: 'pkg_cat_1',
    nombre: 'Paquete 1 Sesión',
    numeroServicios: 1,
    sessionsTaken: [],
    activo: true,
    status: 'active',
  });

  const handler = createAgendarEspecificaHandler({
    adminDb,
    requirePermission: makeStrictPermChecker(MASTER_ACTOR),
  });

  const payload = {
    userId: 'cli_sched',
    userType: 'cliente',
    sessionData: {
      tipo: 'sesion',
      nombre: 'Fisioterapia',
      instructor: 'Coach A',
      fechaEspecifica: '2026-12-30',
      horaEspecifica: '10:00',
      paymentMode: 'package',
      packageId: 'pkg_1sess',
      precio: 0,
      status: 'completada',
      participantesActuales: 99,
      clienteAsignado: 'otro_cliente_hack',
      isMaster: true,
    },
  };

  const r1 = createMockRes();
  const r2 = createMockRes();
  await Promise.all([
    handler({ method: 'POST', body: payload }, r1),
    handler({ method: 'POST', body: payload }, r2),
  ]);

  const codes = [r1.statusCode, r2.statusCode].sort();
  assert.deepEqual(codes, [200, 400]);

  const clasesSnap = await adminDb.collection('clases').get();
  assert.equal(clasesSnap.size, 1, 'Debe crearse exactamente 1 clase (cero huérfanos)');
  const createdClass = clasesSnap.docs[0].data();
  assert.equal(createdClass.status, 'programada');
  assert.equal(createdClass.participantesActuales, 1);
  assert.equal(createdClass.clienteAsignado, 'cli_sched');
  assert.equal(createdClass.isMaster, undefined);

  const pkgSnap = await adminDb.collection('clientes').doc('cli_sched').collection('paquetesAsignados').doc('pkg_1sess').get();
  assert.equal(pkgSnap.data().sessionsTaken.length, 1);
});

// 5. Clases: index GET/POST, usuarios GET/POST concurrencia de cupo + DELETE doble concurrente + marcar-asistencia
await test('Clases index, usuarios (POST cupo concurrente + DELETE concurrente) y marcar-asistencia en Emulador', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('clientes').doc('u_c1').set({ nombre: 'Uno', apellidoPaterno: 'Test', email: 'u1@test.mx' });
  await adminDb.collection('clientes').doc('u_c2').set({ nombre: 'Dos', apellidoPaterno: 'Test', email: 'u2@test.mx' });

  const clasesIndex = createClasesIndexHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rCreate = createMockRes();
  await clasesIndex(
    {
      method: 'POST',
      body: {
        nombre: 'CrossFit Cupo 1',
        tipo: 'grupal',
        instructor: 'Coach X',
        fechaHora: '2026-12-30T09:00:00Z',
        maxParticipantes: 1,
        status: 'cancelada',
        isMaster: true,
      },
    },
    rCreate
  );
  assert.equal(rCreate.statusCode, 201);
  const classId = rCreate.body.data.classId;
  assert.equal(rCreate.body.data.class.status, 'programada');
  assert.equal(rCreate.body.data.class.isMaster, undefined);

  // GET /api/clases
  const rList = createMockRes();
  await clasesIndex({ method: 'GET', query: { tipo: 'grupal' } }, rList);
  assert.equal(rList.statusCode, 200);
  assert.equal(rList.body.data.length, 1);

  // Concurrencia en POST /api/clases/[id]/usuarios con maxParticipantes: 1
  const usuariosHandler = createClaseUsuariosHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rJoin1 = createMockRes();
  const rJoin2 = createMockRes();
  await Promise.all([
    usuariosHandler(
      { method: 'POST', query: { id: classId }, body: { usuarios: [{ userId: 'u_c1', userType: 'cliente' }] } },
      rJoin1
    ),
    usuariosHandler(
      { method: 'POST', query: { id: classId }, body: { usuarios: [{ userId: 'u_c2', userType: 'cliente' }] } },
      rJoin2
    ),
  ]);
  assert.deepEqual([rJoin1.statusCode, rJoin2.statusCode].sort(), [200, 400]);

  const classDoc = await adminDb.collection('clases').doc(classId).get();
  assert.equal(classDoc.data().participantesActuales, 1);

  const winnerRes = rJoin1.statusCode === 200 ? rJoin1 : rJoin2;
  const winnerUserId = winnerRes.body.data.added[0].userId;
  const winnerAssignmentId = winnerRes.body.data.added[0].assignmentId;

  // Marcar asistencia sobre la asignación ganadora
  const asistenciaHandler = createMarcarAsistenciaHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rAsist = createMockRes();
  await asistenciaHandler(
    { method: 'POST', body: { userId: winnerUserId, assignmentId: winnerAssignmentId, status: 'asistida', collectionName: 'clientes' } },
    rAsist
  );
  assert.equal(rAsist.statusCode, 200);

  // GET /api/clases/[id]/usuarios
  const rGetPart = createMockRes();
  await usuariosHandler({ method: 'GET', query: { id: classId, page: '1', limit: '10' } }, rGetPart);
  assert.equal(rGetPart.statusCode, 200);
  assert.equal(rGetPart.body.data.users.length, 1);

  // Doble DELETE concurrente -> 1x 200, 1x 404, participantesActuales === 0
  const delHandler = createClaseUsuarioDeleteHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rDel1 = createMockRes();
  const rDel2 = createMockRes();
  await Promise.all([
    delHandler({ method: 'DELETE', query: { id: classId, assignmentId: winnerAssignmentId } }, rDel1),
    delHandler({ method: 'DELETE', query: { id: classId, assignmentId: winnerAssignmentId } }, rDel2),
  ]);
  assert.deepEqual([rDel1.statusCode, rDel2.statusCode].sort(), [200, 404]);

  const classAfterDel = await adminDb.collection('clases').doc(classId).get();
  assert.equal(classAfterDel.data().participantesActuales, 0);
});

// 6. Clientes: index (PHI), consulta-rapida (IDOR + 404), notas-clinicas, paquetes (405 + PUT allowlist), productos
await test('Clientes (6 APIs): aislamiento PHI, IDOR consulta-rapida, notas-clinicas, paquetes (405/PUT validaciones) y productos', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('clientes').doc('cli_1').set({ nombre: 'Sofía', apellidoPaterno: 'Sol', email: 'sofia@test.mx' });
  await adminDb.collection('clientes').doc('cli_2').set({ nombre: 'Mateo', apellidoPaterno: 'Luna', email: 'mateo@test.mx' });
  await adminDb.collection('consultas').doc('cons_1').set({
    clienteId: 'cli_1',
    answers: { diagnosticoMedico: 'PHI Secreto' },
    updatedAt: new Date(),
  });
  await adminDb.collection('clientes').doc('cli_1').collection('notasClinicas').doc('nota_1').set({
    subjetivo: 'Dolor rodilla',
    fecha: new Date('2026-12-20T12:00:00Z'),
  });
  await adminDb.collection('clientes').doc('cli_1').collection('paquetesAsignados').doc('paq_asig_1').set({
    idPaquete: 'pkg_1',
    nombre: 'Mensualidad',
    precioOriginal: 1000,
    precioFinal: 1000,
    fechaAsignacion: new Date('2026-12-01T12:00:00Z'),
  });
  await adminDb.collection('clientes').doc('cli_1').collection('productosAsignados').doc('prod_1').set({
    nombre: 'Proteína',
    fechaAsignacion: new Date('2026-12-05T12:00:00Z'),
  });

  // clientes/index: sin permiso clínico -> omite ultimaConsulta
  const nonClinActor = { uid: 'recep_1', isMaster: false, permissions: { 'clientes.view': true } };
  const clientesNoClin = createClientesIndexHandler({
    adminDb,
    requireAnyPermission: makeStrictAnyPermChecker(nonClinActor),
  });
  const rCliNoClin = createMockRes();
  await clientesNoClin({ method: 'GET', query: {} }, rCliNoClin);
  assert.equal(rCliNoClin.statusCode, 200);
  const sofiaNoClin = rCliNoClin.body.data.find((c) => c.id === 'cli_1');
  assert.equal(sofiaNoClin.ultimaConsulta, undefined);

  // clientes/index: con permiso clínico -> incluye ultimaConsulta
  const clientesMaster = createClientesIndexHandler({
    adminDb,
    requireAnyPermission: makeStrictAnyPermChecker(MASTER_ACTOR),
    requirePermission: makeStrictPermChecker(MASTER_ACTOR),
  });
  const rCliMaster = createMockRes();
  await clientesMaster({ method: 'GET', query: {} }, rCliMaster);
  const sofiaMaster = rCliMaster.body.data.find((c) => c.id === 'cli_1');
  assert.equal(sofiaMaster.ultimaConsulta.diagnostico, 'PHI Secreto');

  // consulta-rapida: POST a cliente inexistente -> 404; POST válido -> 201; PUT cross-cliente -> 403
  const crHandler = createConsultaRapidaHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rCr404 = createMockRes();
  await crHandler({ method: 'POST', query: { id: 'no_existe' }, body: { fechaEvaluacion: '2026-12-29' } }, rCr404);
  assert.equal(rCr404.statusCode, 404);

  const rCrOk = createMockRes();
  await crHandler({ method: 'POST', query: { id: 'cli_1' }, body: { fechaEvaluacion: '2026-12-29', diagnosticoMedico: 'OK' } }, rCrOk);
  assert.equal(rCrOk.statusCode, 201);
  const consultaId = rCrOk.body.consultaId;

  const rCrIdor = createMockRes();
  await crHandler({ method: 'PUT', query: { id: 'cli_2' }, body: { consultaId, diagnosticoMedico: 'Hack' } }, rCrIdor);
  assert.equal(rCrIdor.statusCode, 403);

  // notas-clinicas
  const notasHandler = createNotasClinicasHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rNotas = createMockRes();
  await notasHandler({ method: 'GET', query: { id: 'cli_1' } }, rNotas);
  assert.equal(rNotas.statusCode, 200);
  assert.equal(rNotas.body.notas.length, 1);

  // clientes/[id]/paquetes: POST -> 405, GET -> 200
  const cliPaqHandler = createClientePaquetesHandler({ adminDb, requireAnyPermission: makeStrictAnyPermChecker(MASTER_ACTOR) });
  const rPaq405 = createMockRes();
  await cliPaqHandler({ method: 'POST', query: { id: 'cli_1' } }, rPaq405);
  assert.equal(rPaq405.statusCode, 405);
  const rPaqGet = createMockRes();
  await cliPaqHandler({ method: 'GET', query: { id: 'cli_1' } }, rPaqGet);
  assert.equal(rPaqGet.statusCode, 200);
  assert.equal(rPaqGet.body.packages.length, 1);

  // clientes/[id]/paquetes/[packageId]: bloquea campos privilegiados, descuento > 100%, fecha inválida, y permite 20%
  const cliPaqPut = createClientePaqueteUpdateHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rPriv = createMockRes();
  await cliPaqPut({ method: 'PUT', query: { id: 'cli_1', packageId: 'paq_asig_1' }, body: { montoPagado: 9999 } }, rPriv);
  assert.equal(rPriv.statusCode, 400);

  const rBadDisc = createMockRes();
  await cliPaqPut({ method: 'PUT', query: { id: 'cli_1', packageId: 'paq_asig_1' }, body: { descuento: 150 } }, rBadDisc);
  assert.equal(rBadDisc.statusCode, 400);

  const rBadDate = createMockRes();
  await cliPaqPut({ method: 'PUT', query: { id: 'cli_1', packageId: 'paq_asig_1' }, body: { fechaAsignacion: 'not-a-date' } }, rBadDate);
  assert.equal(rBadDate.statusCode, 400);

  const rGoodPut = createMockRes();
  await cliPaqPut({ method: 'PUT', query: { id: 'cli_1', packageId: 'paq_asig_1' }, body: { descuento: 20, fechaAsignacion: '2026-12-15' } }, rGoodPut);
  assert.equal(rGoodPut.statusCode, 200);
  const paqUpdated = await adminDb.collection('clientes').doc('cli_1').collection('paquetesAsignados').doc('paq_asig_1').get();
  assert.equal(paqUpdated.data().precioFinal, 800);

  // clientes/[id]/productos
  const prodHandler = createClienteProductosHandler({ adminDb, requireAnyPermission: makeStrictAnyPermChecker(MASTER_ACTOR) });
  const rProd = createMockRes();
  await prodHandler({ method: 'GET', query: { id: 'cli_1' } }, rProd);
  assert.equal(rProd.statusCode, 200);
  assert.equal(rProd.body.productos.length, 1);
});

// 7. Paquetes (3 APIs): catálogo, usuarios paginados y doble DELETE concurrente
await test('Paquetes (3 APIs): listado, usuarios paginados y doble DELETE concurrente (200 + 404)', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('packages').doc('pkg_cat').set({ name: 'Plan Pro', price: 1500, tipo: 'grupal' });
  await adminDb.collection('clientes').doc('cli_p1').set({ nombre: 'Luis', apellidoPaterno: 'Pérez', email: 'luis@test.mx' });
  await adminDb.collection('clientes').doc('cli_p1').collection('paquetesAsignados').doc('asig_p1').set({
    idPaquete: 'pkg_cat',
    precioOriginal: 1500,
    precioFinal: 1500,
    fechaAsignacion: new Date('2026-12-10T12:00:00Z'),
  });

  const pkgIndex = createPaquetesIndexHandler({ adminDb, requireAnyPermission: makeStrictAnyPermChecker(MASTER_ACTOR) });
  const rAll = createMockRes();
  await pkgIndex({ method: 'GET', query: {} }, rAll);
  assert.equal(rAll.statusCode, 200);
  assert.equal(rAll.body.packages.length, 1);

  const pkgUsers = createPaqueteUsuariosHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rUsers = createMockRes();
  await pkgUsers({ method: 'GET', query: { id: 'pkg_cat', page: '1', limit: '10' } }, rUsers);
  assert.equal(rUsers.statusCode, 200);
  assert.equal(rUsers.body.data.users.length, 1);

  // DELETE con packageId incorrecto -> 404
  const pkgDel = createPaqueteUsuarioDeleteHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rWrongPkg = createMockRes();
  await pkgDel({ method: 'DELETE', query: { id: 'otro_pkg', assignmentId: 'asig_p1' } }, rWrongPkg);
  assert.equal(rWrongPkg.statusCode, 404);

  // Doble DELETE concurrente -> 1x 200, 1x 404
  const rD1 = createMockRes();
  const rD2 = createMockRes();
  await Promise.all([
    pkgDel({ method: 'DELETE', query: { id: 'pkg_cat', assignmentId: 'asig_p1' } }, rD1),
    pkgDel({ method: 'DELETE', query: { id: 'pkg_cat', assignmentId: 'asig_p1' } }, rD2),
  ]);
  assert.deepEqual([rD1.statusCode, rD2.statusCode].sort(), [200, 404]);
});

// 8. QR y Accesos (3 APIs): lookup, pasaporte-resumen y registrar-acceso (anti-spoofing + doble escaneo concurrente)
await test('QR y Accesos (3 APIs): ignora registradoPor falsificado y bloquea doble escaneo concurrente (1x 201, 1x 409)', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('clientes').doc('cli_qr').set({
    nombre: 'Valeria',
    apellidoPaterno: 'QR',
    email: 'val@test.mx',
    qrToken: 'qr-token-unico-123',
    status: 'active',
    activo: true,
  });

  const lookup = createUsuarioQrLookupHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rLook = createMockRes();
  await lookup({ method: 'GET', query: { token: 'qr-token-unico-123' } }, rLook);
  assert.equal(rLook.statusCode, 200);
  assert.equal(rLook.body.ok, true);

  const resumen = createQrPasaporteResumenHandler({ adminDb, requireAnyPermission: makeStrictAnyPermChecker(MASTER_ACTOR) });
  const rRes = createMockRes();
  await resumen({ method: 'GET', query: { token: 'qr-token-unico-123', year: '2026' } }, rRes);
  assert.equal(rRes.statusCode, 200);
  assert.equal(rRes.body.userId, 'cli_qr');

  const regAcceso = createRegistrarAccesoHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rA1 = createMockRes();
  const rA2 = createMockRes();
  await Promise.all([
    regAcceso({ method: 'POST', query: { token: 'qr-token-unico-123' }, body: { registradoPor: 'Impostor Spoofed' } }, rA1),
    regAcceso({ method: 'POST', query: { token: 'qr-token-unico-123' }, body: { registradoPor: 'Impostor Spoofed' } }, rA2),
  ]);
  assert.deepEqual([rA1.statusCode, rA2.statusCode].sort(), [201, 409]);

  const accesosSnap = await adminDb.collection('accesos').where('userId', '==', 'cli_qr').get();
  assert.equal(accesosSnap.size, 1, 'Solo debe registrarse 1 acceso ante doble escaneo concurrente');
  assert.equal(accesosSnap.docs[0].data().registradoPor, MASTER_ACTOR.nombre);
  assert.equal(accesosSnap.docs[0].data().registradoPorUid, MASTER_ACTOR.uid);
});

// 9. Pasaporte Admin (5 APIs): index, sello concurrente + revoke, composicion, foto URL check, marcar-entrega idempotente
await test('Pasaporte Admin (5 APIs): concurrencia en sellos, validación biométrica, bloqueo URL javascript: e idempotencia en entrega', async () => {
  await clearFirestoreEmulator();

  await adminDb.collection('clientes').doc('cli_pass').set({
    nombre: 'Diego',
    apellidoPaterno: 'Atleta',
    email: 'diego@test.mx',
  });

  // index: usuario inexistente -> 404; existente -> 200
  const idxHandler = createAdminPasaporteIndexHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rIdx404 = createMockRes();
  await idxHandler({ method: 'GET', query: { userId: 'no_existe' } }, rIdx404);
  assert.equal(rIdx404.statusCode, 404);

  const rIdxOk = createMockRes();
  await idxHandler({ method: 'GET', query: { userId: 'cli_pass', year: '2026' } }, rIdxOk);
  assert.equal(rIdxOk.statusCode, 200);
  assert.equal(rIdxOk.body.passport.totalSellos, 0);

  // sello: enum inválido -> 400; doble POST concurrente -> 1x 200, 1x 409, totalSellos === 1
  const selloHandler = createAdminPasaporteSelloHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rBadEnum = createMockRes();
  await selloHandler(
    { method: 'POST', query: { userId: 'cli_pass' }, body: { categoria: 'constancia', tipo: 'inventado', periodo: 'enero', trimestre: 'Q1' } },
    rBadEnum
  );
  assert.equal(rBadEnum.statusCode, 400);

  const rS1 = createMockRes();
  const rS2 = createMockRes();
  await Promise.all([
    selloHandler(
      { method: 'POST', query: { userId: 'cli_pass' }, body: { categoria: 'constancia', tipo: 'asistencia', periodo: 'enero', trimestre: 'Q1', year: 2026 } },
      rS1
    ),
    selloHandler(
      { method: 'POST', query: { userId: 'cli_pass' }, body: { categoria: 'constancia', tipo: 'asistencia', periodo: 'enero', trimestre: 'Q1', year: 2026 } },
      rS2
    ),
  ]);
  assert.deepEqual([rS1.statusCode, rS2.statusCode].sort(), [200, 409]);

  // DELETE sello -> revoca y deja totalSellos === 0
  const rRev = createMockRes();
  await selloHandler({ method: 'DELETE', query: { userId: 'cli_pass' }, body: { stampDocId: 'enero_asistencia', year: 2026 } }, rRev);
  assert.equal(rRev.statusCode, 200);
  assert.equal(rRev.body.passportSummary.totalSellos, 0);

  // composicion: peso negativo -> 400; válido -> 200 con IMC calculado
  const compHandler = createAdminPasaporteComposicionHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rBadComp = createMockRes();
  await compHandler({ method: 'POST', query: { userId: 'cli_pass' }, body: { periodo: 'enero', peso: -10 } }, rBadComp);
  assert.equal(rBadComp.statusCode, 400);

  const rGoodComp = createMockRes();
  await compHandler({ method: 'POST', query: { userId: 'cli_pass' }, body: { periodo: 'enero', peso: 75, altura: 175 } }, rGoodComp);
  assert.equal(rGoodComp.statusCode, 200);
  assert.equal(rGoodComp.body.data.imc, 24.5);

  // foto: javascript: URL -> 400; https válida -> 200 sin campos arbitrarios
  const fotoHandler = createAdminPasaporteFotoHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rBadUrl = createMockRes();
  await fotoHandler({ method: 'POST', query: { userId: 'cli_pass' }, body: { frenteUrl: 'javascript:alert(1)' } }, rBadUrl);
  assert.equal(rBadUrl.statusCode, 400);

  const rGoodUrl = createMockRes();
  await fotoHandler(
    {
      method: 'POST',
      query: { userId: 'cli_pass' },
      body: {
        frenteUrl: 'https://storage.googleapis.com/eliseos/frente.jpg',
        fotosPostura: { ladoUrl: 'https://storage.googleapis.com/eliseos/lado.jpg', evilField: 'hack' },
      },
    },
    rGoodUrl
  );
  assert.equal(rGoodUrl.statusCode, 200);
  assert.equal(rGoodUrl.body.fotosPostura.evilField, undefined);

  // marcar-entrega: concurrencia/idempotencia real
  await adminDb.collection('pasaportes').doc('cli_pass_2026').collection('recompensas').doc('mensual_enero').set({
    id: 'mensual_enero',
    tipo: 'mensual',
    periodo: 'enero',
    estado: 'solicitada',
  });
  const entregaHandler = createAdminPasaporteMarcarEntregaHandler({ adminDb, requirePermission: makeStrictPermChecker(MASTER_ACTOR) });
  const rE1 = createMockRes();
  const rE2 = createMockRes();
  await Promise.all([
    entregaHandler({ method: 'POST', query: { userId: 'cli_pass' }, body: { rewardDocId: 'mensual_enero', notas: 'Entregado en recepción', year: 2026 } }, rE1),
    entregaHandler({ method: 'POST', query: { userId: 'cli_pass' }, body: { rewardDocId: 'mensual_enero', notas: 'Segunda llamada', year: 2026 } }, rE2),
  ]);
  assert.equal(rE1.statusCode, 200);
  assert.equal(rE2.statusCode, 200);
  const rewardSnap = await adminDb.collection('pasaportes').doc('cli_pass_2026').collection('recompensas').doc('mensual_enero').get();
  assert.equal(rewardSnap.data().estado, 'entregada');
  assert.equal(rewardSnap.data().entregadaPorId, MASTER_ACTOR.uid);
});

// 10. Manejo seguro de errores internos (500 limpio sin stack trace)
await test('Errores internos de Firestore responden 500 limpio sin filtrar stack traces ni secretos', async () => {
  const brokenDb = {
    collection() {
      throw new Error('SENSITIVE_INTERNAL_FIRESTORE_TRACE_XYZ');
    },
    collectionGroup() {
      throw new Error('SENSITIVE_INTERNAL_FIRESTORE_TRACE_XYZ');
    },
  };

  const handler = createPaquetesIndexHandler({
    adminDb: brokenDb,
    requireAnyPermission: makeStrictAnyPermChecker(MASTER_ACTOR),
  });
  const rErr = createMockRes();
  await handler({ method: 'GET', query: {} }, rErr);
  assert.equal(rErr.statusCode, 500);
  const serialized = JSON.stringify(rErr.body);
  assert.equal(serialized.includes('SENSITIVE_INTERNAL_FIRESTORE_TRACE_XYZ'), false);
});

await clearFirestoreEmulator();

console.log(`\nResultado Fase 2B Emulator: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
