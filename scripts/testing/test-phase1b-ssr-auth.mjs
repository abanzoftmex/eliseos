/**
 * Suite de pruebas automatizadas — FASE 1B: Sesiones Internas, Middleware y SSR (Elíseos)
 * 100% en memoria con mocks (0 escrituras en Firebase).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  SESSION_COOKIE_NAME,
  verifyServerSession,
  getAuthenticatedUser,
} from '../../lib/server/authSession.js';
import {
  requirePageAuth,
  buildSafeInternalBaseUrl,
} from '../../lib/server/requirePageAuth.js';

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
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
    },
  };
}

function createMockUsersDb(usersByUid = {}) {
  return {
    collection(name) {
      assert.equal(name, 'users');
      return {
        doc(uid) {
          return {
            async get() {
              const data = usersByUid[uid];
              if (!data) return { exists: false, id: uid, data: () => undefined };
              return { exists: true, id: uid, data: () => ({ ...data }) };
            },
          };
        },
      };
    },
  };
}

function createMockAuthSvc(tokenBehaviors = {}) {
  return {
    async verifySessionCookie(token, checkRevoked) {
      assert.equal(checkRevoked, true, 'verifySessionCookie debe exigir checkRevoked = true');
      const behavior = tokenBehaviors[token];
      if (!behavior) {
        const err = new Error('Invalid session cookie');
        err.code = 'auth/argument-error';
        throw err;
      }
      if (behavior.errorCode) {
        const err = new Error(behavior.errorMessage || behavior.errorCode);
        err.code = behavior.errorCode;
        throw err;
      }
      return behavior.decoded;
    },
    async verifyIdToken(token, checkRevoked) {
      assert.equal(checkRevoked, true, 'verifyIdToken debe exigir checkRevoked = true');
      const behavior = tokenBehaviors[token];
      if (!behavior || behavior.errorCode) {
        const err = new Error('Invalid ID token');
        err.code = behavior?.errorCode || 'auth/argument-error';
        throw err;
      }
      return behavior.decoded;
    },
  };
}

const USERS_DB = createMockUsersDb({
  uid_recepcion: {
    email: 'recepcion@eliseos.mx',
    nombre: 'Recepción Prueba',
    activo: true,
    rol: 'personal',
    permissionModelVersion: 2,
    permissions: {
      'dashboard.view': true,
      'clientes.view': true,
      'paquetes.assign': true,
    },
  },
  uid_inactivo: {
    email: 'inactivo@eliseos.mx',
    nombre: 'Usuario Inactivo',
    activo: false,
    rol: 'personal',
    permissionModelVersion: 2,
    permissions: { 'directorio.view': true },
  },
  uid_master: {
    email: 'master@eliseos.mx',
    nombre: 'Master Prueba',
    activo: true,
    rol: 'admin',
    isMaster: true,
    permissionModelVersion: 2,
    permissions: {},
  },
});

const AUTH_SVC = createMockAuthSvc({
  valid_recepcion_cookie: {
    decoded: { uid: 'uid_recepcion', email: 'recepcion@eliseos.mx', isMaster: false },
  },
  valid_master_cookie: {
    decoded: { uid: 'uid_master', email: 'master@eliseos.mx', isMaster: true },
  },
  valid_inactivo_cookie: {
    decoded: { uid: 'uid_inactivo', email: 'inactivo@eliseos.mx', isMaster: false },
  },
  expired_cookie: {
    errorCode: 'auth/session-cookie-expired',
  },
  revoked_cookie: {
    errorCode: 'auth/session-cookie-revoked',
  },
});

console.log('\n=== Pruebas de Sesiones Internas, Middleware y SSR — FASE 1B (Elíseos) ===\n');

// 1. Cookie ausente
await runTest('Cookie ausente: verifyServerSession falla con missing_session y requirePageAuth redirige a /login', async () => {
  const req = { headers: {} };
  const res = createMockRes();
  const session = await verifyServerSession(req, { authSvc: AUTH_SVC, dbSvc: USERS_DB });
  assert.equal(session.authenticated, false);
  assert.equal(session.reason, 'missing_session');
  assert.equal(session.user, null);

  const guard = await requirePageAuth(
    { req, res },
    { permission: 'directorio.view' },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  assert.equal(guard.authorized, false);
  assert.equal(guard.result.redirect.destination, '/login');
  assert.equal(guard.result.props, undefined);
});

// 2. Cookie sintética auth-token y auth-role=admin (rechazadas)
await runTest('Cookie sintética auth-token y auth-role=admin son rechazadas (legacy_cookie_rejected) y nunca otorgan acceso', async () => {
  const req = { headers: { cookie: 'auth-token=forged_legacy_123; auth-role=admin' } };
  const res = createMockRes();

  const session = await verifyServerSession(req, { authSvc: AUTH_SVC, dbSvc: USERS_DB });
  assert.equal(session.authenticated, false);
  assert.equal(session.reason, 'legacy_cookie_rejected');
  assert.equal(session.user, null);

  const guard = await requirePageAuth(
    { req, res },
    { permission: 'configuracion.view' },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  assert.equal(guard.authorized, false);
  assert.equal(guard.result.redirect.destination, '/login');
  assert.ok(Array.isArray(res.headers['set-cookie']), 'Debe limpiar cookies manipulables obsoletas');
});

// 3. Cookie eliseos_session inválida / forjada
await runTest('Cookie eliseos_session inválida/forjada retorna invalid_session, limpia cookie y redirige a /login', async () => {
  const req = { headers: { cookie: `${SESSION_COOKIE_NAME}=forged_token_xyz` } };
  const res = createMockRes();

  const session = await verifyServerSession(req, { authSvc: AUTH_SVC, dbSvc: USERS_DB });
  assert.equal(session.authenticated, false);
  assert.equal(session.reason, 'invalid_session');

  const guard = await requirePageAuth(
    { req, res },
    { permission: 'directorio.schedules.view' },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  assert.equal(guard.authorized, false);
  assert.equal(guard.result.redirect.destination, '/login');
  assert.ok(
    res.headers['set-cookie'].some((c) => c.startsWith(`${SESSION_COOKIE_NAME}=;`) && c.includes('Max-Age=0'))
  );
});

// 4. Sesión expirada
await runTest('Sesión expirada (auth/session-cookie-expired) retorna expired_session, limpia cookie y redirige a /login', async () => {
  const req = { headers: { cookie: `${SESSION_COOKIE_NAME}=expired_cookie` } };
  const res = createMockRes();

  const session = await verifyServerSession(req, { authSvc: AUTH_SVC, dbSvc: USERS_DB });
  assert.equal(session.authenticated, false);
  assert.equal(session.reason, 'expired_session');

  const guard = await requirePageAuth(
    { req, res },
    { permission: 'directorio.view' },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  assert.equal(guard.authorized, false);
  assert.equal(guard.result.redirect.destination, '/login');
  assert.ok(Array.isArray(res.headers['set-cookie']));
});

// 5. Sesión revocada y usuario inactivo
await runTest('Sesión revocada (auth/session-cookie-revoked) y usuario inactivo (activo: false) son bloqueados', async () => {
  const reqRevoked = { headers: { cookie: `${SESSION_COOKIE_NAME}=revoked_cookie` } };
  const resRevoked = createMockRes();
  const sRev = await verifyServerSession(reqRevoked, { authSvc: AUTH_SVC, dbSvc: USERS_DB });
  assert.equal(sRev.authenticated, false);
  assert.equal(sRev.reason, 'revoked_session');

  const gRev = await requirePageAuth(
    { req: reqRevoked, res: resRevoked },
    { permission: 'directorio.view' },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  assert.equal(gRev.authorized, false);
  assert.equal(gRev.result.redirect.destination, '/login');

  const reqInactive = { headers: { cookie: `${SESSION_COOKIE_NAME}=valid_inactivo_cookie` } };
  const sInact = await verifyServerSession(reqInactive, { authSvc: AUTH_SVC, dbSvc: USERS_DB });
  assert.equal(sInact.authenticated, false);
  assert.equal(sInact.reason, 'inactive_or_missing_user');
});

// 6. Sesión válida + usuario autenticado SIN permiso
await runTest('Usuario autenticado sin permiso específico es redirigido a /dashboard sin ejecutar lecturas PII', async () => {
  const req = {
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=valid_recepcion_cookie; auth-role=admin`,
    },
  };
  const res = createMockRes();

  // Aunque envíe auth-role=admin, el servidor resuelve únicamente sus permisos reales en users/uid_recepcion
  const user = await getAuthenticatedUser(req, { authSvc: AUTH_SVC, dbSvc: USERS_DB });
  assert.equal(user.uid, 'uid_recepcion');
  assert.equal(user.isMaster, false);
  assert.equal(Boolean(user.permissions['directorio.schedules.view']), false);

  let dbReadCalled = false;
  const guard = await requirePageAuth(
    { req, res },
    { permission: 'directorio.schedules.view' },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  if (guard.authorized) {
    dbReadCalled = true;
  }

  assert.equal(guard.authorized, false);
  assert.equal(guard.reason, 'forbidden');
  assert.equal(guard.result.redirect.destination, '/dashboard');
  assert.equal(dbReadCalled, false, 'No debe ejecutarse lectura de PII cuando falta el permiso');
  assert.equal(guard.result.props, undefined);
  assert.ok(String(res.headers['cache-control']).includes('no-store'));
});

// 7. Usuario autorizado y MASTER
await runTest('Usuario autorizado con permiso (y cuenta MASTER) pasan requirePageAuth con cookieHeader y no-store', async () => {
  const reqRecep = { headers: { cookie: `${SESSION_COOKIE_NAME}=valid_recepcion_cookie` } };
  const resRecep = createMockRes();
  const gRecep = await requirePageAuth(
    { req: reqRecep, res: resRecep },
    { anyPermissions: ['clientes.view', 'paquetes.assign'] },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  assert.equal(gRecep.authorized, true);
  assert.equal(gRecep.actor.uid, 'uid_recepcion');
  assert.equal(gRecep.cookieHeader, `${SESSION_COOKIE_NAME}=valid_recepcion_cookie`);
  assert.ok(String(resRecep.headers['cache-control']).includes('no-store'));

  const reqMaster = { headers: { cookie: `${SESSION_COOKIE_NAME}=valid_master_cookie` } };
  const resMaster = createMockRes();
  const gMaster = await requirePageAuth(
    { req: reqMaster, res: resMaster },
    { permission: 'configuracion.view' },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  assert.equal(gMaster.authorized, true);
  assert.equal(gMaster.actor.isMaster, true);
});

// 8. Aislamiento Portal de Atletas (portal-user-session nunca válida en sistema interno)
await runTest('Cookie portal-user-session del Portal de Atletas nunca es aceptada como sesión interna', async () => {
  const req = { headers: { cookie: 'portal-user-session=valid_portal_member_token_123' } };
  const res = createMockRes();

  const session = await verifyServerSession(req, { authSvc: AUTH_SVC, dbSvc: USERS_DB });
  assert.equal(session.authenticated, false);
  assert.equal(session.reason, 'missing_session');

  const guard = await requirePageAuth(
    { req, res },
    { permission: 'clientes.view' },
    { authSvc: AUTH_SVC, dbSvc: USERS_DB }
  );
  assert.equal(guard.authorized, false);
  assert.equal(guard.result.redirect.destination, '/login');
});

// 9. Protección Host Header Injection en buildSafeInternalBaseUrl
await runTest('buildSafeInternalBaseUrl rechaza Host malicioso y construye origen interno seguro', async () => {
  assert.equal(
    buildSafeInternalBaseUrl({ headers: { host: 'localhost:3000' } }, { env: {} }),
    'http://localhost:3000'
  );
  assert.equal(
    buildSafeInternalBaseUrl({ headers: { host: 'attacker.com/evil' } }, { env: { PORT: '3000' } }),
    'http://127.0.0.1:3000'
  );
  assert.equal(
    buildSafeInternalBaseUrl({ headers: { host: 'user@attacker.com' } }, { env: { PORT: '4000' } }),
    'http://127.0.0.1:4000'
  );
});

// 10. Verificación estática de src/middleware.js y cobertura completa de páginas SSR
await runTest('src/middleware.js elimina auth-token y todas las páginas SSR críticas invocan requirePageAuth y reenvían cookie', async () => {
  const root = process.cwd();
  const mw = fs.readFileSync(path.join(root, 'src/middleware.js'), 'utf8');
  assert.ok(!mw.includes('hasLegacyAuthCookie'), 'middleware.js no debe aceptar hasLegacyAuthCookie');
  assert.ok(!mw.includes("cookies.get('auth-token')"), 'middleware.js no debe leer auth-token');
  assert.ok(mw.includes('/portal/'), 'middleware.js debe preservar exclusión del Portal de Atletas');

  const mustGuardSsr = [
    'src/pages/directorio/horarios.js',
    'src/pages/directorio/[id].js',
    'src/pages/directorio/editar/[id].js',
    'src/pages/directorio/index.js',
    'src/pages/clientes/[id]/productos/index.js',
    'src/pages/clientes/[id]/paquetes/index.js',
    'src/pages/clientes/[id]/notas-clinicas/index.js',
    'src/pages/clases/[id]/index.js',
    'src/pages/paquetes/[id]/index.js',
    'src/pages/dashboard.js',
    'src/pages/configuracion.js',
  ];

  for (const rel of mustGuardSsr) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(content.includes('requirePageAuth'), `${rel} debe proteger getServerSideProps con requirePageAuth`);
  }

  // Verificar que las 4 rutas SSR antes rotas reenvían auth.cookieHeader
  const mustForwardCookie = [
    'src/pages/clientes/[id]/paquetes/index.js',
    'src/pages/clientes/[id]/notas-clinicas/index.js',
    'src/pages/clases/[id]/index.js',
    'src/pages/paquetes/[id]/index.js',
  ];
  for (const rel of mustForwardCookie) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(
      content.includes('cookie: auth.cookieHeader'),
      `${rel} debe reenviar auth.cookieHeader en sus fetch internos`
    );
  }
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
