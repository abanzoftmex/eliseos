import assert from 'node:assert/strict';
import {
  roundMoney,
  computeCargoFinancials,
  computeActivityFinancials,
  validateReportAmount,
  isValidEvidenceUrl,
} from '../../lib/finance/cargoPaymentUtils.js';
import {
  calcularDiasRestantes,
  calcularFechaExpiracion,
  isPaqueteExpirado,
  isPaqueteActivo,
  formatearDiasRestantes,
} from '../../src/utils/packageUtils.js';
import {
  getActivityDateStr,
  getActivityTime,
  isPastDateStr,
  isClassSlotInPast,
  isActivitySessionPast,
  getActivityDisplayStatus,
  isActivityUpcomingActive,
} from '../../src/utils/activityScheduleUtils.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error('        ', err?.stack || err?.message || err);
    failed++;
  }
}

console.log('\n=== Pruebas de Correcciones del Portal de Atletas (Fases 1–5) ===\n');

// ─── FASE 1: INTEGRIDAD FINANCIERA ────────────────────────────────────────────

await test('Fase 1: Abono parcial validado descuenta correctamente ($240 - $100 = $140)', () => {
  const fin = computeCargoFinancials({
    monto: 240,
    isPaid: false,
    estatus: 'pendiente',
    abonosReportados: [
      { id: 'a1', monto: 100, estado: 'validado' },
    ],
  });
  assert.equal(fin.montoOriginal, 240);
  assert.equal(fin.totalValidado, 100);
  assert.equal(fin.totalPendienteValidacion, 0);
  assert.equal(fin.saldoPendiente, 140);
  assert.equal(fin.saldoReportable, 140);
});

await test('Fase 1: Abono pendiente de validación NO se descuenta de saldoPendiente pero SÍ de saldoReportable', () => {
  const fin = computeCargoFinancials({
    monto: 240,
    isPaid: false,
    estatus: 'pendiente',
    abonosReportados: [
      { id: 'a1', monto: 100, estado: 'validado' },
      { id: 'a2', monto: 80, estado: 'pendiente' },
    ],
  });
  assert.equal(fin.totalValidado, 100);
  assert.equal(fin.totalPendienteValidacion, 80);
  assert.equal(fin.saldoPendiente, 140);
  assert.equal(fin.saldoReportable, 60);
});

await test('Fase 1: Abono completo deja saldoPendiente = 0 y saldoReportable = 0', () => {
  const fin = computeCargoFinancials({
    monto: 240,
    isPaid: true,
    estatus: 'pagado',
    abonosReportados: [
      { id: 'a1', monto: 100, estado: 'validado' },
      { id: 'a2', monto: 140, estado: 'validado' },
    ],
  });
  assert.equal(fin.saldoPendiente, 0);
  assert.equal(fin.saldoReportable, 0);
});

await test('Fase 1: Validación estricta rechaza 0, negativos, NaN, Infinity, strings inválidos, >2 decimales y exceso de saldo', () => {
  assert.equal(validateReportAmount(0, 140).valid, false);
  assert.equal(validateReportAmount(-50, 140).valid, false);
  assert.equal(validateReportAmount('-10', 140).valid, false);
  assert.equal(validateReportAmount(NaN, 140).valid, false);
  assert.equal(validateReportAmount(Infinity, 140).valid, false);
  assert.equal(validateReportAmount(-Infinity, 140).valid, false);
  assert.equal(validateReportAmount('100abc', 140).valid, false);
  assert.equal(validateReportAmount('', 140).valid, false);
  assert.equal(validateReportAmount(null, 140).valid, false);
  assert.equal(validateReportAmount(true, 140).valid, false);
  assert.equal(validateReportAmount(10.123, 140).valid, false);
  assert.equal(validateReportAmount(140.01, 140).valid, false);
  assert.equal(validateReportAmount(2000000, 3000000).valid, false);

  const okExact = validateReportAmount('140.00', 140);
  assert.equal(okExact.valid, true);
  assert.equal(okExact.amount, 140);

  const okDecimal = validateReportAmount(49.99, 140);
  assert.equal(okDecimal.valid, true);
  assert.equal(okDecimal.amount, 49.99);

  assert.equal(isValidEvidenceUrl('https://storage.googleapis.com/x.png'), true);
  assert.equal(isValidEvidenceUrl('javascript:alert(1)'), false);
  assert.equal(isValidEvidenceUrl(''), false);
});

