/**
 * Pruebas unitarias y de integración aisladas (100% mocks en memoria, 0 escrituras en Firebase)
 * para FASE 1D — Portal de Atletas, Revocación de Sesiones y Enlaces Clínicos Seguros (Elíseos).
 *
 * Ejecutar: node scripts/testing/test-phase1d-portal-and-clinical-links.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  PORTAL_COOKIE_NAME,
  buildPortalCredentialsDoc,
  createPortalSession,
  validatePortalSession,
  revokeAllPortalSessionsForUser,
} from '../../lib/portalAuth.js';
import {
  hashShareToken,
  clearShareLinkRateLimit,
  LEGACY_LINK_TRANSITION_DAYS,
  loadAuthorizedConsultaForShare,
} from '../../lib/server/clinicalShareLinks.js';
import { createPortalMeHandler } from '../../src/pages/api/portal-usuarios/me.js';
import { createPortalLogoutHandler } from '../../src/pages/api/portal-usuarios/logout.js';
import { createClientePerfilHandler } from '../../src/pages/api/clientes/[id]/perfil.js';
import { createShortUrlCreateHandler } from '../../src/pages/api/s/create.js';
import { createShortUrlDeleteHandler } from '../../src/pages/api/s/delete.js';
import { createShortUrlResolveHandler } from '../../src/pages/api/s/[code].js';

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

function createInMemoryAdminDb(initialCollections = {}) {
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
      async get() {
        const col = getCol(colPath);
        const docs = Array.from(col.entries()).map(([id, data]) => ({
          id,
          data: () => JSON.parse(JSON.stringify(data)),
          ref: makeDocRef(colPath, id),
        }));
        return { docs, empty: docs.length === 0 };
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
  };
}

const MASTER_ACTOR = {
  uid: 'master_uid_1',
  email: 'master@eliseos.mx',
  nombre: 'Admin Master',
  isMaster: true,
  permissions: {},
};

const CLINICAL_STAFF = {
  uid: 'clinico_1',
  email: 'clinico@eliseos.mx',
  nombre: 'Dra. Clínica',
  isMaster: false,
  permissions: { 'clientes.clinical.view': true, 'clientes.clinical.edit': true },
};

console.log('\n=== Pruebas de Portal, Revocación y Enlaces Clínicos — FASE 1D (Elíseos) ===\n');

// 1. Sesión portal válida + separación de cookies + Cache-Control no-store
await test('Sesión portal válida retorna 200 con no-store y rechaza cookie interna eliseos_session', async () => {
  const cred = buildPortalCredentialsDoc({
    userId: 'member_1',
    email: 'atleta@eliseos.mx',
    password: 'PortalPassword2026!',
  });
  const db = createInMemoryAdminDb({
    clientes: {
      member_1: { nombre: 'Lucía', apellidoPaterno: 'Vega', email: 'atleta@eliseos.mx', status: 'active', activo: true, portalAccessEnabled: true },
    },
    portalUserCredentials: {
      member_1: cred,
    },
  });

  const session = await createPortalSession('member_1', db);
  const meHandler = createPortalMeHandler({
    adminDb: db,
    getPortalDashboardData: async (uid) => ({ user: { id: uid, name: 'Lucía Vega' }, packages: [], activities: [] }),
  });

  const rValid = createMockRes();
  await meHandler(
    { method: 'GET', headers: { cookie: `${PORTAL_COOKIE_NAME}=${session.token}` } },
    rValid
  );
  assert.equal(rValid.statusCode, 200);
  assert.equal(rValid.body.authenticated, true);
  assert.ok(String(rValid.headers['cache-control']).includes('no-store'));

  // Cookie interna eliseos_session NO puede autenticarse en el Portal
  const rInternalCookie = createMockRes();
  await meHandler(
    { method: 'GET', headers: { cookie: 'eliseos_session=internal-admin-token' } },
    rInternalCookie
  );
  assert.equal(rInternalCookie.statusCode, 401);
});

// 2. Sesión revocada (logout y revokeAllPortalSessionsForUser + revokedBefore)
await test('Sesión revocada (logout o revocación global) devuelve 401, limpia cookie y nunca sigue funcionando', async () => {
  const cred = buildPortalCredentialsDoc({
    userId: 'member_2',
    email: 'm2@eliseos.mx',
    password: 'PortalPassword2026!',
  });
  const db = createInMemoryAdminDb({
    clientes: {
      member_2: { nombre: 'Diego', apellidoPaterno: 'Sol', email: 'm2@eliseos.mx', status: 'active', activo: true, portalAccessEnabled: true },
    },
    portalUserCredentials: { member_2: cred },
  });

  const s1 = await createPortalSession('member_2', db);
  const s2 = await createPortalSession('member_2', db);

  const meHandler = createPortalMeHandler({
    adminDb: db,
    getPortalDashboardData: async (uid) => ({ user: { id: uid }, packages: [], activities: [] }),
  });
  const logoutHandler = createPortalLogoutHandler({ adminDb: db });

  // Logout de s1
  const rLogout = createMockRes();
  await logoutHandler(
    { method: 'POST', headers: { cookie: `${PORTAL_COOKIE_NAME}=${s1.token}` } },
    rLogout
  );
  assert.equal(rLogout.statusCode, 200);
  assert.ok(String(rLogout.headers['set-cookie']).includes('Max-Age=0'));
  assert.ok(String(rLogout.headers['cache-control']).includes('no-store'));

  // Reintentar usar s1 tras logout -> 401 + limpieza de cookie
  const rAfterLogout = createMockRes();
  await meHandler(
    { method: 'GET', headers: { cookie: `${PORTAL_COOKIE_NAME}=${s1.token}` } },
    rAfterLogout
  );
  assert.equal(rAfterLogout.statusCode, 401);
  assert.ok(String(rAfterLogout.headers['set-cookie']).includes('Max-Age=0'));

  // Revocación global sobre s2 -> invalida y establece revokedBefore
  const revoked = await revokeAllPortalSessionsForUser('member_2', 'security_reset', db);
  assert.equal(revoked, 1);
  assert.ok(db._store.get('portalUserCredentials').get('member_2').revokedBefore);

  const rAfterGlobalRevoke = createMockRes();
  await meHandler(
    { method: 'GET', headers: { cookie: `${PORTAL_COOKIE_NAME}=${s2.token}` } },
    rAfterGlobalRevoke
  );
  assert.equal(rAfterGlobalRevoke.statusCode, 401);
});

// 3. Usuario dado de baja vía PUT /api/clientes/[id]/perfil (ADM-02)
await test('Usuario dado de baja vía PUT /api/clientes/[id]/perfil invalida credenciales y sesiones previas', async () => {
  const cred = buildPortalCredentialsDoc({
    userId: 'member_3',
    email: 'm3@eliseos.mx',
    password: 'PortalPassword2026!',
  });
  const db = createInMemoryAdminDb({
    clientes: {
      member_3: { nombre: 'Elena', apellidoPaterno: 'Cruz', email: 'm3@eliseos.mx', status: 'active', activo: true, portalAccessEnabled: true },
    },
    portalUserCredentials: { member_3: cred },
  });

  const oldSession = await createPortalSession('member_3', db);

  // Sin permiso clientes.access.manage -> 403 al intentar desactivar
  const editOnlyPerfil = createClientePerfilHandler({
    adminDb: db,
    requirePermission: async () => ({ uid: 'recep_1', isMaster: false, permissions: { 'clientes.edit': true } }),
  });
  const rNoPerm = createMockRes();
  await editOnlyPerfil(
    { method: 'PUT', query: { id: 'member_3' }, body: { nombre: 'Elena', apellidoPaterno: 'Cruz', status: 'inactive' } },
    rNoPerm
  );
  assert.equal(rNoPerm.statusCode, 403);

  // Con permiso MASTER -> desactiva, apaga credenciales y revoca sesión previa
  const masterPerfil = createClientePerfilHandler({
    adminDb: db,
    requirePermission: async () => MASTER_ACTOR,
  });
  const rDeact = createMockRes();
  await masterPerfil(
    { method: 'PUT', query: { id: 'member_3' }, body: { nombre: 'Elena', apellidoPaterno: 'Cruz', status: 'inactive' } },
    rDeact
  );
  assert.equal(rDeact.statusCode, 200);
  assert.equal(db._store.get('portalUserCredentials').get('member_3').active, false);

  const checkOld = await validatePortalSession(
    { headers: { cookie: `${PORTAL_COOKIE_NAME}=${oldSession.token}` } },
    db
  );
  assert.equal(checkOld.valid, false);

  // Reactivar miembro NO revive la sesión revocada anteriormente
  const rReact = createMockRes();
  await masterPerfil(
    { method: 'PUT', query: { id: 'member_3' }, body: { nombre: 'Elena', apellidoPaterno: 'Cruz', status: 'active' } },
    rReact
  );
  assert.equal(rReact.statusCode, 200);
  const checkStillRevoked = await validatePortalSession(
    { headers: { cookie: `${PORTAL_COOKIE_NAME}=${oldSession.token}` } },
    db
  );
  assert.equal(checkStillRevoked.valid, false);
});

// 4. Tokens CSPRNG sin Math.random(), almacenamiento por hash y expiración
await test('Enlaces clínicos: token CSPRNG (32 chars base64url), 0 Math.random(), solo hash en Firestore y TTL acotado', async () => {
  const root = process.cwd();
  const createSrc = fs.readFileSync(path.join(root, 'src/pages/api/s/create.js'), 'utf8');
  const libSrc = fs.readFileSync(path.join(root, 'lib/server/clinicalShareLinks.js'), 'utf8');
  assert.equal(createSrc.includes('Math.random'), false, 's/create.js no debe usar Math.random');
  assert.equal(libSrc.includes('Math.random'), false, 'clinicalShareLinks.js no debe usar Math.random');

  const db = createInMemoryAdminDb({
    consultas: {
      cons_1: { clienteId: 'cli_1', type: 'normal', answers: { diagnosticoMedico: 'OK' } },
    },
  });

  const createHandler = createShortUrlCreateHandler({
    adminDb: db,
    requirePermission: async () => CLINICAL_STAFF,
  });

  const rCreate = createMockRes();
  await createHandler(
    { method: 'POST', headers: { origin: 'https://eliseos.mx' }, body: { consultaId: 'cons_1', type: 'normal', ttlHours: 9999 } },
    rCreate
  );
  assert.equal(rCreate.statusCode, 200);
  const token = rCreate.body.shortCode;
  assert.equal(token.length, 32);
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);

  // En Firestore el ID del doc es el SHA-256 del token, nunca el token en claro
  const tokenHash = hashShareToken(token);
  assert.equal(db._store.get('shortUrls').has(token), false);
  assert.equal(db._store.get('shortUrls').has(tokenHash), true);
  const savedDoc = db._store.get('shortUrls').get(tokenHash);
  assert.equal(savedDoc.tokenVersion, 2);
  assert.equal(savedDoc.revoked, false);

  // TTL clamped a máximo 168h (7 días)
  const diffHours = (new Date(savedDoc.expiresAt).getTime() - new Date(savedDoc.createdAt).getTime()) / (3600 * 1000);
  assert.ok(diffHours <= 168.1 && diffHours >= 167.9);
});

// 5. Token inválido, token expirado (v2 y legacy v1) y enlace revocado (conservando histórico clínico)
await test('Token inválido, token expirado y enlace revocado devuelven 404 uniforme sin eliminar histórico clínico', async () => {
  clearShareLinkRateLimit();
  const now = new Date('2026-12-30T12:00:00.000Z');
  const expiredV2Token = 'expiredV2Token_12345678901234567';
  const expiredV2Hash = hashShareToken(expiredV2Token);

  const db = createInMemoryAdminDb({
    consultas: {
      cons_1: { clienteId: 'cli_1', type: 'normal', answers: { diagnosticoMedico: 'Histórico intacto' } },
    },
    shortUrls: {
      [expiredV2Hash]: {
        consultaId: 'cons_1',
        clienteId: 'cli_1',
        type: 'normal',
        tokenVersion: 2,
        expiresAt: '2026-12-29T12:00:00.000Z',
        revoked: false,
        createdAt: '2026-12-26T12:00:00.000Z',
      },
      oldLeg: {
        consultaId: 'cons_1',
        type: 'normal',
        createdAt: new Date(now.getTime() - (LEGACY_LINK_TRANSITION_DAYS + 2) * 86400 * 1000).toISOString(),
        views: 3,
      },
    },
  });

  const createHandler = createShortUrlCreateHandler({ adminDb: db, requirePermission: async () => CLINICAL_STAFF });
  const deleteHandler = createShortUrlDeleteHandler({ adminDb: db, requirePermission: async () => CLINICAL_STAFF });
  const resolveHandler = createShortUrlResolveHandler({ adminDb: db, now: () => now });

  // Crear enlace y luego revocarlo
  const rCreate = createMockRes();
  await createHandler(
    { method: 'POST', headers: { origin: 'https://eliseos.mx' }, body: { consultaId: 'cons_1', type: 'normal' } },
    rCreate
  );
  const revocableToken = rCreate.body.shortCode;

  const rRevoke = createMockRes();
  await deleteHandler({ method: 'DELETE', body: { consultaId: 'cons_1' } }, rRevoke);
  assert.equal(rRevoke.statusCode, 200);
  // La consulta clínica histórica sigue intacta
  assert.equal(db._store.get('consultas').has('cons_1'), true);

  // 1) Token inválido
  const rInvalid = createMockRes();
  await resolveHandler({ method: 'GET', headers: { 'x-forwarded-for': '198.51.100.1' }, query: { code: 'no-existe-123' } }, rInvalid);
  assert.equal(rInvalid.statusCode, 404);

  // 2) Token v2 expirado
  const rExpV2 = createMockRes();
  await resolveHandler({ method: 'GET', headers: { 'x-forwarded-for': '198.51.100.2' }, query: { code: expiredV2Token } }, rExpV2);
  assert.equal(rExpV2.statusCode, 404);

  // 3) Token legacy v1 expirado (>30 días)
  const rExpLegacy = createMockRes();
  await resolveHandler({ method: 'GET', headers: { 'x-forwarded-for': '198.51.100.3' }, query: { code: 'oldLeg' } }, rExpLegacy);
  assert.equal(rExpLegacy.statusCode, 404);

  // 4) Token revocado
  const rRevoked = createMockRes();
  await resolveHandler({ method: 'GET', headers: { 'x-forwarded-for': '198.51.100.4' }, query: { code: revocableToken } }, rRevoked);
  assert.equal(rRevoked.statusCode, 404);

  // Respuesta uniforme (anti-enumeración: no distingue causa)
  assert.equal(rInvalid.body.error, rExpV2.body.error);
  assert.equal(rInvalid.body.error, rExpLegacy.body.error);
  assert.equal(rInvalid.body.error, rRevoked.body.error);
});

// 6. Intentos de enumeración: rate limit por IP -> 429 Too Many Requests
await test('Protección contra enumeración: ráfaga de intentos fallidos desde la misma IP dispara 429', async () => {
  clearShareLinkRateLimit('203.0.113.77');
  const db = createInMemoryAdminDb();
  const resolveHandler = createShortUrlResolveHandler({ adminDb: db });

  for (let i = 0; i < 20; i += 1) {
    const r = createMockRes();
    await resolveHandler(
      { method: 'GET', headers: { 'x-forwarded-for': '203.0.113.77' }, query: { code: `guess_${i}` } },
      r
    );
    assert.equal(r.statusCode, 404);
  }

  const rBlocked = createMockRes();
  await resolveHandler(
    { method: 'GET', headers: { 'x-forwarded-for': '203.0.113.77' }, query: { code: 'guess_21' } },
    rBlocked
  );
  assert.equal(rBlocked.statusCode, 429);
  assert.ok(Number(rBlocked.headers['retry-after']) >= 1);
});

// 7. Acceso legítimo mediante enlace vigente (v2 + legacy v1 en ventana de transición) sin exponer PII
await test('Acceso legítimo por enlace vigente (v2 y transición v1) retorna 200 con cabeceras seguras y sin PII de contacto ni IDs', async () => {
  clearShareLinkRateLimit();
  const now = new Date('2026-12-30T12:00:00.000Z');
  const db = createInMemoryAdminDb({
    clientes: {
      cli_9: {
        nombre: 'Sofía',
        apellidoPaterno: 'Méndez',
        email: 'sofia.privada@example.com',
        telefono: '2229998888',
        qrToken: 'secret-qr-999',
        foto: 'https://cdn.eliseos.mx/sofia.jpg',
      },
    },
    consultas: {
      cons_9: {
        clienteId: 'cli_9',
        type: 'normal',
        answers: {
          diagnosticoFisioterapeutico: 'Esguince grado 1',
          contacto: '2229998888',
          contactoEmergencia: 'Mamá 2221112222',
          email: 'sofia.privada@example.com',
        },
        createdAt: '2026-12-28T10:00:00.000Z',
      },
    },
    shortUrls: {
      leg123: {
        consultaId: 'cons_9',
        type: 'normal',
        createdAt: '2026-12-25T10:00:00.000Z',
        views: 1,
      },
    },
  });

  const createHandler = createShortUrlCreateHandler({ adminDb: db, requirePermission: async () => CLINICAL_STAFF });
  const resolveHandler = createShortUrlResolveHandler({ adminDb: db, now: () => now });

  // 7a. Acceso legítimo con enlace legacy v1 dentro de ventana de transición (30d)
  const rLegacyOk = createMockRes();
  await resolveHandler(
    { method: 'GET', headers: { 'x-forwarded-for': '198.51.100.50' }, query: { code: 'leg123' } },
    rLegacyOk
  );
  assert.equal(rLegacyOk.statusCode, 200);
  assert.equal(rLegacyOk.body.legacyTransition, true);
  assert.equal(rLegacyOk.body.paciente.nombreDisplay, 'Sofía Méndez');

  // 7b. Crear enlace v2 (rota el legacy) y acceder legítimamente
  const rCreate = createMockRes();
  await createHandler(
    { method: 'POST', headers: { origin: 'https://eliseos.mx' }, body: { consultaId: 'cons_9', type: 'normal' } },
    rCreate
  );
  assert.equal(rCreate.statusCode, 200);
  const v2Token = rCreate.body.shortCode;

  const rV2Ok = createMockRes();
  await resolveHandler(
    { method: 'GET', headers: { 'x-forwarded-for': '198.51.100.51' }, query: { code: v2Token } },
    rV2Ok
  );
  assert.equal(rV2Ok.statusCode, 200);
  assert.equal(rV2Ok.body.legacyTransition, false);
  assert.equal(rV2Ok.body.consulta.answers.diagnosticoFisioterapeutico, 'Esguince grado 1');

  // Cabeceras de seguridad obligatorias
  assert.ok(String(rV2Ok.headers['cache-control']).includes('no-store'));
  assert.ok(String(rV2Ok.headers['x-robots-tag']).includes('noindex'));
  assert.equal(rV2Ok.headers['referrer-policy'], 'no-referrer');

  // 0 exposición de PII sensible ni IDs internos
  const serialized = JSON.stringify(rV2Ok.body);
  assert.equal(serialized.includes('sofia.privada@example.com'), false);
  assert.equal(serialized.includes('2229998888'), false);
  assert.equal(serialized.includes('2221112222'), false);
  assert.equal(serialized.includes('secret-qr-999'), false);
  assert.equal(rV2Ok.body.consultaId, undefined);
  assert.equal(rV2Ok.body.clienteId, undefined);
});

// 8. Control de acceso real en /compartir/consulta/[consultaId] (loadAuthorizedConsultaForShare)
await test('/compartir/consulta/[consultaId]: bloquea anónimos (401), ajenos/sin permiso clínico (403) y permite titular o staff clínico', async () => {
  const shareModuleSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/pages/compartir/consulta/[consultaId].js'),
    'utf8'
  );
  assert.equal(shareModuleSrc.includes('getServerSideProps'), true);
  assert.equal(shareModuleSrc.includes('getDoc(doc(db,'), false, 'No debe leer consultas directo desde el navegador');
  assert.equal(shareModuleSrc.includes('loadAuthorizedConsultaForShare'), true);

  const db = createInMemoryAdminDb({
    clientes: {
      cli_owner: { nombre: 'Titular', apellidoPaterno: 'Real', email: 't@eliseos.mx', status: 'active', activo: true, portalAccessEnabled: true },
      cli_other: { nombre: 'Otro', apellidoPaterno: 'Usuario', email: 'o@eliseos.mx', status: 'active', activo: true, portalAccessEnabled: true },
    },
    portalUserCredentials: {
      cli_owner: buildPortalCredentialsDoc({ userId: 'cli_owner', email: 't@eliseos.mx', password: 'Password2026!' }),
      cli_other: buildPortalCredentialsDoc({ userId: 'cli_other', email: 'o@eliseos.mx', password: 'Password2026!' }),
    },
    consultas: {
      cons_privada: { clienteId: 'cli_owner', type: 'normal', answers: { diagnosticoMedico: 'Confidencial' } },
    },
  });

  const ownerSession = await createPortalSession('cli_owner', db);
  const otherSession = await createPortalSession('cli_other', db);
  const noInternal = async () => ({ authenticated: false, user: null });

  // 8a. Anónimo -> 401 y 0 PHI
  const resAnon = createMockRes();
  const rAnon = await loadAuthorizedConsultaForShare(
    { req: { headers: {} }, res: resAnon, params: { consultaId: 'cons_privada' } },
    { adminDb: db, verifyServerSession: noInternal }
  );
  assert.equal(resAnon.statusCode, 401);
  assert.equal(rAnon.props.unauthorized, true);
  assert.equal(rAnon.props.consulta, null);

  // 8b. Otro miembro del portal (IDOR) -> 403 y 0 PHI
  const resOther = createMockRes();
  const rOther = await loadAuthorizedConsultaForShare(
    { req: { headers: { cookie: `${PORTAL_COOKIE_NAME}=${otherSession.token}` } }, res: resOther, params: { consultaId: 'cons_privada' } },
    { adminDb: db, verifyServerSession: noInternal }
  );
  assert.equal(resOther.statusCode, 403);
  assert.equal(rOther.props.unauthorized, true);
  assert.equal(rOther.props.consulta, null);

  // 8c. Staff sin permiso clínico -> 403 y 0 PHI
  const resNoClin = createMockRes();
  const rNoClin = await loadAuthorizedConsultaForShare(
    { req: { headers: {} }, res: resNoClin, params: { consultaId: 'cons_privada' } },
    {
      adminDb: db,
      verifyServerSession: async () => ({
        authenticated: true,
        user: { uid: 'recep_1', isMaster: false, permissions: { 'clientes.view': true } },
      }),
    }
  );
  assert.equal(resNoClin.statusCode, 403);
  assert.equal(rNoClin.props.consulta, null);

  // 8d. Titular desde el Portal de Atletas -> 200 con consulta
  const resOwner = createMockRes();
  const rOwner = await loadAuthorizedConsultaForShare(
    { req: { headers: { cookie: `${PORTAL_COOKIE_NAME}=${ownerSession.token}` } }, res: resOwner, params: { consultaId: 'cons_privada' } },
    { adminDb: db, verifyServerSession: noInternal }
  );
  assert.equal(rOwner.props.unauthorized, false);
  assert.equal(rOwner.props.consulta.id, 'cons_privada');

  // 8e. Staff con permiso clientes.clinical.view -> 200 con consulta
  const resClin = createMockRes();
  const rClin = await loadAuthorizedConsultaForShare(
    { req: { headers: {} }, res: resClin, params: { consultaId: 'cons_privada' } },
    {
      adminDb: db,
      verifyServerSession: async () => ({ authenticated: true, user: CLINICAL_STAFF }),
    }
  );
  assert.equal(rClin.props.unauthorized, false);
  assert.equal(rClin.props.consulta.id, 'cons_privada');
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
