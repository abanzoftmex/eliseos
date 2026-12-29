/**
 * Pruebas unitarias y de integración (mocks en memoria, CERO escrituras en Firestore real)
 * para Tarifario y Generador de Nómina de Coaches en Finanzas (Elíseos).
 */

import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  roundMoney,
  getWeekRangeFromDate,
  isValidWeeklyRange,
  calculateScheduleHours,
  validateCoachRateInput,
  resolveEffectiveRateForDate,
  calculateCoachPayrollForPeriod,
  calculateWeeklyPayroll,
} from '../../lib/payroll/coachPayroll.js';
import {
  buildPayrollExportDataset,
  generatePayrollPdfBuffer,
  generatePayrollExcelBuffer,
} from '../../lib/payroll/coachPayrollExport.js';
import { createEmptySchedule } from '../../lib/schedules/coachSchedule.js';
import { PERMISSIONS_BY_ID, ROUTE_PERMISSION_MAP } from '../../lib/permissions/catalog.js';
import { getTemplateById } from '../../lib/permissions/templates.js';
import { resolveEffectivePermissions } from '../../lib/permissions/resolver.js';
import { createCoachTarifasHandler } from '../../src/pages/api/finanzas/nomina-coaches/tarifas.js';
import { createCoachTarifaHistorialHandler } from '../../src/pages/api/finanzas/nomina-coaches/tarifas/[directorioId]/historial.js';
import { createCalcularNominaHandler } from '../../src/pages/api/finanzas/nomina-coaches/calcular.js';
import { createNominasListHandler } from '../../src/pages/api/finanzas/nomina-coaches/index.js';
import { createNominaDetailHandler } from '../../src/pages/api/finanzas/nomina-coaches/[id].js';
import { createExportNominaHandler } from '../../src/pages/api/finanzas/nomina-coaches/[id]/export.js';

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
    if (!store.has(path)) store.set(path, new Map());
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
        return { id, exists, data: () => data };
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
      async add(data) {
        const ref = makeDocRef(colPath, null);
        await ref.set(data);
        return ref;
      },
      orderBy(field, dir = 'asc') {
        const exec = async (lim = null) => {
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
          const result = lim !== null ? items.slice(0, lim) : items;
          return { docs: result, empty: result.length === 0 };
        };
        return {
          limit(n) {
            return { get: () => exec(n) };
          },
          get: () => exec(null),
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
          for (const op of ops) await op();
        },
      };
    },
  };
}

function makeSchedule(daysSpec) {
  const sched = createEmptySchedule();
  for (const [dayKey, [horaInicio, horaFin]] of Object.entries(daysSpec)) {
    sched[dayKey] = { activo: true, horaInicio, horaFin };
  }
  return sched;
}

const MASTER_ACTOR = {
  uid: 'master_uid',
  email: 'master@eliseos.mx',
  nombre: 'Admin Master',
  isMaster: true,
  permissions: {},
};

console.log('\n=== Pruebas de Tarifario y Nómina de Coaches (Elíseos) ===\n');

// 1. Permisos RBAC v2
await test('Permisos finanzas.payroll.* registrados en catálogo, ruta y plantillas', () => {
  const ids = [
    'finanzas.payroll.view',
    'finanzas.payroll.edit',
    'finanzas.payroll.create',
    'finanzas.payroll.close',
    'finanzas.payroll.export',
  ];
  for (const id of ids) {
    assert.ok(PERMISSIONS_BY_ID[id], `Falta permiso ${id}`);
    assert.equal(PERMISSIONS_BY_ID[id].sensitive, true);
  }
  assert.deepEqual(ROUTE_PERMISSION_MAP['/finanzas/nomina-coaches'], ['finanzas.payroll.view']);

  const adminOp = getTemplateById('administrador_operativo');
  const finContador = getTemplateById('finanzas_contador');
  const coachTpl = getTemplateById('coach');
  for (const id of ids) {
    assert.equal(adminOp.permissions[id], true);
    assert.equal(finContador.permissions[id], true);
    assert.notEqual(coachTpl.permissions[id], true);
  }
  assert.equal(resolveEffectivePermissions({ userDoc: {}, isMaster: true })['finanzas.payroll.close'], true);
});