await test('Fase 1: Concurrencia e idempotencia (simulación de transacción atómica ante 2 solicitudes simultáneas)', async () => {
  // Simular almacenamiento transaccional serializado como Firestore runTransaction
  let docState = {
    monto: 240,
    isPaid: false,
    estatus: 'pendiente',
    abonosReportados: [{ id: 'v1', monto: 100, estado: 'validado' }],
  };
  let lock = Promise.resolve();

  function runSimulatedTransaction(reqBody) {
    const run = lock.then(async () => {
      const abonos = docState.abonosReportados;
      if (reqBody.idempotencyKey) {
        const dup = abonos.find((a) => a.idempotencyKey === reqBody.idempotencyKey);
        if (dup) return { status: 200, duplicate: true, abonoId: dup.id };
      }
      const fin = computeCargoFinancials(docState);
      const check = validateReportAmount(reqBody.monto, fin.saldoReportable);
      if (!check.valid) return { status: 400, error: check.error };

      const nuevo = {
        id: `ab-${abonos.length + 1}`,
        idempotencyKey: reqBody.idempotencyKey || null,
        monto: check.amount,
        estado: 'pendiente',
      };
      docState = { ...docState, abonosReportados: [...abonos, nuevo] };
      return { status: 200, duplicate: false, abonoId: nuevo.id };
    });
    lock = run.catch(() => {});
    return run;
  }

  // 1) Dos solicitudes simultáneas con la misma idempotencyKey ($100) → solo 1 abono creado
  const [dup1, dup2] = await Promise.all([
    runSimulatedTransaction({ monto: 100, idempotencyKey: 'idem-abc' }),
    runSimulatedTransaction({ monto: 100, idempotencyKey: 'idem-abc' }),
  ]);
  assert.equal(dup1.status, 200);
  assert.equal(dup2.status, 200);
  assert.equal(dup1.duplicate, false);
  assert.equal(dup2.duplicate, true);
  assert.equal(docState.abonosReportados.length, 2);

  // 2) Dos solicitudes concurrentes distintas de $40 cuando solo quedan $40 reportables → 1 pasa y 1 se rechaza
  const [conc1, conc2] = await Promise.all([
    runSimulatedTransaction({ monto: 40, idempotencyKey: 'idem-c1' }),
    runSimulatedTransaction({ monto: 40, idempotencyKey: 'idem-c2' }),
  ]);
  const statuses = [conc1.status, conc2.status].sort();
  assert.deepEqual(statuses, [200, 400]);
  assert.equal(computeCargoFinancials(docState).saldoReportable, 0);
});

await test('Fase 1: Precisión decimal en sumas de centavos y actividades', () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  const actFin = computeActivityFinancials({
    price: 350.5,
    isPaid: false,
    abonosReportados: [{ monto: 100.25, estado: 'validado' }],
  });
  assert.equal(actFin.saldoPendiente, 250.25);
});

// ─── FASE 2: PAQUETES Y VIGENCIAS ─────────────────────────────────────────────

await test('Fase 2: Respeta validityDays real (120, 30, 7 días) sin off-by-one UTC', () => {
  const now = new Date('2026-12-29T17:30:00Z'); // 2026-12-29 11:30 America/Mexico_City
  const assignedToday = new Date('2026-12-29T18:00:00Z'); // mismo día calendario en MX

  assert.equal(calcularDiasRestantes(assignedToday, 120, now), 120);
  assert.equal(calcularDiasRestantes(assignedToday, 30, now), 30);
  assert.equal(calcularDiasRestantes(assignedToday, 7, now), 7);

  const exp120 = calcularFechaExpiracion(assignedToday, 120);
  assert.equal(exp120.toISOString().slice(0, 10), '2027-04-28');
});

