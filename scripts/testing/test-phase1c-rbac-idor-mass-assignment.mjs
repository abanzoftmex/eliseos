/**
 * Pruebas unitarias y de integración aisladas (100% mocks en memoria, 0 escrituras en Firebase)
 * para FASE 1C — RBAC, Delegación de Permisos, IDOR, Mass Assignment y Admin SDK (Elíseos).
 *
 * Ejecutar: node scripts/testing/test-phase1c-rbac-idor-mass-assignment.mjs
 */

import assert from 'node:assert/strict';

// Variables ficticias exclusivamente en memoria para permitir cargar módulos que
// importan lib/firebase.js sin conectar jamás a Firebase real (todas las ops usan mocks).
process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'test-dummy-api-key-not-real';
process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN = 'test-dummy.firebaseapp.com';
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'test-dummy-project';
process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET = 'test-dummy.appspot.com';
process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID = '000000000000';
process.env.NEXT_PUBLIC_FIREBASE_APP_ID = '1:000000000000:web:000000000000';

const { MASTER_ONLY_DELEGATION_IDS } = await import('../../lib/permissions/catalog.js');
const { getTemplatePermissions } = await import('../../lib/permissions/templates.js');
const { validatePermissionDelegation } = await import('../../lib/permissions/resolver.js');
const { isSafeDocId, pickAllowedFields } = await import('../../lib/server/inputValidation.js');
const { createUserPermissionsHandler } = await import('../../src/pages/api/usuarios/[id]/permisos.js');
const { createCrearPersonalHandler } = await import('../../src/pages/api/directorio/crear-personal.js');
const { createUsuarioByIdHandler } = await import('../../src/pages/api/usuarios/[id].js');
const { createCrearUsuarioHandler } = await import('../../src/pages/api/crear-usuario.js');
const { createDirectorioByIdHandler } = await import('../../src/pages/api/directorio/[id].js');
const { createClienteByIdHandler } = await import('../../src/pages/api/clientes/[id].js');
const {
  createConsultaRapidaHandler,
  buildAllowedConsultaRapidaUpdate,
} = await import('../../src/pages/api/clientes/[id]/consulta-rapida.js');
const {
  canActorViewClinicalSummary,
  applyClinicalProjectionToClientes,
} = await import('../../src/pages/api/clientes/index.js');
const { createMarcarAsistenciaHandler } = await import('../../src/pages/api/admin/clases/marcar-asistencia.js');
const { createShortUrlCreateHandler } = await import('../../src/pages/api/s/create.js');
const { createShortUrlDeleteHandler } = await import('../../src/pages/api/s/delete.js');
const { createReportarPagoHandler } = await import('../../src/pages/api/portal-usuarios/reportar-pago.js');
const { createValidarCargoAbonoHandler } = await import('../../src/pages/api/admin/cargos/validar-abono.js');
const { createValidarClaseAbonoHandler } = await import('../../src/pages/api/admin/clases/validar-abono.js');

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
      async add(data) {
        const ref = makeDocRef(colPath);
        await ref.set(data);
        return ref;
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

function createInMemoryClientFsOps(initialCollections = {}) {
  const store = new Map();
  let autoId = 1;

  for (const [colPath, docs] of Object.entries(initialCollections)) {
    const map = new Map();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, JSON.parse(JSON.stringify(data)));
    }
    store.set(colPath, map);
  }

  function getCol(colPath) {
    if (!store.has(colPath)) store.set(colPath, new Map());
    return store.get(colPath);
  }

  return {
    _store: store,
    db: {},
    collection(_db, ...segments) {
      return { __type: 'col', path: segments.join('/') };
    },
    doc(_db, ...segments) {
      const id = segments[segments.length - 1];
      const colPath = segments.slice(0, -1).join('/');
      return { __type: 'doc', colPath, id };
    },
    where(field, op, value) {
      return { field, op, value };
    },
    query(colRef, ...clauses) {
      return { colRef, clauses };
    },
    serverTimestamp() {
      return 'SERVER_TS';
    },
    async getDoc(docRef) {
      const col = getCol(docRef.colPath);
      const existsVal = col.has(docRef.id);
      const data = existsVal ? JSON.parse(JSON.stringify(col.get(docRef.id))) : undefined;
      return {
        id: docRef.id,
        ref: docRef,
        exists: () => existsVal,
        data: () => data,
      };
    },
    async getDocs(target) {
      const colPath = target.colRef ? target.colRef.path : target.path;
      const clauses = target.clauses || [];
      const col = getCol(colPath);
      const docs = [];
      for (const [id, data] of col.entries()) {
        let match = true;
        for (const c of clauses) {
          const val = c.field === '__name__' ? id : data[c.field];
          if (c.op === '==' && val !== c.value) match = false;
        }
        if (match) {
          docs.push({
            id,
            ref: { __type: 'doc', colPath, id },
            data: () => JSON.parse(JSON.stringify(data)),
          });
        }
      }
      return {
        docs,
        empty: docs.length === 0,
        forEach(cb) {
          docs.forEach(cb);
        },
      };
    },
    async addDoc(colRef, data) {
      const id = `auto_${autoId++}`;
      getCol(colRef.path).set(id, JSON.parse(JSON.stringify(data)));
      return { id, colPath: colRef.path };
    },
    async setDoc(docRef, data) {
      getCol(docRef.colPath).set(docRef.id, JSON.parse(JSON.stringify(data)));
    },
    async updateDoc(docRef, partial) {
      const col = getCol(docRef.colPath);
      const prev = col.get(docRef.id) || {};
      col.set(docRef.id, { ...prev, ...JSON.parse(JSON.stringify(partial)) });
    },
    async deleteDoc(docRef) {
      getCol(docRef.colPath).delete(docRef.id);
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

const ADMIN_OP_ACTOR = {
  uid: 'admin_op_1',
  email: 'adminop@eliseos.mx',
  nombre: 'Admin Operativo',
  isMaster: false,
  permissions: getTemplatePermissions('administrador_operativo'),
};

const SOLO_LECTURA_ACTOR = {
  uid: 'readonly_1',
  email: 'lector@eliseos.mx',
  nombre: 'Solo Lectura',
  isMaster: false,
  permissions: getTemplatePermissions('solo_lectura'),
};

console.log('\n=== Pruebas de RBAC, Delegación, IDOR y Mass Assignment — FASE 1C (Elíseos) ===\n');

// 1. Delegación de permisos: MASTER vs no-MASTER, permisos superiores y autoasignación
await test('Delegación: administrador_operativo sin permisos MASTER-only; validatePermissionDelegation bloquea autoasignación y permisos no poseídos', () => {
  const adminOp = getTemplatePermissions('administrador_operativo');
  for (const restricted of MASTER_ONLY_DELEGATION_IDS) {
    assert.equal(adminOp[restricted], undefined);
  }

  // MASTER delega a tercero -> permitido
  const okMaster = validatePermissionDelegation({
    actorIsMaster: true,
    actorUid: 'master_1',
    targetUid: 'staff_1',
    previousPermissions: {},
    nextPermissions: { 'finanzas.movimientos.delete': true, 'clientes.delete': true },
    requireMasterOnly: true,
  });
  assert.equal(okMaster.allowed, true);

  // Autoasignación bloqueada incluso para MASTER
  const selfDeny = validatePermissionDelegation({
    actorIsMaster: true,
    actorUid: 'master_1',
    targetUid: 'master_1',
    previousPermissions: {},
    nextPermissions: { 'clientes.view': true },
  });
  assert.equal(selfDeny.allowed, false);
  assert.equal(selfDeny.code, 'self_modification_forbidden');

  // No-MASTER intentando asignar permiso que NO posee -> bloqueado
  const higherDeny = validatePermissionDelegation({
    actorIsMaster: false,
    actorUid: 'recep_1',
    targetUid: 'staff_2',
    actorPermissions: { 'clientes.view': true },
    previousPermissions: {},
    nextPermissions: { 'clientes.view': true, 'clientes.delete': true },
  });
  assert.equal(higherDeny.allowed, false);
  assert.equal(higherDeny.code, 'exceeds_actor_permissions');

  // No-MASTER con requireMasterOnly: true -> bloqueado aunque posea el permiso
  const masterOnlyDeny = validatePermissionDelegation({
    actorIsMaster: false,
    actorUid: 'admin_op_1',
    targetUid: 'staff_2',
    actorPermissions: adminOp,
    previousPermissions: {},
    nextPermissions: { 'clientes.view': true },
    requireMasterOnly: true,
  });
  assert.equal(masterOnlyDeny.allowed, false);
  assert.equal(masterOnlyDeny.code, 'master_required');
});

// 2. PUT /api/usuarios/[id]/permisos: solo MASTER, anti-autoasignación, protección MASTER
await test('PUT /api/usuarios/[id]/permisos: solo MASTER puede delegar; bloquea no-MASTER, autoasignación y modificación de MASTER', async () => {
  const db = createInMemoryAdminDb({
    users: {
      staff_1: { email: 'staff1@eliseos.mx', activo: true, permissions: {}, directorioId: 'dir_1' },
      master_2: { email: 'master2@eliseos.mx', activo: true, isMaster: true },
    },
    directorio: {
      dir_1: { userId: 'staff_1', nombre: 'Staff Uno' },
    },
  });
  const authSvc = {
    async getUser(uid) {
      if (uid === 'master_2') return { uid, email: 'master2@eliseos.mx', customClaims: { isMaster: true } };
      return { uid, email: 'staff1@eliseos.mx', customClaims: { isMaster: false } };
    },
  };

  // No-MASTER (incluso si el mock de middleware le dejara pasar) -> 403
  const nonMasterHandler = createUserPermissionsHandler({
    adminDb: db,
    adminAuth: authSvc,
    requireAnyPermission: async () => ({
      ...ADMIN_OP_ACTOR,
      permissions: { ...ADMIN_OP_ACTOR.permissions, 'directorio.managePermissions': true },
    }),
  });
  const rNonMaster = createMockRes();
  await nonMasterHandler(
    { method: 'PUT', query: { id: 'staff_1' }, body: { permissions: { 'clientes.view': true } } },
    rNonMaster
  );
  assert.equal(rNonMaster.statusCode, 403);

  // Usuario sin permiso (403 desde requireAnyPermission)
  const noPermHandler = createUserPermissionsHandler({
    adminDb: db,
    adminAuth: authSvc,
    requireAnyPermission: async (_req, res) => {
      res.status(403).json({ success: false, error: 'Sin permiso' });
      return null;
    },
  });
  const rNoPerm = createMockRes();
  await noPermHandler(
    { method: 'PUT', query: { id: 'staff_1' }, body: { permissions: { 'clientes.view': true } } },
    rNoPerm
  );
  assert.equal(rNoPerm.statusCode, 403);

  // MASTER: autoasignación -> 403
  const masterHandler = createUserPermissionsHandler({
    adminDb: db,
    adminAuth: authSvc,
    requireAnyPermission: async () => MASTER_ACTOR,
  });
  const rSelf = createMockRes();
  await masterHandler(
    { method: 'PUT', query: { id: MASTER_ACTOR.uid }, body: { permissions: { 'clientes.view': true } } },
    rSelf
  );
  assert.equal(rSelf.statusCode, 403);

  // MASTER: modificar a otro MASTER -> 403
  const rOtherMaster = createMockRes();
  await masterHandler(
    { method: 'PUT', query: { id: 'master_2' }, body: { permissions: {} } },
    rOtherMaster
  );
  assert.equal(rOtherMaster.statusCode, 403);

  // MASTER: delegación legítima a staff_1 -> 200
  const rOk = createMockRes();
  await masterHandler(
    {
      method: 'PUT',
      query: { id: 'staff_1' },
      body: { permissionTemplate: 'recepcion', permissions: { 'clientes.view': true } },
    },
    rOk
  );
  assert.equal(rOk.statusCode, 200);
  assert.equal(rOk.body.data.permissions['clientes.view'], true);
});

// 3. GET /api/usuarios/[id]/permisos (SEC-15): IDOR de lectura de permisos y cuentas MASTER
await test('GET /api/usuarios/[id]/permisos: bloquea lectura de MASTER y ajenos a solo_lectura; permite propios y a MASTER', async () => {
  const db = createInMemoryAdminDb({
    users: {
      readonly_1: { email: 'lector@eliseos.mx', activo: true, directorioId: 'dir_r', permissions: { 'directorio.view': true }, permissionModelVersion: 2 },
      staff_1: { email: 'staff1@eliseos.mx', activo: true, directorioId: 'dir_1', permissions: { 'ventas.view': true }, permissionModelVersion: 2 },
      config_only: { email: 'cfg@eliseos.mx', activo: true, permissions: { 'dashboard.view': true }, permissionModelVersion: 2 },
      master_2: { email: 'master2@eliseos.mx', activo: true, isMaster: true },
    },
  });
  const authSvc = {
    async getUser(uid) {
      if (uid === 'master_2') return { uid, email: 'master2@eliseos.mx', customClaims: { isMaster: true } };
      return { uid, email: `${uid}@eliseos.mx`, customClaims: { isMaster: false } };
    },
  };

  const readonlyHandler = createUserPermissionsHandler({
    adminDb: db,
    adminAuth: authSvc,
    requireAnyPermission: async () => SOLO_LECTURA_ACTOR,
  });

  // Leer MASTER -> 403
  const rMaster = createMockRes();
  await readonlyHandler({ method: 'GET', query: { id: 'master_2' } }, rMaster);
  assert.equal(rMaster.statusCode, 403);

  // Leer cuenta ajena a directorio -> 403
  const rCfg = createMockRes();
  await readonlyHandler({ method: 'GET', query: { id: 'config_only' } }, rCfg);
  assert.equal(rCfg.statusCode, 403);

  // solo_lectura intentando leer permisos de otro staff -> 403
  const rOtherStaff = createMockRes();
  await readonlyHandler({ method: 'GET', query: { id: 'staff_1' } }, rOtherStaff);
  assert.equal(rOtherStaff.statusCode, 403);

  // Usuario leyendo sus PROPIOS permisos -> 200
  const rOwn = createMockRes();
  await readonlyHandler({ method: 'GET', query: { id: SOLO_LECTURA_ACTOR.uid } }, rOwn);
  assert.equal(rOwn.statusCode, 200);
  assert.equal(rOwn.body.data.uid, SOLO_LECTURA_ACTOR.uid);

  // MASTER leyendo cualquier cuenta -> 200
  const masterHandler = createUserPermissionsHandler({
    adminDb: db,
    adminAuth: authSvc,
    requireAnyPermission: async () => MASTER_ACTOR,
  });
  const rMasterOk = createMockRes();
  await masterHandler({ method: 'GET', query: { id: 'master_2' } }, rMasterOk);
  assert.equal(rMasterOk.statusCode, 200);
  assert.equal(rMasterOk.body.data.isMaster, true);
});

// 4. Escalamiento indirecto vía POST /api/directorio/crear-personal, PATCH /api/usuarios/[id] y POST /api/crear-usuario
await test('Escalamiento indirecto: bloquea asignación de permisos/roles por no-MASTER y autoasignación de rol en /api/usuarios/[id]', async () => {
  const db = createInMemoryAdminDb({
    users: {
      admin_op_1: { email: 'adminop@eliseos.mx', rol: 'personal', activo: true, permissions: {} },
      staff_1: { email: 'staff1@eliseos.mx', rol: 'personal', activo: true, permissions: {} },
    },
  });
  const authSvc = {
    async getUser(uid) {
      return { uid, email: `${uid}@eliseos.mx`, customClaims: { isMaster: false } };
    },
    async getUserByEmail() {
      const e = new Error('not found');
      e.code = 'auth/user-not-found';
      throw e;
    },
    async createUser({ email }) {
      return { uid: 'uid_new_1', email };
    },
    async setCustomUserClaims() {},
    async updateUser() {},
    async revokeRefreshTokens() {},
    async deleteUser() {},
  };

  // crear-personal: no-MASTER intentando asignar plantilla o permisos -> 403
  const crearPersonalNonMaster = createCrearPersonalHandler({
    adminDb: db,
    adminAuth: authSvc,
    serverTimestamp: () => 'TS',
    requirePermission: async () => ADMIN_OP_ACTOR,
  });
  const rCpPerms = createMockRes();
  await crearPersonalNonMaster(
    {
      method: 'POST',
      body: {
        nombre: 'Juan',
        apellidoPaterno: 'Pérez',
        email: 'juan@eliseos.mx',
        password: 'Password2026!',
        confirmPassword: 'Password2026!',
        permissionTemplate: 'finanzas_contador',
        permissions: { 'finanzas.dashboard.view': true },
      },
    },
    rCpPerms
  );
  assert.equal(rCpPerms.statusCode, 403);

  // PATCH /api/usuarios/[id]: autoasignación de rol -> 403
  const userPatchNonMaster = createUsuarioByIdHandler({
    adminDb: db,
    adminAuth: authSvc,
    requirePermission: async () => ADMIN_OP_ACTOR,
  });
  const rSelfRole = createMockRes();
  await userPatchNonMaster(
    { method: 'PATCH', query: { id: ADMIN_OP_ACTOR.uid }, body: { rol: 'admin' } },
    rSelfRole
  );
  assert.equal(rSelfRole.statusCode, 403);

  // PATCH /api/usuarios/[id]: no-MASTER intentando escalar rol de tercero -> 403
  const rIndirectRole = createMockRes();
  await userPatchNonMaster(
    { method: 'PATCH', query: { id: 'staff_1' }, body: { rol: 'medico' } },
    rIndirectRole
  );
  assert.equal(rIndirectRole.statusCode, 403);

  // PATCH /api/usuarios/[id]: Mass Assignment de isMaster o permissions -> 403
  const rMassUser = createMockRes();
  await userPatchNonMaster(
    { method: 'PATCH', query: { id: 'staff_1' }, body: { isMaster: true } },
    rMassUser
  );
  assert.equal(rMassUser.statusCode, 403);

  // POST /api/crear-usuario: no-MASTER intentando crear usuario con rol -> 403
  const crearUsuarioNonMaster = createCrearUsuarioHandler({
    adminDb: db,
    adminAuth: authSvc,
    serverTimestamp: () => 'TS',
    requirePermission: async () => ADMIN_OP_ACTOR,
  });
  const rCu = createMockRes();
  await crearUsuarioNonMaster(
    {
      method: 'POST',
      body: { nombre: 'Ana', email: 'ana@eliseos.mx', password: 'Password2026!', rol: 'coach' },
    },
    rCu
  );
  assert.equal(rCu.statusCode, 403);

  // PATCH /api/usuarios/[id]: MASTER sí puede cambiar rol de tercero -> 200
  const userPatchMaster = createUsuarioByIdHandler({
    adminDb: db,
    adminAuth: authSvc,
    requirePermission: async () => MASTER_ACTOR,
  });
  const rMasterRoleOk = createMockRes();
  await userPatchMaster(
    { method: 'PATCH', query: { id: 'staff_1' }, body: { rol: 'coach' } },
    rMasterRoleOk
  );
  assert.equal(rMasterRoleOk.statusCode, 200);
  assert.equal(db._store.get('users').get('staff_1').permissionTemplate, 'coach');
});

// 5. IDOR y protección MASTER en /api/directorio/[id]
await test('/api/directorio/[id]: oculta permisos MASTER en GET y bloquea edición de ficha MASTER por no-MASTER', async () => {
  const db = createInMemoryAdminDb({
    directorio: {
      dir_master: { userId: 'Zy7ZqJtG_master', nombre: 'Master', apellidoPaterno: 'User', email: 'gabo.hernandez09@gmail.com' },
    },
    users: {
      Zy7ZqJtG_master: { email: 'gabo.hernandez09@gmail.com', isMaster: true, activo: true, permissionTemplate: null },
    },
  });

  const nonMasterDir = createDirectorioByIdHandler({
    adminDb: db,
    requirePermission: async () => ADMIN_OP_ACTOR,
  });

  const rGet = createMockRes();
  await nonMasterDir({ method: 'GET', query: { id: 'dir_master' } }, rGet);
  assert.equal(rGet.statusCode, 200);
  assert.deepEqual(rGet.body.data.accountSummary.permissions, {});

  const rPut = createMockRes();
  await nonMasterDir(
    { method: 'PUT', query: { id: 'dir_master' }, body: { nombre: 'Hack', apellidoPaterno: 'Test' } },
    rPut
  );
  assert.equal(rPut.statusCode, 403);
});

// 6. IDOR cross-cliente y Mass Assignment en /api/clientes/[id]/consulta-rapida (SEC-13)
await test('/api/clientes/[id]/consulta-rapida: bloquea IDOR cross-cliente en PUT/DELETE y Mass Assignment de clienteId', async () => {
  const db = createInMemoryAdminDb({
    clientes: {
      cliente_A: { nombre: 'Cliente A' },
      cliente_B: { nombre: 'Cliente B' },
    },
    consultasRapidas: {
      cr_de_B: {
        clienteId: 'cliente_B',
        fechaEvaluacion: '2026-12-20',
        diagnosticoMedico: 'Original B',
      },
    },
  });

  const handler = createConsultaRapidaHandler({
    adminDb: db,
    serverTimestamp: () => 'SERVER_TS',
    requirePermission: async () => ADMIN_OP_ACTOR,
  });

  // IDOR PUT: ruta de cliente_A intentando editar consulta de cliente_B -> 403
  const rIdorPut = createMockRes();
  await handler(
    {
      method: 'PUT',
      query: { id: 'cliente_A' },
      body: { consultaId: 'cr_de_B', diagnosticoMedico: 'Hackeado' },
    },
    rIdorPut
  );
  assert.equal(rIdorPut.statusCode, 403);
  assert.equal(db._store.get('consultasRapidas').get('cr_de_B').diagnosticoMedico, 'Original B');

  // IDOR DELETE: ruta de cliente_A intentando borrar consulta de cliente_B -> 403
  const rIdorDel = createMockRes();
  await handler(
    {
      method: 'DELETE',
      query: { id: 'cliente_A' },
      body: { consultaId: 'cr_de_B' },
    },
    rIdorDel
  );
  assert.equal(rIdorDel.statusCode, 403);
  assert.equal(db._store.get('consultasRapidas').has('cr_de_B'), true);

  // Legítimo PUT sobre cliente_B con intento de Mass Assignment -> solo guarda campos permitidos
  const rLegitPut = createMockRes();
  await handler(
    {
      method: 'PUT',
      query: { id: 'cliente_B' },
      body: {
        consultaId: 'cr_de_B',
        diagnosticoMedico: 'Actualizado B',
        clienteId: 'cliente_HACK',
        isMaster: true,
        campoInventado: 'evil',
      },
    },
    rLegitPut
  );
  assert.equal(rLegitPut.statusCode, 200);
  const stored = db._store.get('consultasRapidas').get('cr_de_B');
  assert.equal(stored.diagnosticoMedico, 'Actualizado B');
  assert.equal(stored.clienteId, 'cliente_B');
  assert.equal(stored.isMaster, undefined);
  assert.equal(stored.campoInventado, undefined);

  // Verificar whitelist pura
  const cleanUpdate = buildAllowedConsultaRapidaUpdate({
    clienteId: 'hack',
    createdAt: 'hack',
    descripcion: '  Dolor lumbar  ',
  });
  assert.deepEqual(cleanUpdate, { descripcion: 'Dolor lumbar' });
});

// 7. Mass Assignment y bypass clientes.access.manage en PUT /api/clientes/[id] (SEC-13)
await test('PUT /api/clientes/[id]: aplica whitelist estricta (bloquea Mass Assignment) y exige clientes.access.manage para suspender', async () => {
  const db = createInMemoryAdminDb({
    clientes: {
      cli_1: {
        nombre: 'Sofía',
        apellidoPaterno: 'Luna',
        email: 'sofia@eliseos.mx',
        status: 'active',
        activo: true,
        portalAccessEnabled: true,
        qrToken: 'token-original-123',
        createdBy: 'master_1',
        tipo: 'cliente',
      },
    },
  });

  const editOnlyActor = {
    uid: 'recep_1',
    email: 'recep@eliseos.mx',
    isMaster: false,
    permissions: { 'clientes.view': true, 'clientes.edit': true },
  };

  const handler = createClienteByIdHandler({
    adminDb: db,
    requirePermission: async () => editOnlyActor,
  });

  // Intento de Mass Assignment junto con campo legítimo `nombre`
  const rMass = createMockRes();
  await handler(
    {
      method: 'PUT',
      query: { id: 'cli_1' },
      body: {
        nombre: 'Sofía Editada',
        portalAccessEnabled: false,
        qrToken: 'token-hacked',
        isMaster: true,
        rol: 'admin',
        permissions: { 'configuracion.users.manage': true },
        createdBy: 'attacker',
        tipo: 'admin',
      },
    },
    rMass
  );
  assert.equal(rMass.statusCode, 200);
  const stored = db._store.get('clientes').get('cli_1');
  assert.equal(stored.nombre, 'Sofía Editada');
  assert.equal(stored.portalAccessEnabled, true);
  assert.equal(stored.qrToken, 'token-original-123');
  assert.equal(stored.isMaster, undefined);
  assert.equal(stored.rol, undefined);
  assert.equal(stored.permissions, undefined);
  assert.equal(stored.createdBy, 'master_1');
  assert.equal(stored.tipo, 'cliente');

  // Solo campos prohibidos -> 400
  const rOnlyForbidden = createMockRes();
  await handler(
    {
      method: 'PUT',
      query: { id: 'cli_1' },
      body: { isMaster: true, qrToken: 'hack' },
    },
    rOnlyForbidden
  );
  assert.equal(rOnlyForbidden.statusCode, 400);

  // Intento de suspender (status: 'inactive') sin permiso clientes.access.manage -> 403
  const rBypassAccess = createMockRes();
  await handler(
    {
      method: 'PUT',
      query: { id: 'cli_1' },
      body: { status: 'inactive' },
    },
    rBypassAccess
  );
  assert.equal(rBypassAccess.statusCode, 403);
  assert.equal(db._store.get('clientes').get('cli_1').status, 'active');
});

// 8. Aislamiento PHI en GET /api/clientes (SEC-16)
await test('GET /api/clientes: omite ultimaConsulta (PHI) a roles sin clientes.clinical.view y la conserva para clínico/MASTER', () => {
  const sample = [
    { id: 'c1', nombre: 'Ana', ultimaConsulta: { diagnostico: 'Tendinitis', objetivo: 'Rehab' } },
  ];

  const recepActor = { isMaster: false, permissions: { 'clientes.view': true } };
  assert.equal(canActorViewClinicalSummary(recepActor), false);
  const stripped = applyClinicalProjectionToClientes(sample, recepActor);
  assert.equal(stripped[0].ultimaConsulta, undefined);
  assert.equal(stripped[0].nombre, 'Ana');

  const clinActor = { isMaster: false, permissions: { 'clientes.clinical.view': true } };
  assert.equal(canActorViewClinicalSummary(clinActor), true);
  const kept = applyClinicalProjectionToClientes(sample, clinActor);
  assert.equal(kept[0].ultimaConsulta.diagnostico, 'Tendinitis');

  assert.equal(canActorViewClinicalSummary(MASTER_ACTOR), true);
});

// 9. Path Injection y enum en POST /api/admin/clases/marcar-asistencia (SEC-14)
await test('POST /api/admin/clases/marcar-asistencia: bloquea Path Injection en collectionName y status fuera de enum', async () => {
  const db = createInMemoryAdminDb({
    'clientes/cli_1/clasesAsignadas': {
      asig_1: { estado: 'activa' },
    },
  });

  const handler = createMarcarAsistenciaHandler({
    adminDb: db,
    serverTimestamp: () => 'SERVER_TS',
    requirePermission: async () => ADMIN_OP_ACTOR,
  });

  // Path injection en collectionName -> 400
  const rBadCol = createMockRes();
  await handler(
    { method: 'POST', body: { userId: 'cli_1', assignmentId: 'asig_1', status: 'asistida', collectionName: 'users' } },
    rBadCol
  );
  assert.equal(rBadCol.statusCode, 400);

  // Path traversal en userId -> 400
  const rTraversal = createMockRes();
  await handler(
    { method: 'POST', body: { userId: '../users/u1', assignmentId: 'asig_1', status: 'asistida', collectionName: 'clientes' } },
    rTraversal
  );
  assert.equal(rTraversal.statusCode, 400);

  // Status inválido -> 400
  const rBadStatus = createMockRes();
  await handler(
    { method: 'POST', body: { userId: 'cli_1', assignmentId: 'asig_1', status: 'hacked_status', collectionName: 'clientes' } },
    rBadStatus
  );
  assert.equal(rBadStatus.statusCode, 400);

  // Solicitud legítima -> 200
  const rOk = createMockRes();
  await handler(
    { method: 'POST', body: { userId: 'cli_1', assignmentId: 'asig_1', status: 'asistida', collectionName: 'clientes' } },
    rOk
  );
  assert.equal(rOk.statusCode, 200);
  assert.equal(db._store.get('clientes/cli_1/clasesAsignadas').get('asig_1').estado, 'asistida');
});

// 10. RBAC y existencia de consulta en /api/s/create y /api/s/delete (SEC-10)
await test('/api/s/create y /api/s/delete: exigen clientes.clinical.edit, validan type y existencia de consultaId', async () => {
  const db = createInMemoryAdminDb({
    consultas: {
      cons_real_1: { clienteId: 'cli_1', type: 'normal' },
    },
  });

  // Sin permiso clínico -> 403
  const deny403 = async (_req, res) => {
    res.status(403).json({ error: 'Sin permiso' });
    return null;
  };
  const rCreateDeny = createMockRes();
  await createShortUrlCreateHandler({ adminDb: db, requirePermission: deny403 })(
    { method: 'POST', body: { consultaId: 'cons_real_1', type: 'normal' } },
    rCreateDeny
  );
  assert.equal(rCreateDeny.statusCode, 403);

  const rDelDeny = createMockRes();
  await createShortUrlDeleteHandler({ adminDb: db, requirePermission: deny403 })(
    { method: 'DELETE', body: { consultaId: 'cons_real_1' } },
    rDelDeny
  );
  assert.equal(rDelDeny.statusCode, 403);

  // Con permiso clínico
  const createHandler = createShortUrlCreateHandler({
    adminDb: db,
    requirePermission: async () => ADMIN_OP_ACTOR,
  });

  // Tipo inválido -> 400
  const rBadType = createMockRes();
  await createHandler({ method: 'POST', body: { consultaId: 'cons_real_1', type: 'evil' } }, rBadType);
  assert.equal(rBadType.statusCode, 400);

  // Consulta inexistente -> 404
  const rMissing = createMockRes();
  await createHandler({ method: 'POST', body: { consultaId: 'cons_no_existe', type: 'normal' } }, rMissing);
  assert.equal(rMissing.statusCode, 404);

  // Consulta existente -> 200 y guarda createdBy (bajo hash del token, nunca token plano)
  const rCreateOk = createMockRes();
  await createHandler(
    { method: 'POST', headers: { origin: 'http://localhost:3000' }, body: { consultaId: 'cons_real_1', type: 'normal' } },
    rCreateOk
  );
  assert.equal(rCreateOk.statusCode, 200);
  const storedShortDocs = Array.from(db._store.get('shortUrls').values());
  assert.equal(storedShortDocs.length, 1);
  assert.equal(storedShortDocs[0].createdBy, ADMIN_OP_ACTOR.uid);

  // Delete (revoca) con permiso clínico -> 200
  const deleteHandler = createShortUrlDeleteHandler({
    adminDb: db,
    requirePermission: async () => ADMIN_OP_ACTOR,
  });
  const rDelOk = createMockRes();
  await deleteHandler({ method: 'DELETE', body: { consultaId: 'cons_real_1' } }, rDelOk);
  assert.equal(rDelOk.statusCode, 200);
});

// 11. IDOR financiero y Mass Assignment en /api/portal-usuarios/reportar-pago y /api/admin/*/validar-abono
await test('Finanzas/Portal: reportar-pago impide IDOR/Mass Assignment y validar-abono bloquea userType/IDs inválidos', async () => {
  const db = createInMemoryAdminDb({
    'clientes/member_A/clasesAsignadas': {
      asig_A: { idClase: 'clase_1', precio: 200, abonosReportados: [] },
    },
    'clientes/member_B/clasesAsignadas': {
      asig_B: { idClase: 'clase_2', precio: 300, abonosReportados: [] },
    },
  });
  db.runTransaction = async (fn) => {
    const tx = {
      get: (ref) => ref.get(),
      update: (ref, data) => ref.update(data),
      set: (ref, data, opts) => ref.set(data, opts),
    };
    return fn(tx);
  };

  const mockPaymentSvc = {
    async validateAbono() {
      return { success: true };
    },
    async rejectAbono() {
      return { success: true };
    },
  };

  const reportHandler = createReportarPagoHandler({
    adminDb: db,
    requirePortalSession: async () => ({ userId: 'member_A', collectionName: 'clientes', userType: 'cliente' }),
  });

  // IDOR: member_A intenta reportar pago sobre asig_B (aunque mande userId: 'member_B' en body) -> 404
  const rIdorFin = createMockRes();
  await reportHandler(
    {
      method: 'POST',
      body: {
        userId: 'member_B',
        assignmentId: 'asig_B',
        amount: 100,
        evidenceUrl: 'https://storage.googleapis.com/eliseos/comprobante.jpg',
      },
    },
    rIdorFin
  );
  assert.equal(rIdorFin.statusCode, 404);

  // Path traversal en assignmentId -> 400
  const rTrav = createMockRes();
  await reportHandler(
    {
      method: 'POST',
      body: {
        assignmentId: '../member_B/clasesAsignadas/asig_B',
        amount: 100,
        evidenceUrl: 'https://storage.googleapis.com/eliseos/comprobante.jpg',
      },
    },
    rTrav
  );
  assert.equal(rTrav.statusCode, 400);

  // Legítimo sobre asig_A con intento de Mass Assignment -> solo guarda estado pendiente, nunca validado ni isPaid
  const rOk = createMockRes();
  await reportHandler(
    {
      method: 'POST',
      body: {
        assignmentId: 'asig_A',
        amount: 150,
        evidenceUrl: 'https://storage.googleapis.com/eliseos/comprobante.jpg',
        notes: 'Transferencia SPEI',
        status: 'validado',
        isPaid: true,
        userId: 'member_B',
      },
    },
    rOk
  );
  assert.equal(rOk.statusCode, 200);
  const updatedA = db._store.get('clientes/member_A/clasesAsignadas').get('asig_A');
  assert.equal(updatedA.isPaid, undefined);
  assert.equal(updatedA.paymentPendingValidation, true);
  assert.equal(updatedA.abonosReportados[0].estado, 'pendiente');
  assert.equal(updatedA.abonosReportados[0].monto, 150);

  // validar-abono (cargos y clases): rechazan userType inválido y path traversal
  const cargoValHandler = createValidarCargoAbonoHandler({
    requirePermission: async () => ADMIN_OP_ACTOR,
    validarCargoAbono: async () => ({ success: true }),
  });
  const rBadCargoType = createMockRes();
  await cargoValHandler(
    { method: 'POST', body: { userId: 'cli_1', userType: 'users', cargoId: 'c1', abonoId: 'a1', action: 'validate' } },
    rBadCargoType
  );
  assert.equal(rBadCargoType.statusCode, 400);

  const claseValHandler = createValidarClaseAbonoHandler({
    requirePermission: async () => ADMIN_OP_ACTOR,
    paymentService: mockPaymentSvc,
  });
  const rBadClaseId = createMockRes();
  await claseValHandler(
    { method: 'POST', body: { userId: 'cli_1/../../users', userType: 'cliente', assignmentId: 'a1', abonoId: 'ab1', action: 'validate' } },
    rBadClaseId
  );
  assert.equal(rBadClaseId.statusCode, 400);

  // Helpers puros de validación
  assert.equal(isSafeDocId('valid_doc-123'), true);
  assert.equal(isSafeDocId('../escape'), false);
  assert.deepEqual(pickAllowedFields({ a: 1, b: 2, evil: 3 }, ['a']), { a: 1 });
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