// 2. Validación de tarifas y periodos semanales
await test('Validación de tarifa rechaza negativa, vacía, NaN y acepta decimales MXN', () => {
  assert.equal(validateCoachRateInput({ tarifaPorHora: -10, fechaInicioVigencia: '2026-12-01' }).valid, false);
  assert.equal(validateCoachRateInput({ tarifaPorHora: '', fechaInicioVigencia: '2026-12-01' }).valid, false);
  assert.equal(validateCoachRateInput({ tarifaPorHora: NaN, fechaInicioVigencia: '2026-12-01' }).valid, false);
  assert.equal(validateCoachRateInput({ tarifaPorHora: 120, fechaInicioVigencia: 'bad-date' }).valid, false);

  const ok = validateCoachRateInput({
    tarifaPorHora: '125.456',
    fechaInicioVigencia: '2026-12-21',
    moneda: 'MXN',
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized.tarifaPorHora, 125.46);

  const week = getWeekRangeFromDate('2026-12-24'); // jueves -> Lun 21 a Dom 27 dic 2026
  assert.equal(week.periodoInicio, '2026-12-21');
  assert.equal(week.periodoFin, '2026-12-27');
  assert.equal(isValidWeeklyRange(week.periodoInicio, week.periodoFin).valid, true);
  assert.equal(isValidWeeklyRange('2026-12-22', '2026-12-28').valid, false); // no inicia lunes
});

// 3. Cálculo de horas: 5, 6, 7 días, horarios distintos, sin horario, horario incompleto
await test('Calcula correctamente horas de 5, 6 y 7 días y detecta horario faltante o incompleto', () => {
  const s5 = makeSchedule({
    lunes: ['07:00', '15:00'],
    martes: ['07:00', '15:00'],
    miercoles: ['09:00', '17:00'],
    jueves: ['07:00', '15:00'],
    viernes: ['07:00', '15:00'],
  });
  assert.equal(calculateScheduleHours(s5).totalHoras, 40);

  const s6 = makeSchedule({
    lunes: ['07:00', '13:00'],
    martes: ['07:00', '13:00'],
    miercoles: ['07:00', '13:00'],
    jueves: ['07:00', '13:00'],
    viernes: ['07:00', '13:00'],
    sabado: ['08:00', '14:00'],
  });
  assert.equal(calculateScheduleHours(s6).totalHoras, 36);

  const s7 = makeSchedule({
    lunes: ['06:00', '10:30'],
    martes: ['06:00', '10:00'],
    miercoles: ['06:00', '10:30'],
    jueves: ['06:00', '10:00'],
    viernes: ['06:00', '10:30'],
    sabado: ['08:00', '12:30'],
    domingo: ['08:00', '12:00'],
  }); // 4.5+4+4.5+4+4.5+4.5+4 = 30
  assert.equal(calculateScheduleHours(s7).totalHoras, 30);

  assert.equal(calculateScheduleHours(null).status, 'pending_schedule');

  const incomplete = createEmptySchedule();
  incomplete.lunes = { activo: true, horaInicio: '08:00', horaFin: '' };
  assert.equal(calculateScheduleHours(incomplete).status, 'invalid_schedule');
});

// 4. Flujo completo API: tarifario, historial, cálculo, precisión monetaria, cambio de tarifa sin afectar pasado, cierre, 409, corrección auditable y 0 escrituras en transactions
await test('Flujo end-to-end API: tarifas, historial, snapshots inmutables, cierre, corrección auditable y 0 egresos en transactions', async () => {
  const sEdu = makeSchedule({
    lunes: ['07:00', '15:00'],
    martes: ['07:00', '15:00'],
    miercoles: ['09:00', '17:00'],
    jueves: ['07:00', '15:00'],
    viernes: ['07:00', '15:00'],
  }); // 40h
  const sPed = makeSchedule({
    lunes: ['07:00', '13:00'],
    martes: ['07:00', '13:00'],
    miercoles: ['07:00', '13:00'],
    jueves: ['07:00', '13:00'],
    viernes: ['07:00', '13:00'],
    sabado: ['08:00', '14:00'],
  }); // 36h
  const sLuis = makeSchedule({
    lunes: ['07:00', '13:00'],
    martes: ['07:00', '13:00'],
    miercoles: ['07:00', '13:00'],
    jueves: ['07:00', '13:00'],
    viernes: ['07:00', '13:00'],
  }); // 30h

  const db = createInMemoryFirestore({
    directorio: {
      c_edu: {
        nombre: 'Eduardo', apellidoPaterno: 'Fajardo', tipo: 'Coach', status: 'active', activo: true,
        horarioLaboral: sEdu, horarioMeta: { createdAt: '2026-12-01T10:00:00.000Z' },
      },
      c_ped: {
        nombre: 'Pedro', apellidoPaterno: 'Garcia', tipo: 'Coach', status: 'active', activo: true,
        horarioLaboral: sPed, horarioMeta: { createdAt: '2026-12-01T10:00:00.000Z' },
      },
      c_luis: {
        nombre: 'Luis', apellidoPaterno: 'Hernandez', tipo: 'Coach', status: 'active', activo: true,
        horarioLaboral: sLuis, horarioMeta: { createdAt: '2026-12-01T10:00:00.000Z' },
      },
      c_pendiente: {
        nombre: 'Sofia', apellidoPaterno: 'SinTarifa', tipo: 'Coach', status: 'active', activo: true,
        horarioLaboral: null,
      },
      c_inactivo: {
        nombre: 'Inactivo', apellidoPaterno: 'Coach', tipo: 'Coach', status: 'inactive', activo: false,
        horarioLaboral: sEdu,
      },
      staff_rec: {
        nombre: 'Recepcion', apellidoPaterno: 'Staff', tipo: 'Recepción', status: 'active', activo: true,
      },
    },
    'directorio/c_edu/horarioHistorial': {
      h1: { action: 'schedule_created', newSchedule: sEdu, timestamp: '2026-12-01T10:00:00.000Z' },
    },
    'directorio/c_ped/horarioHistorial': {
      h1: { action: 'schedule_created', newSchedule: sPed, timestamp: '2026-12-01T10:00:00.000Z' },
    },
    'directorio/c_luis/horarioHistorial': {
      h1: { action: 'schedule_created', newSchedule: sLuis, timestamp: '2026-12-01T10:00:00.000Z' },
    },
  });

  const allowMaster = async () => MASTER_ACTOR;
  const tarifasHandler = createCoachTarifasHandler({ adminDb: db, requirePermission: allowMaster });
  const histHandler = createCoachTarifaHistorialHandler({ adminDb: db, requirePermission: allowMaster });
  const calcHandler = createCalcularNominaHandler({ adminDb: db, requirePermission: allowMaster });
  const listHandler = createNominasListHandler({ adminDb: db, requirePermission: allowMaster });
  const detailHandler = createNominaDetailHandler({ adminDb: db, requirePermission: allowMaster });
  const exportHandler = createExportNominaHandler({ adminDb: db, requirePermission: allowMaster });

  // Configurar tarifas de diciembre (Eduardo 120, Pedro 110, Luis 130)
  for (const [id, rate] of [['c_edu', 120], ['c_ped', 110], ['c_luis', 130]]) {
    const r = createMockRes();
    await tarifasHandler(
      {
        method: 'PUT',
        body: { directorioId: id, tarifaPorHora: rate, fechaInicioVigencia: '2026-12-01', motivo: 'Tarifa inicial' },
      },
      r
    );
    assert.equal(r.statusCode, 200);
  }

  // Rechaza configurar tarifa a no-Coach o coach inactivo
  const rNonCoach = createMockRes();
  await tarifasHandler({ method: 'PUT', body: { directorioId: 'staff_rec', tarifaPorHora: 100, fechaInicioVigencia: '2026-12-01' } }, rNonCoach);
  assert.equal(rNonCoach.statusCode, 400);

  const rInactive = createMockRes();
  await tarifasHandler({ method: 'PUT', body: { directorioId: 'c_inactivo', tarifaPorHora: 100, fechaInicioVigencia: '2026-12-01' } }, rInactive);
  assert.equal(rInactive.statusCode, 400);

  // GET tarifario solo incluye 4 coaches activos (Eduardo, Pedro, Luis, Sofia)
  const rTar = createMockRes();
  await tarifasHandler({ method: 'GET' }, rTar);
  assert.equal(rTar.statusCode, 200);
  assert.equal(rTar.body.summary.totalCoachesActivos, 4);
  assert.equal(rTar.body.summary.withRateCount, 3);
  assert.equal(rTar.body.summary.pendingRateCount, 1);
  assert.equal(rTar.body.summary.withoutScheduleCount, 1);
  assert.equal(rTar.body.summary.totalWeeklyHours, 106);
  assert.equal(rTar.body.summary.totalEstimatedWeeklyPayroll, 12660);

  // Calcular semana anterior al historial (noviembre) -> reporta falta de historial
  const rPast = createMockRes();
  await calcHandler({ method: 'GET', query: { periodoInicio: '2026-11-16', periodoFin: '2026-11-22' } }, rPast);
  assert.equal(rPast.statusCode, 200);
  assert.equal(rPast.body.data.coachesIncluidos, 0);
  assert.equal(rPast.body.data.coachesPendientes, 4);

  // Calcular semana 21-27 diciembre 2026
  const rCalc = createMockRes();
  await calcHandler({ method: 'GET', query: { periodoInicio: '2026-12-21', periodoFin: '2026-12-27' } }, rCalc);
  assert.equal(rCalc.statusCode, 200);
  assert.equal(rCalc.body.data.coachesIncluidos, 3);
  assert.equal(rCalc.body.data.coachesPendientes, 1);
  assert.equal(rCalc.body.data.totalHoras, 106);
  assert.equal(rCalc.body.data.totalNomina, 12660);

  // Generar nómina de diciembre
  const rGen = createMockRes();
  await listHandler(
    { method: 'POST', body: { periodoInicio: '2026-12-21', periodoFin: '2026-12-27', estado: 'generada' } },
    rGen
  );
  assert.equal(rGen.statusCode, 201);
  const decNominaId = rGen.body.data.id;
  assert.equal(rGen.body.data.totalNomina, 12660);

  // Cerrar nómina de diciembre
  const rClose = createMockRes();
  await detailHandler({ method: 'POST', query: { id: decNominaId }, body: { action: 'close' } }, rClose);
  assert.equal(rClose.statusCode, 200);
  assert.equal(rClose.body.data.estado, 'cerrada');

  // Intentar modificar nómina cerrada -> 409 Conflict
  const rEditClosed = createMockRes();
  await detailHandler({ method: 'PUT', query: { id: decNominaId }, body: { notas: 'Intento indebido' } }, rEditClosed);
  assert.equal(rEditClosed.statusCode, 409);

  // Cambiar tarifa de Eduardo ($120 -> $140) y horario (40h -> 35h) desde 2027-01-01
  const rRateUpd = createMockRes();
  await tarifasHandler(
    {
      method: 'PUT',
      body: { directorioId: 'c_edu', tarifaPorHora: 140, fechaInicioVigencia: '2027-01-01', motivo: 'Ajuste 2027' },
    },
    rRateUpd
  );
  assert.equal(rRateUpd.statusCode, 200);

  // Verificar historial de tarifas de Eduardo (2 entradas)
  const rHist = createMockRes();
  await histHandler({ method: 'GET', query: { directorioId: 'c_edu' } }, rHist);
  assert.equal(rHist.statusCode, 200);
  assert.equal(rHist.body.data.historial.length, 2);

  const sEdu2027 = makeSchedule({
    lunes: ['07:00', '14:00'],
    martes: ['07:00', '14:00'],
    miercoles: ['07:00', '14:00'],
    jueves: ['07:00', '14:00'],
    viernes: ['07:00', '14:00'],
  }); // 35h
  await db.collection('directorio').doc('c_edu').update({ horarioLaboral: sEdu2027 });
  await db.collection('directorio/c_edu/horarioHistorial').add({
    action: 'schedule_updated',
    newSchedule: sEdu2027,
    timestamp: '2027-01-01T08:00:00.000Z',
  });

  // Nómina histórica de diciembre SIGUE intacta (40h, $120, $4,800 y total $12,660)
  const rDecRead = createMockRes();
  await detailHandler({ method: 'GET', query: { id: decNominaId } }, rDecRead);
  assert.equal(rDecRead.body.data.totalNomina, 12660);
  const eduDec = rDecRead.body.data.detalles.find((d) => d.directorioId === 'c_edu');
  assert.equal(eduDec.totalHoras, 40);
  assert.equal(eduDec.tarifaPorHoraSnapshot, 120);
  assert.equal(eduDec.importeSnapshot, 4800);

  // Recalcular enero 2027 -> refleja nuevos valores de Eduardo (35h * $140 = $4,900)
  const rJanCalc = createMockRes();
  await calcHandler({ method: 'GET', query: { periodoInicio: '2027-01-04', periodoFin: '2027-01-10' } }, rJanCalc);
  assert.equal(rJanCalc.statusCode, 200);
  const eduJan = rJanCalc.body.data.detalles.find((d) => d.directorioId === 'c_edu');
  assert.equal(eduJan.totalHoras, 35);
  assert.equal(eduJan.tarifaPorHoraSnapshot, 140);
  assert.equal(eduJan.importeSnapshot, 4900);

  // Crear corrección auditable sobre nómina cerrada de diciembre sin sobrescribir original
  const rCorr = createMockRes();
  await detailHandler(
    { method: 'POST', query: { id: decNominaId }, body: { action: 'create_correction', motivo: 'Revisión administrativa solicitada' } },
    rCorr
  );
  assert.equal(rCorr.statusCode, 201);
  assert.equal(rCorr.body.data.supersedesNominaId, decNominaId);
  assert.equal(rCorr.body.data.version, 2);
  assert.equal(rCorr.body.data.estado, 'borrador');
  // Original cerrada no cambió
  assert.equal(db._store.get('nominasCoaches').get(decNominaId).estado, 'cerrada');

  // Exportar PDF y Excel reales desde el snapshot de diciembre
  const rPdf = createMockRes();
  await exportHandler({ method: 'GET', query: { id: decNominaId, format: 'pdf' } }, rPdf);
  assert.equal(rPdf.statusCode, 200);
  assert.equal(rPdf.headers['content-type'], 'application/pdf');
  assert.ok(Buffer.isBuffer(rPdf.body));
  assert.equal(rPdf.body.slice(0, 5).toString('utf8'), '%PDF-');

  const rXlsx = createMockRes();
  await exportHandler({ method: 'GET', query: { id: decNominaId, format: 'xlsx' } }, rXlsx);
  assert.equal(rXlsx.statusCode, 200);
  assert.ok(Buffer.isBuffer(rXlsx.body));

  // Re-leer archivo .xlsx real y comprobar hojas, importes y totales idénticos
  const wb = XLSX.read(rXlsx.body, { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['Resumen', 'Desglose']);

  const resumenRows = XLSX.utils.sheet_to_json(wb.Sheets['Resumen'], { header: 1 });
  const resumenTotalRow = resumenRows.find((row) => row[0] === 'TOTAL GENERAL');
  assert.ok(resumenTotalRow);
  assert.equal(resumenTotalRow[2], 106);
  assert.equal(resumenTotalRow[4], 12660);

  const desgloseRows = XLSX.utils.sheet_to_json(wb.Sheets['Desglose'], { header: 1 });
  const desgTotalRow = desgloseRows.find((row) => row[0] === 'TOTAL GENERAL');
  assert.ok(desgTotalRow);
  assert.equal(desgTotalRow[8], 106);
  assert.equal(desgTotalRow[10], 12660);

  // Confirmar dataset único
  const ds = buildPayrollExportDataset(rDecRead.body.data, MASTER_ACTOR);
  assert.equal(ds.totalHoras, 106);
  assert.equal(ds.totalNomina, 12660);

  // Regresión financiera: CERO escrituras en `transactions`
  assert.equal(db._store.has('transactions'), false);
});

// 5. Precisión monetaria con decimales y cambio de tarifa a mitad de semana
await test('Precisión monetaria y cambio de tarifa dentro de la misma semana', () => {
  const sched = makeSchedule({
    lunes: ['08:00', '10:30'], // 2.5h
    martes: ['08:00', '10:30'], // 2.5h
    miercoles: ['08:00', '10:30'], // 2.5h
  });
  const result = calculateCoachPayrollForPeriod({
    coach: {
      id: 'c_dec',
      nombre: 'Decimal',
      apellidoPaterno: 'Coach',
      tipo: 'Coach',
      horarioLaboral: sched,
      horarioMeta: { createdAt: '2026-12-01T00:00:00.000Z' },
    },
    rateHistory: [
      { tarifaPorHora: 100.33, fechaInicioVigencia: '2026-12-01', createdAt: '2026-12-01T00:00:00.000Z' },
      { tarifaPorHora: 120.55, fechaInicioVigencia: '2026-12-23', createdAt: '2026-12-20T00:00:00.000Z' },
    ],
    scheduleHistory: [
      { timestamp: '2026-12-01T00:00:00.000Z', newSchedule: sched },
    ],
    periodoInicio: '2026-12-21',
    periodoFin: '2026-12-27',
  });

  assert.equal(result.calculable, true);
  assert.equal(result.tarifaMixta, true);
  assert.equal(result.totalHoras, 7.5);
  const expected = roundMoney(roundMoney(2.5 * 100.33) + roundMoney(2.5 * 100.33) + roundMoney(2.5 * 120.55));
  assert.equal(result.importeSnapshot, expected);
});

// 6. Seguridad: 403 en todos los endpoints cuando falta permiso
await test('Endpoints de nómina deniegan (403) a usuarios sin permisos específicos', async () => {
  const db = createInMemoryFirestore();
  const deny = async (req, res, perm) => {
    res.status(403).json({ success: false, error: 'Sin permiso', requiredPermission: perm });
    return null;
  };

  const cases = [
    [createCoachTarifasHandler({ adminDb: db, requirePermission: deny }), { method: 'GET' }],
    [createCoachTarifasHandler({ adminDb: db, requirePermission: deny }), { method: 'PUT', body: {} }],
    [createCalcularNominaHandler({ adminDb: db, requirePermission: deny }), { method: 'GET', query: {} }],
    [createNominasListHandler({ adminDb: db, requirePermission: deny }), { method: 'POST', body: {} }],
    [createNominaDetailHandler({ adminDb: db, requirePermission: deny }), { method: 'POST', query: { id: 'x' }, body: { action: 'close' } }],
    [createExportNominaHandler({ adminDb: db, requirePermission: deny }), { method: 'GET', query: { id: 'x', format: 'pdf' } }],
  ];

  for (const [handler, req] of cases) {
    const res = createMockRes();
    await handler(req, res);
    assert.equal(res.statusCode, 403);
  }
});

// 7. Regresión de exportadores directos (PDF/Excel)
await test('resolveEffectiveRateForDate nunca aplica tarifa futura a periodo pasado', () => {
  const r = resolveEffectiveRateForDate(
    [{ tarifaPorHora: 150, fechaInicioVigencia: '2027-01-01', createdAt: '2026-12-20T00:00:00.000Z' }],
    null,
    '2026-12-21'
  );
  assert.equal(r.status, 'no_historical_rate');
  assert.equal(r.earliestDate, '2027-01-01');
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
