/**
 * Pruebas unitarias y de integración (mocks en memoria, sin escrituras en Firestore real)
 * para Horarios Laborales Habituales de Coaches en Elíseos.
 */

import assert from 'node:assert/strict';
import {
  WEEK_DAYS,
  isCoachEmployee,
  createEmptySchedule,
  validateCoachSchedule,
  formatScheduleSummary,
  copyDaySchedule,
  resetDaySchedule,
  hasConfiguredSchedule,
  hasScheduleChanged,
} from '../../lib/schedules/coachSchedule.js';
import {
  PERMISSIONS_BY_ID,
  ROUTE_PERMISSION_MAP,
} from '../../lib/permissions/catalog.js';
import { getTemplateById } from '../../lib/permissions/templates.js';
import { resolveEffectivePermissions } from '../../lib/permissions/resolver.js';
import { createCrearPersonalHandler } from '../../src/pages/api/directorio/crear-personal.js';
import { createCoachHorarioHandler } from '../../src/pages/api/directorio/[id]/horario.js';
import { createCoachHorariosListHandler } from '../../src/pages/api/directorio/horarios.js';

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
  const res = {
    statusCode: 200,
    body: null,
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

function createInMemoryFirestore(initialCollections = {}) {
  const store = new Map();
  let autoIdCounter = 1;

  for (const [colName, docs] of Object.entries(initialCollections)) {
    const colMap = new Map();
    for (const [docId, docData] of Object.entries(docs)) {
      colMap.set(docId, JSON.parse(JSON.stringify(docData)));
    }
    store.set(colName, colMap);
  }

  function getCollectionMap(path) {
    if (!store.has(path)) {
      store.set(path, new Map());
    }
    return store.get(path);
  }

  function makeDocRef(colPath, docId) {
    const id = docId || `auto_${autoIdCounter++}`;
    return {
      id,
      _colPath: colPath,
      async get() {
        const col = getCollectionMap(colPath);
        const exists = col.has(id);
        const data = exists ? JSON.parse(JSON.stringify(col.get(id))) : undefined;
        return {
          id,
          exists,
          data: () => data,
        };
      },
      async set(data) {
        getCollectionMap(colPath).set(id, JSON.parse(JSON.stringify(data)));
      },
      async update(partial) {
        const col = getCollectionMap(colPath);
        const prev = col.get(id) || {};
        col.set(id, { ...prev, ...JSON.parse(JSON.stringify(partial)) });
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
      orderBy(field, dir = 'asc') {
        return {
          limit(n) {
            return {
              async get() {
                const col = getCollectionMap(colPath);
                const items = Array.from(col.entries()).map(([id, data]) => ({
                  id,
                  data: () => JSON.parse(JSON.stringify(data)),
                }));
                items.sort((a, b) => {
                  const av = String(a.data()[field] || '');
                  const bv = String(b.data()[field] || '');
                  return dir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
                });
                const sliced = items.slice(0, n);
                return { docs: sliced, empty: sliced.length === 0 };
              },
            };
          },
          async get() {
            const col = getCollectionMap(colPath);
            const items = Array.from(col.entries()).map(([id, data]) => ({
              id,
              data: () => JSON.parse(JSON.stringify(data)),
            }));
            items.sort((a, b) => {
              const av = String(a.data()[field] || '');
              const bv = String(b.data()[field] || '');
              return dir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
            });
            return { docs: items, empty: items.length === 0 };
          },
        };
      },
      where(field, op, value) {
        return {
          limit(n) {
            return {
              async get() {
                const col = getCollectionMap(colPath);
                const matches = [];
                for (const [id, data] of col.entries()) {
                  if (op === '==' && data[field] === value) {
                    matches.push({ id, data: () => JSON.parse(JSON.stringify(data)) });
                  }
                }
                const sliced = matches.slice(0, n);
                return { docs: sliced, empty: sliced.length === 0 };
              },
            };
          },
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
        set(ref, data) {
          ops.push(() => ref.set(data));
        },
        update(ref, data) {
          ops.push(() => ref.update(data));
        },
        async commit() {
          for (const op of ops) {
            await op();
          }
        },
      };
    },
  };
}

function makeStandard5DaySchedule() {
  const sched = createEmptySchedule();
  for (const d of ['lunes', 'martes', 'miercoles', 'jueves', 'viernes']) {
    sched[d] = { activo: true, horaInicio: '07:00', horaFin: '15:00' };
  }
  return sched;
}

console.log('\n=== Pruebas de Horarios Laborales de Coaches (Elíseos) ===\n');

// 1. Validación de horario de 5 días con descanso
await test('Horario de 5 días (Lun-Vie 07:00-15:00) y 2 días de descanso se valida y agrupa correctamente', () => {
  const sched = makeStandard5DaySchedule();
  const res = validateCoachSchedule(sched);
  assert.equal(res.valid, true);
  assert.equal(res.activeDaysCount, 5);
  assert.equal(hasConfiguredSchedule(res.normalized), true);

  const summary = formatScheduleSummary(res.normalized);
  assert.equal(summary.configured, true);
  assert.equal(summary.activeGroups.length, 1);
  assert.equal(summary.activeGroups[0].label, 'Lunes a Viernes');
  assert.equal(summary.activeGroups[0].rangeText, '07:00 – 15:00');
  assert.deepEqual(summary.restDays, ['Sábado', 'Domingo']);
});

// 2. Horario de 7 días con horas distintas por día
await test('Horario de 7 días con intervalos distintos solo agrupa días consecutivos idénticos', () => {
  const sched = {
    lunes: { activo: true, horaInicio: '07:00', horaFin: '15:00' },
    martes: { activo: true, horaInicio: '07:00', horaFin: '15:00' },
    miercoles: { activo: true, horaInicio: '09:00', horaFin: '17:00' },
    jueves: { activo: true, horaInicio: '07:00', horaFin: '15:00' },
    viernes: { activo: true, horaInicio: '07:00', horaFin: '13:00' },
    sabado: { activo: true, horaInicio: '08:00', horaFin: '12:00' },
    domingo: { activo: true, horaInicio: '08:00', horaFin: '12:00' },
  };
  const res = validateCoachSchedule(sched);
  assert.equal(res.valid, true);
  assert.equal(res.activeDaysCount, 7);

  const summary = formatScheduleSummary(res.normalized);
  assert.equal(summary.activeGroups.length, 5);
  assert.equal(summary.activeGroups[0].label, 'Lunes y Martes');
  assert.equal(summary.activeGroups[1].label, 'Miércoles');
  assert.equal(summary.activeGroups[2].label, 'Jueves');
  assert.equal(summary.activeGroups[3].label, 'Viernes');
  assert.equal(summary.activeGroups[4].label, 'Sábado y Domingo');
  assert.deepEqual(summary.restDays, []);
});

// 3. Validaciones de error: horas incompletas, entrada >= salida, días faltantes
await test('Rechaza día activo sin ambas horas, entrada >= salida y días faltantes', () => {
  const missingEnd = makeStandard5DaySchedule();
  missingEnd.lunes = { activo: true, horaInicio: '07:00', horaFin: '' };
  const r1 = validateCoachSchedule(missingEnd);
  assert.equal(r1.valid, false);
  assert.ok(r1.dayErrors.lunes);

  const inverted = makeStandard5DaySchedule();
  inverted.martes = { activo: true, horaInicio: '15:00', horaFin: '15:00' };
  inverted.miercoles = { activo: true, horaInicio: '20:00', horaFin: '06:00' };
  const r2 = validateCoachSchedule(inverted);
  assert.equal(r2.valid, false);
  assert.ok(r2.dayErrors.martes);
  assert.ok(r2.dayErrors.miercoles);

  const incompleteDays = { lunes: { activo: true, horaInicio: '07:00', horaFin: '15:00' } };
  const r3 = validateCoachSchedule(incompleteDays);
  assert.equal(r3.valid, false);
  assert.equal(r3.errors.length, 6);
});

// 4. Utilidades de copia y limpieza
await test('Copiar horario de un día a otros días y restablecer un día a descanso', () => {
  const base = createEmptySchedule();
  base.lunes = { activo: true, horaInicio: '08:00', horaFin: '16:00' };

  const copied = copyDaySchedule(base, 'lunes', ['miercoles', 'viernes']);
  assert.equal(copied.miercoles.activo, true);
  assert.equal(copied.miercoles.horaInicio, '08:00');
  assert.equal(copied.viernes.horaFin, '16:00');
  assert.equal(copied.martes.activo, false);

  const cleared = resetDaySchedule(copied, 'miercoles');
  assert.equal(cleared.miercoles.activo, false);
  assert.equal(cleared.miercoles.horaInicio, '');
  assert.equal(hasScheduleChanged(copied, cleared), true);
});

// 5. Discriminador de puesto Coach y estado pendiente
await test('Identificación de Coach y estado Pendiente de configurar', () => {
  assert.equal(isCoachEmployee({ tipo: 'Coach' }), true);
  assert.equal(isCoachEmployee({ tipo: 'coach' }), true);
  assert.equal(isCoachEmployee({ tipo: 'Recepción' }), false);
  assert.equal(isCoachEmployee({ tipo: 'Staff' }), false);
  assert.equal(hasConfiguredSchedule(null), false);
  assert.equal(hasConfiguredSchedule(createEmptySchedule()), false);
  assert.equal(formatScheduleSummary(null).configured, false);
});

// 6. Catálogo RBAC v2 y plantillas
await test('Permisos de horarios registrados en catálogo, rutas y plantillas RBAC v2', () => {
  assert.ok(PERMISSIONS_BY_ID['directorio.schedules.view']);
  assert.ok(PERMISSIONS_BY_ID['directorio.schedules.create']);
  assert.ok(PERMISSIONS_BY_ID['directorio.schedules.edit']);
  assert.deepEqual(ROUTE_PERMISSION_MAP['/directorio/horarios'], ['directorio.schedules.view']);

  const adminOp = getTemplateById('administrador_operativo');
  assert.equal(adminOp.permissions['directorio.schedules.view'], true);
  assert.equal(adminOp.permissions['directorio.schedules.create'], true);
  assert.equal(adminOp.permissions['directorio.schedules.edit'], true);

  const coachTpl = getTemplateById('coach');
  assert.notEqual(coachTpl.permissions['directorio.schedules.edit'], true);

  const soloLectura = getTemplateById('solo_lectura');
  assert.equal(soloLectura.permissions['directorio.schedules.view'], true);
  assert.notEqual(soloLectura.permissions['directorio.schedules.edit'], true);

  const masterPerms = resolveEffectivePermissions({ userDoc: {}, isMaster: true });
  assert.equal(masterPerms['directorio.schedules.edit'], true);
});

// 7. Integración POST /api/directorio/crear-personal: Coach con horario vs no-Coach
await test('POST /api/directorio/crear-personal guarda horario y auditoría para Coach e ignora para no-Coach', async () => {
  const db = createInMemoryFirestore();
  let uidCounter = 1;
  const mockAuth = {
    async getUserByEmail() {
      const err = new Error('not found');
      err.code = 'auth/user-not-found';
      throw err;
    },
    async createUser({ email }) {
      return { uid: `uid_${uidCounter++}`, email };
    },
    async setCustomUserClaims() {},
    async deleteUser() {},
  };

  const handler = createCrearPersonalHandler({
    adminDb: db,
    adminAuth: mockAuth,
    serverTimestamp: () => 'SERVER_TS',
    requirePermission: async () => ({
      uid: 'master_1',
      email: 'master@eliseos.mx',
      nombre: 'Admin Master',
      isMaster: true,
      permissions: {},
    }),
  });

  // 7a. Alta de Coach con horario válido
  const resCoach = createMockRes();
  await handler(
    {
      method: 'POST',
      body: {
        nombre: 'Carlos',
        apellidoPaterno: 'Mendoza',
        email: 'carlos.coach@eliseos.mx',
        password: 'CoachPassword2026!',
        confirmPassword: 'CoachPassword2026!',
        tipo: 'Coach',
        puesto: 'Head Coach',
        horarioLaboral: makeStandard5DaySchedule(),
      },
    },
    resCoach
  );

  assert.equal(resCoach.statusCode, 201);
  assert.equal(resCoach.body.success, true);
  const coachDirId = resCoach.body.directorioId;
  const savedCoach = db._store.get('directorio').get(coachDirId);
  assert.ok(savedCoach.horarioLaboral);
  assert.equal(savedCoach.horarioLaboral.lunes.horaInicio, '07:00');
  assert.equal(savedCoach.horarioMeta.updatedBy, 'master_1');

  const auditMap = db._store.get(`directorio/${coachDirId}/horarioHistorial`);
  assert.equal(auditMap.size, 1);
  const firstAudit = Array.from(auditMap.values())[0];
  assert.equal(firstAudit.action, 'schedule_created');
  assert.equal(firstAudit.updatedBy, 'master_1');

  // 7b. Alta de no-Coach (Recepción) ignora horarioLaboral
  const resStaff = createMockRes();
  await handler(
    {
      method: 'POST',
      body: {
        nombre: 'Laura',
        apellidoPaterno: 'Diaz',
        email: 'laura.recepcion@eliseos.mx',
        password: 'StaffPassword2026!',
        confirmPassword: 'StaffPassword2026!',
        tipo: 'Recepción',
        puesto: 'Recepcionista',
        horarioLaboral: makeStandard5DaySchedule(),
      },
    },
    resStaff
  );

  assert.equal(resStaff.statusCode, 201);
  const savedStaff = db._store.get('directorio').get(resStaff.body.directorioId);
  assert.equal(savedStaff.horarioLaboral, undefined);
  assert.equal(db._store.has(`directorio/${resStaff.body.directorioId}/horarioHistorial`), false);
});

// 8. Integración PUT /api/directorio/[id]/horario: edición independiente + auditoría append-only + autorización
await test('PUT /api/directorio/[id]/horario edita horario sin tocar datos personales, registra historial append-only y valida permisos', async () => {
  const initialSchedule = makeStandard5DaySchedule();
  const db = createInMemoryFirestore({
    directorio: {
      coach_1: {
        nombre: 'Ana',
        apellidoPaterno: 'Torres',
        email: 'ana@eliseos.mx',
        userId: 'uid_ana',
        tipo: 'Coach',
        status: 'active',
        horarioLaboral: initialSchedule,
        horarioMeta: {
          createdAt: '2026-01-01T10:00:00.000Z',
          updatedAt: '2026-01-01T10:00:00.000Z',
          updatedBy: 'master_1',
        },
      },
      staff_1: {
        nombre: 'Luis',
        apellidoPaterno: 'Perez',
        email: 'luis@eliseos.mx',
        tipo: 'Staff',
        status: 'active',
      },
    },
  });

  // 8a. Usuario sin permiso recibe 403
  const forbiddenHandler = createCoachHorarioHandler({
    adminDb: db,
    requirePermission: async (req, res, perm) => {
      res.status(403).json({ success: false, error: 'Sin permiso', requiredPermission: perm });
      return null;
    },
  });
  const res403 = createMockRes();
  await forbiddenHandler(
    { method: 'PUT', query: { id: 'coach_1' }, body: { horarioLaboral: initialSchedule } },
    res403
  );
  assert.equal(res403.statusCode, 403);

  // 8b. Usuario autorizado actualiza horario de Coach
  const okHandler = createCoachHorarioHandler({
    adminDb: db,
    requirePermission: async () => ({
      uid: 'admin_2',
      email: 'admin2@eliseos.mx',
      nombre: 'Admin Operativo',
      isMaster: false,
      permissions: { 'directorio.schedules.edit': true },
    }),
  });

  const updatedSchedule = makeStandard5DaySchedule();
  updatedSchedule.sabado = { activo: true, horaInicio: '08:00', horaFin: '12:00' };

  const resPut1 = createMockRes();
  await okHandler(
    { method: 'PUT', query: { id: 'coach_1' }, body: { horarioLaboral: updatedSchedule } },
    resPut1
  );
  assert.equal(resPut1.statusCode, 200);
  assert.equal(resPut1.body.success, true);

  const coachDocAfter = db._store.get('directorio').get('coach_1');
  assert.equal(coachDocAfter.email, 'ana@eliseos.mx');
  assert.equal(coachDocAfter.userId, 'uid_ana');
  assert.equal(coachDocAfter.horarioLaboral.sabado.activo, true);
  assert.equal(coachDocAfter.horarioMeta.updatedBy, 'admin_2');
  assert.equal(coachDocAfter.horarioMeta.createdAt, '2026-01-01T10:00:00.000Z');

  // Segunda modificación: verifica que el historial sea append-only (2 entradas, no sobrescribe)
  const updatedSchedule2 = { ...updatedSchedule, sabado: { activo: true, horaInicio: '09:00', horaFin: '13:00' } };
  const resPut2 = createMockRes();
  await okHandler(
    { method: 'PUT', query: { id: 'coach_1' }, body: { horarioLaboral: updatedSchedule2 } },
    resPut2
  );
  assert.equal(resPut2.statusCode, 200);
  const histMap = db._store.get('directorio/coach_1/horarioHistorial');
  assert.equal(histMap.size, 2);

  // 8c. Intentar configurar horario a empleado no-Coach retorna 400
  const resNonCoach = createMockRes();
  await okHandler(
    { method: 'PUT', query: { id: 'staff_1' }, body: { horarioLaboral: updatedSchedule } },
    resNonCoach
  );
  assert.equal(resNonCoach.statusCode, 400);
});

// 9. Integración GET /api/directorio/horarios: solo coaches, filtros y exclusión de ex-coaches
await test('GET /api/directorio/horarios lista solo Coaches actuales y soporta filtros por día y pendiente', async () => {
  const schedA = makeStandard5DaySchedule();
  const db = createInMemoryFirestore({
    directorio: {
      c1: { nombre: 'Ana', apellidoPaterno: 'A', tipo: 'Coach', status: 'active', horarioLaboral: schedA },
      c2: { nombre: 'Beto', apellidoPaterno: 'B', tipo: 'Coach', status: 'active' }, // pendiente
      exCoach: { nombre: 'Diego', apellidoPaterno: 'D', tipo: 'Staff', status: 'active', horarioLaboral: schedA }, // cambió de puesto, conserva dato pero no aparece
    },
  });

  const listHandler = createCoachHorariosListHandler({
    adminDb: db,
    requirePermission: async () => ({
      uid: 'viewer_1',
      email: 'viewer@eliseos.mx',
      isMaster: false,
      permissions: { 'directorio.schedules.view': true },
    }),
  });

  const resAll = createMockRes();
  await listHandler({ method: 'GET', query: {} }, resAll);
  assert.equal(resAll.statusCode, 200);
  assert.equal(resAll.body.data.length, 2);
  assert.equal(resAll.body.summary.totalCoaches, 2);
  assert.equal(resAll.body.summary.configuredCount, 1);
  assert.equal(resAll.body.summary.pendingCount, 1);

  const resPending = createMockRes();
  await listHandler({ method: 'GET', query: { status: 'pending' } }, resPending);
  assert.equal(resPending.body.data.length, 1);
  assert.equal(resPending.body.data[0].id, 'c2');

  const resDay = createMockRes();
  await listHandler({ method: 'GET', query: { day: 'lunes' } }, resDay);
  assert.equal(resDay.body.data.length, 1);
  assert.equal(resDay.body.data[0].id, 'c1');
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