await test('Fase 2: Paquete sin vigencia configurada (validityDays: null) es activo sin vencimiento', () => {
  const now = new Date('2026-12-29T17:30:00Z');
  assert.equal(calcularDiasRestantes('2025-01-01', null, now), null);
  assert.equal(calcularFechaExpiracion('2025-01-01', null), null);
  assert.equal(isPaqueteExpirado('2025-01-01', null, 'active', true, now), false);
  assert.equal(formatearDiasRestantes(null).texto, 'Sin vencimiento');
});

await test('Fase 2: Paquete vencido (por fecha o por status expired/activo false) nunca se marca activo', () => {
  const now = new Date('2026-12-29T17:30:00Z');
  assert.equal(
    isPaqueteActivo({ fechaAsignacion: '2026-10-01', validityDays: 120, status: 'expired', activo: false }, now),
    false
  );
  assert.equal(
    isPaqueteActivo({ fechaAsignacion: '2026-10-01', validityDays: 30, status: 'active', activo: true }, now),
    false
  );
  assert.equal(
    isPaqueteActivo({ fechaAsignacion: '2026-12-29', validityDays: 120, status: 'active', activo: true }, now),
    true
  );
});

// ─── FASE 3: ACTIVIDADES, CALENDARIO E HISTORIAL ──────────────────────────────

await test('Fase 3: getActivityDateStr y getActivityTime resuelven fecha y hora exacta en clases específicas', () => {
  const act = {
    fechaAsignacion: '2026-12-29T17:25:00Z', // fecha en que se reservó
    fechaAsignacionString: '2026-12-30',      // fecha real de la sesión
    estado: 'activa',
    classData: {
      modoProgramacion: 'especifica',
      fechasEspecificas: [
        { fecha: '2026-12-28', hora: '10:00' },
        { fecha: '2026-12-30', hora: '18:00' },
      ],
    },
  };
  assert.equal(getActivityDateStr(act), '2026-12-30');
  assert.equal(getActivityTime(act), '18:00');
});

await test('Fase 3: Semántica unificada de estados y bloqueo de fechas pasadas', () => {
  const now = new Date('2026-12-29T18:00:00Z'); // 2026-12-29 12:00 MX

  assert.equal(isPastDateStr('2026-12-28', now), true);
  assert.equal(isPastDateStr('2026-12-29', now), false);
  assert.equal(isPastDateStr('2026-12-30', now), false);
  assert.equal(isClassSlotInPast('2026-12-29', '09:00', now), true);
  assert.equal(isClassSlotInPast('2026-12-29', '18:00', now), false);

  const futActiva = { fechaAsignacionString: '2026-12-30', estado: 'activa', classData: { horaInicio: '09:00' } };
  const pastAsistida = { fechaAsignacionString: '2026-12-28', estado: 'asistida', classData: { horaInicio: '10:00' } };
  const cancelada = { fechaAsignacionString: '2026-12-29', estado: 'cancelada', classData: { horaInicio: '09:00' } };
  const noAsistio = { fechaAsignacionString: '2026-12-28', estado: 'no_asistio', classData: { horaInicio: '09:00' } };

  assert.equal(getActivityDisplayStatus(futActiva, now).label, 'Programada');
  assert.equal(isActivityUpcomingActive(futActiva, now), true);

  assert.equal(getActivityDisplayStatus(pastAsistida, now).label, 'Asistida');
  assert.equal(isActivityUpcomingActive(pastAsistida, now), false);

  assert.equal(getActivityDisplayStatus(cancelada, now).label, 'Cancelada');
  assert.equal(isActivityUpcomingActive(cancelada, now), false);

  assert.equal(getActivityDisplayStatus(noAsistio, now).label, 'No asistida');
  assert.equal(isActivitySessionPast(pastAsistida, now), true);
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
