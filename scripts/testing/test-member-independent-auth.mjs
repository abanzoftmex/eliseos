/**
 * Pruebas unitarias y de integración (mocks en memoria, CERO escrituras en Firestore real)
 * para Autenticación Independiente de Miembros vs Personal Interno (Elíseos).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PORTAL_COOKIE_NAME,
  getSessionFromRequest,
  verifyPassword,
  clearMemoryLoginFailures,
} from '../../lib/portalAuth.js';
import { createCrearMiembroHandler } from '../../src/pages/api/clientes/crear-miembro.js';
import { createClienteAccesoHandler } from '../../src/pages/api/clientes/[id]/acceso.js';
import { createClienteByIdHandler } from '../../src/pages/api/clientes/[id].js';
import { createPortalLoginHandler } from '../../src/pages/api/portal-usuarios/login.js';
import { PERMISSIONS_BY_ID } from '../../lib/permissions/catalog.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err.message}`);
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

function createInMemoryFirestore(initialCollections = {}) {
  const store = new Map();
  let autoId = 1;

  for (const [colName, docs] of Object.entries(initialCollections)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, JSON.parse(JSON.stringify(data)));
    }
    store.set(colName, colMap);
  }

  function getCol(pathName) {
    if (!store.has(pathName)) store.set(pathName, new Map());
    return store.get(pathName);
  }

  function makeDocRef(colPath, docId) {
    const id = docId || `doc_${autoId++}`;
    return {
      id,
      async get() {
        const col = getCol(colPath);
        const exists = col.has(id);
        const data = exists ? JSON.parse(JSON.stringify(col.get(id))) : undefined;
        return { id, exists, data: () => data, ref: this };
      },
      async set(data, opts = {}) {
        const col = getCol(colPath);
        const prev = opts.merge && col.has(id) ? col.get(id) : {};
        col.set(id, { ...prev, ...JSON.parse(JSON.stringify(data)) });
      },
      async update(partial) {
        const col = getCol(colPath);
        const prev = col.get(id) || {};
        col.set(id, { ...prev, ...JSON.parse(JSON.stringify(partial)) });
      },
      async delete() {
        getCol(colPath).delete(id);
      },
      collection(subName) {
        return makeCollectionRef(`${colPath}/${id}/${subName}`);
      },
    };
  }

  function makeCollectionRef(colPath) {
    return {
      doc(docId) {
        return makeDocRef(colPath, docId);
      },
      where(field, op, value) {
        const run = async (lim = null) => {
          const col = getCol(colPath);
          const docs = [];
          for (const [id, data] of col.entries()) {
            if (op === '==' && data[field] === value) {
              docs.push({
                id,
                data: () => JSON.parse(JSON.stringify(data)),
                ref: makeDocRef(colPath, id),
              });
            }
          }
          const result = lim !== null ? docs.slice(0, lim) : docs;
          return { docs: result, empty: result.length === 0 };
        };
        return {
          limit(n) {
            return { get: () => run(n) };
          },
          get: () => run(null),
        };
      },
    };
  }

  return {
    _store: store,
    collection(name) {
      return makeCollectionRef(name);
    },
    batch() {
      const ops = [];
      return {
        set(ref, data, opts) {
          ops.push(() => ref.set(data, opts));
        },
        update(ref, data) {
          ops.push(() => ref.update(data));
        },
        async commit() {
          for (const op of ops) await op();
        },
      };
    },
  };
}

const ADMIN_ACTOR = {
  uid: 'master_1',
  email: 'master@eliseos.mx',
  nombre: 'Admin Master',
  isMaster: true,
  permissions: {},
};

console.log('\n=== Pruebas de Autenticación Independiente de Miembros (Elíseos) ===\n');

// 1. Retiro de OTP y permiso nuevo en catálogo
await test('Archivos OTP retirados y permiso clientes.access.manage registrado', () => {
  const root = process.cwd();
  assert.equal(fs.existsSync(path.join(root, 'src/pages/api/portal-usuarios/request-code.js')), false);
  assert.equal(fs.existsSync(path.join(root, 'src/pages/api/portal-usuarios/verify-and-set-password.js')), false);
  assert.equal(fs.existsSync(path.join(root, 'src/pages/portal/otp.js')), false);
  assert.ok(PERMISSIONS_BY_ID['clientes.access.manage']);
  assert.equal(PERMISSIONS_BY_ID['clientes.access.manage'].sensitive, true);
});

// 2. Alta de miembro: scrypt, idempotencia, sin Firebase Auth, sin users/{uid}, sin contraseña en claro
await test('POST /api/clientes/crear-miembro crea ficha + credenciales scrypt + auditoría sin tocar users ni Firebase Auth', async () => {
  const db = createInMemoryFirestore({
    users: {
      staff_uid_1: { email: 'compartido@eliseos.mx', rol: 'admin', activo: true },
    },
  });

  const handler = createCrearMiembroHandler({
    adminDb: db,
    requirePermission: async () => ADMIN_ACTOR,
  });

  const secretPw = 'MiembroSegura2026!';
  const reqBody = {
    nombre: 'Valeria',
    apellidoPaterno: 'Rojas',
    email: '  Compartido@Eliseos.MX ',
    password: secretPw,
    confirmPassword: secretPw,
    telefonoContacto: '2221234567',
    fechaNacimiento: '1995-05-10',
    genero: 'Femenino',
    ocupacion: 'Atleta',
    operationId: 'op-member-001',
  };

  // Mismo correo existe en `users` (staff), pero son dominios independientes -> debe permitirse sin vincular
  const res1 = createMockRes();
  await handler({ method: 'POST', body: reqBody }, res1);
  assert.equal(res1.statusCode, 201);
  assert.equal(res1.body.success, true);

  const clienteId = res1.body.id;
  const serializedRes = JSON.stringify(res1.body);
  assert.equal(serializedRes.includes(secretPw), false);

  // Verificar ficha en `clientes`
  const clienteDoc = db._store.get('clientes').get(clienteId);
  assert.equal(clienteDoc.email, 'compartido@eliseos.mx');
  assert.equal(clienteDoc.password, undefined);
  assert.equal(clienteDoc.passwordHash, undefined);
  assert.equal(clienteDoc.authUid, undefined);

  // Verificar credenciales en `portalUserCredentials`
  const credDoc = db._store.get('portalUserCredentials').get(clienteId);
  assert.ok(credDoc.salt);
  assert.ok(credDoc.passwordHash);
  assert.equal(credDoc.algorithm, 'scrypt');
  assert.equal(credDoc.password, undefined);
  assert.equal(verifyPassword(secretPw, credDoc.salt, credDoc.passwordHash), true);
  assert.equal(verifyPassword('otraClave123!', credDoc.salt, credDoc.passwordHash), false);

  // Verificar que NO se creó nada en `users` ni `portalUserOtp`
  assert.equal(db._store.get('users').size, 1);
  assert.equal(db._store.has('portalUserOtp'), false);

  // Verificar auditoría sin secretos
  const auditDocs = Array.from(db._store.get('memberAccessAuditLogs').values());
  assert.equal(auditDocs.length, 1);
  assert.equal(auditDocs[0].action, 'member_access_created');
  assert.equal(JSON.stringify(auditDocs[0]).includes(secretPw), false);
  assert.equal(JSON.stringify(auditDocs[0]).includes(credDoc.passwordHash), false);

  // Idempotencia con mismo operationId
  const resRetry = createMockRes();
  await handler({ method: 'POST', body: reqBody }, resRetry);
  assert.equal(resRetry.statusCode, 200);
  assert.equal(resRetry.body.idempotent, true);
  assert.equal(resRetry.body.id, clienteId);
  assert.equal(db._store.get('clientes').size, 1);

  // Correo duplicado con otro operationId -> 409 Conflict
  const resDup = createMockRes();
  await handler(
    { method: 'POST', body: { ...reqBody, operationId: 'op-member-002' } },
    resDup
  );
  assert.equal(resDup.statusCode, 409);
});

// 3. Login directo, cookie HttpOnly, respuestas genéricas, fuerza bruta y separación de sesiones
await test('Login directo del portal valida scrypt, emite cookie HttpOnly, protege contra fuerza bruta y separa sesiones', async () => {
  const db = createInMemoryFirestore();
  const createHandler = createCrearMiembroHandler({
    adminDb: db,
    requirePermission: async () => ADMIN_ACTOR,
  });
  const loginHandler = createPortalLoginHandler({ adminDb: db });

  const rCreate = createMockRes();
  await createHandler(
    {
      method: 'POST',
      body: {
        nombre: 'Mateo',
        apellidoPaterno: 'Cruz',
        email: 'mateo@eliseos.mx',
        password: 'MateoPassword2026!',
        confirmPassword: 'MateoPassword2026!',
        operationId: 'op-mateo-001',
      },
    },
    rCreate
  );
  const mateoId = rCreate.body.id;

  // Correo inexistente vs contraseña incorrecta: mismo mensaje genérico 401
  clearMemoryLoginFailures('10.0.0.1::noexiste@eliseos.mx');
  const rNoUser = createMockRes();
  await loginHandler(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.1' },
      body: { email: 'noexiste@eliseos.mx', password: 'MateoPassword2026!' },
    },
    rNoUser
  );
  assert.equal(rNoUser.statusCode, 401);

  clearMemoryLoginFailures('10.0.0.2::mateo@eliseos.mx');
  const rBadPw = createMockRes();
  await loginHandler(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.2' },
      body: { email: 'mateo@eliseos.mx', password: 'WrongPassword99!' },
    },
    rBadPw
  );
  assert.equal(rBadPw.statusCode, 401);
  assert.equal(rNoUser.body.error, rBadPw.body.error);

  // Login correcto
  clearMemoryLoginFailures('10.0.0.3::mateo@eliseos.mx');
  const rOk = createMockRes();
  await loginHandler(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.3' },
      body: { email: 'MATEO@ELISEOS.MX', password: 'MateoPassword2026!' },
    },
    rOk
  );
  assert.equal(rOk.statusCode, 200);
  assert.equal(rOk.body.success, true);

  const setCookie = rOk.headers['set-cookie'];
  assert.ok(setCookie.includes(`${PORTAL_COOKIE_NAME}=`));
  assert.ok(setCookie.includes('HttpOnly'));
  assert.ok(setCookie.includes('SameSite=Lax'));

  const token = setCookie.split(';')[0].split('=')[1];
  // Token plano NO se guarda en Firestore (solo su hash)
  const storedSession = Array.from(db._store.get('portalUserSessions').values())[0];
  assert.notEqual(storedSession.tokenHash, token);

  // Validar getSessionFromRequest con cookie del portal
  const validSession = await getSessionFromRequest(
    { headers: { cookie: `${PORTAL_COOKIE_NAME}=${token}` } },
    db
  );
  assert.ok(validSession);
  assert.equal(validSession.userId, mateoId);

  // Separación: cookie administrativa `eliseos_session` NO es aceptada por el portal
  const adminCookieAttempt = await getSessionFromRequest(
    { headers: { cookie: 'eliseos_session=fake-admin-cookie' } },
    db
  );
  assert.equal(adminCookieAttempt, null);

  // Fuerza bruta: 5 intentos fallidos bloquean con 429
  clearMemoryLoginFailures('10.0.0.9::mateo@eliseos.mx');
  for (let i = 0; i < 5; i += 1) {
    const rFail = createMockRes();
    await loginHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.0.0.9' },
        body: { email: 'mateo@eliseos.mx', password: 'WrongPassword!' },
      },
      rFail
    );
    assert.equal(rFail.statusCode, 401);
  }
  const rLocked = createMockRes();
  await loginHandler(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.9' },
      body: { email: 'mateo@eliseos.mx', password: 'MateoPassword2026!' },
    },
    rLocked
  );
  assert.equal(rLocked.statusCode, 429);
});

// 4. Ciclo de vida completo: estado acceso, reset password, suspensión, reactivación, cambio correo y eliminación preservando históricos
await test('Ciclo de vida: acceso sin secretos, reset password, suspensión/reactivación, cambio de correo y delete conservando históricos', async () => {
  const db = createInMemoryFirestore({
    consultas: {
      cons_1: { clienteId: 'PLACEHOLDER', notas: 'Historial clínico' },
    },
    ventas: {
      venta_1: { clienteId: 'PLACEHOLDER', total: 1500 },
    },
  });

  const createHandler = createCrearMiembroHandler({ adminDb: db, requirePermission: async () => ADMIN_ACTOR });
  const accesoHandler = createClienteAccesoHandler({ adminDb: db, requirePermission: async () => ADMIN_ACTOR });
  const byIdHandler = createClienteByIdHandler({ adminDb: db, requirePermission: async () => ADMIN_ACTOR });
  const loginHandler = createPortalLoginHandler({ adminDb: db });

  const rCreate = createMockRes();
  await createHandler(
    {
      method: 'POST',
      body: {
        nombre: 'Sofía',
        apellidoPaterno: 'Luna',
        email: 'sofia@eliseos.mx',
        password: 'SofiaInitial2026!',
        confirmPassword: 'SofiaInitial2026!',
        operationId: 'op-sofia-001',
      },
    },
    rCreate
  );
  const sofiaId = rCreate.body.id;

  // Login inicial
  clearMemoryLoginFailures('10.1.1.1::sofia@eliseos.mx');
  const rLogin1 = createMockRes();
  await loginHandler(
    { method: 'POST', headers: { 'x-forwarded-for': '10.1.1.1' }, body: { email: 'sofia@eliseos.mx', password: 'SofiaInitial2026!' } },
    rLogin1
  );
  assert.equal(rLogin1.statusCode, 200);
  const token1 = rLogin1.headers['set-cookie'].split(';')[0].split('=')[1];

  // GET acceso: nunca expone hash ni salt
  const rGetAcc = createMockRes();
  await accesoHandler({ method: 'GET', query: { id: sofiaId } }, rGetAcc);
  assert.equal(rGetAcc.statusCode, 200);
  assert.equal(rGetAcc.body.data.accessStatus, 'enabled');
  assert.equal(rGetAcc.body.data.passwordHash, undefined);
  assert.equal(rGetAcc.body.data.salt, undefined);
  assert.equal(rGetAcc.body.data.activeSessionsCount, 1);

  // Suspender acceso: revoca sesión inmediatamente y bloquea login
  const rSusp = createMockRes();
  await accesoHandler({ method: 'POST', query: { id: sofiaId }, body: { action: 'suspend' } }, rSusp);
  assert.equal(rSusp.statusCode, 200);
  assert.equal(await getSessionFromRequest({ headers: { cookie: `${PORTAL_COOKIE_NAME}=${token1}` } }, db), null);

  const rLoginWhileSusp = createMockRes();
  await loginHandler(
    { method: 'POST', headers: { 'x-forwarded-for': '10.1.1.2' }, body: { email: 'sofia@eliseos.mx', password: 'SofiaInitial2026!' } },
    rLoginWhileSusp
  );
  assert.equal(rLoginWhileSusp.statusCode, 401);

  // Reactivar acceso: NO reactiva sesión revocada, pero sí permite nuevo login
  const rEnable = createMockRes();
  await accesoHandler({ method: 'POST', query: { id: sofiaId }, body: { action: 'enable' } }, rEnable);
  assert.equal(rEnable.statusCode, 200);
  assert.equal(await getSessionFromRequest({ headers: { cookie: `${PORTAL_COOKIE_NAME}=${token1}` } }, db), null);

  // Restablecer contraseña: nuevo salt + revoca sesiones
  const prevSalt = db._store.get('portalUserCredentials').get(sofiaId).salt;
  const rReset = createMockRes();
  await accesoHandler(
    {
      method: 'POST',
      query: { id: sofiaId },
      body: { action: 'set_password', password: 'SofiaNewPass2026!', confirmPassword: 'SofiaNewPass2026!' },
    },
    rReset
  );
  assert.equal(rReset.statusCode, 200);
  assert.notEqual(db._store.get('portalUserCredentials').get(sofiaId).salt, prevSalt);

  // Cambio de correo sincroniza credenciales y conserva nueva contraseña
  const rEmailChg = createMockRes();
  await byIdHandler(
    { method: 'PUT', query: { id: sofiaId }, body: { email: 'sofia.nueva@eliseos.mx' } },
    rEmailChg
  );
  assert.equal(rEmailChg.statusCode, 200);
  assert.equal(db._store.get('portalUserCredentials').get(sofiaId).email, 'sofia.nueva@eliseos.mx');

  clearMemoryLoginFailures('10.1.1.3::sofia.nueva@eliseos.mx');
  const rLoginNew = createMockRes();
  await loginHandler(
    { method: 'POST', headers: { 'x-forwarded-for': '10.1.1.3' }, body: { email: 'sofia.nueva@eliseos.mx', password: 'SofiaNewPass2026!' } },
    rLoginNew
  );
  assert.equal(rLoginNew.statusCode, 200);

  // Eliminación controlada: elimina ficha y credenciales, revoca sesiones, CONSERVA consultas y ventas
  const rDel = createMockRes();
  await byIdHandler({ method: 'DELETE', query: { id: sofiaId } }, rDel);
  assert.equal(rDel.statusCode, 200);
  assert.equal(db._store.get('clientes').has(sofiaId), false);
  assert.equal(db._store.get('portalUserCredentials').has(sofiaId), false);
  assert.equal(db._store.get('consultas').has('cons_1'), true);
  assert.equal(db._store.get('ventas').has('venta_1'), true);
});

// 5. Separación de permisos: usuario sin permiso administrativo recibe 403/401
await test('APIs administrativas rechazan solicitudes sin sesión o permiso administrativo (401/403)', async () => {
  const db = createInMemoryFirestore();
  const deny401 = async (req, res) => {
    res.status(401).json({ success: false, error: 'No autenticado' });
    return null;
  };
  const deny403 = async (req, res) => {
    res.status(403).json({ success: false, error: 'Sin permiso' });
    return null;
  };

  const r1 = createMockRes();
  await createCrearMiembroHandler({ adminDb: db, requirePermission: deny401 })({ method: 'POST', headers: { cookie: `${PORTAL_COOKIE_NAME}=member-token` }, body: {} }, r1);
  assert.equal(r1.statusCode, 401);

  const r2 = createMockRes();
  await createClienteAccesoHandler({ adminDb: db, requirePermission: deny403 })({ method: 'POST', query: { id: 'x' }, body: { action: 'suspend' } }, r2);
  assert.equal(r2.statusCode, 403);
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
