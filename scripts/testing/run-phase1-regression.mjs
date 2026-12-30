/**
 * Suite de regresión funcional de Fase 1 contra Firebase Emulator Suite local.
 * Verifica POS, Histórico POS, Cargos/Abonos, Paquetes, Clientes y Finanzas.
 * Falla cerrado si no detecta emulador local o si el proyecto es elise-7e942.
 *
 * Prerrequisito:
 *   1. Iniciar emuladores: firebase emulators:start --only auth,firestore --project demo-eliseos-test
 *   2. Cargar semilla:     node scripts/testing/seed-emulator.mjs
 *   3. Ejecutar suite:     node scripts/testing/run-phase1-regression.mjs
 */

import assert from 'node:assert/strict';

const PRODUCTION_PROJECT_ID = 'elise-7e942';

function assertSafeTestEnv() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '';
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST || '';
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';

  if (process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR !== 'true') {
    throw new Error('[GUARD] NEXT_PUBLIC_USE_FIREBASE_EMULATOR debe ser "true".');
  }
  if (!projectId || projectId === PRODUCTION_PROJECT_ID || !projectId.startsWith('demo-')) {
    throw new Error(`[GUARD] Proyecto inválido "${projectId}". Debe iniciar con "demo-" y nunca ser "${PRODUCTION_PROJECT_ID}".`);
  }
  if (!firestoreHost.startsWith('127.0.0.1:') && !firestoreHost.startsWith('localhost:')) {
    throw new Error('[GUARD] FIRESTORE_EMULATOR_HOST debe apuntar a localhost/127.0.0.1.');
  }
  if (!authHost.startsWith('127.0.0.1:') && !authHost.startsWith('localhost:')) {
    throw new Error('[GUARD] FIREBASE_AUTH_EMULATOR_HOST debe apuntar a localhost/127.0.0.1.');
  }
  if (process.env.STRIPE_SECRET_KEY && !process.env.STRIPE_SECRET_KEY.startsWith('sk_test_')) {
    throw new Error('[GUARD] Bloqueado: STRIPE_SECRET_KEY no es una clave de prueba (sk_test_*).');
  }
}

async function run() {
  assertSafeTestEnv();

  const { createVenta, getVentas, deleteVenta } = await import('../../lib/firebase/salesService.js');
  const { createCargo, reportarCargoAbono, validarCargoAbono, getUserCargos } = await import('../../lib/firebase/cargosService.js');
  const { assignPackageToUser, getUserPackages, removePackageFromUser } = await import('../../lib/firebase/packagesService.js');
  const { transactionService } = await import('../../src/modules/finanzas/services/transactionService.js');
  const { dashboardService } = await import('../../src/modules/finanzas/services/dashboardService.js');
  const { carryoverService } = await import('../../src/modules/finanzas/services/carryoverService.js');

  const results = {};

  // A. POS: venta con cliente y sin cliente (sin sucursalId)
  const ventaConCliente = await createVenta({
    items: [{ id: 'prod-agua-01', name: 'Agua Mineral 600ml (Test)', price: 25, quantity: 2 }],
    total: 50,
    totalItems: 2,
    client: { id: 'cliente-nuevo-02', nombre: 'Ana', apellidoPaterno: 'SinSucursal' },
  });
  assert.equal(ventaConCliente.success, true);

  const ventaSinCliente = await createVenta({
    items: [{ id: 'prod-proteina-02', name: 'Proteína Scoop (Test)', price: 85, quantity: 1 }],
    total: 85,
    totalItems: 1,
    client: null,
  });
  assert.equal(ventaSinCliente.success, true);
  results.A_POS = 'OK';

  // B. Histórico POS: lee históricas (con sucursalId) + nuevas (sin sucursalId) y permite eliminar
  const histRes = await getVentas(100);
  assert.equal(histRes.success, true);
  assert.ok(histRes.ventas.some((v) => v.id === 'venta-historica-01'), 'Debe leer venta histórica con sucursalId');
  assert.ok(histRes.ventas.some((v) => v.id === ventaSinCliente.ventaId), 'Debe leer venta nueva sin sucursalId');
  const delRes = await deleteVenta(ventaSinCliente.ventaId);
  assert.equal(delRes.success, true);
  results.B_HISTORICO_POS = 'OK';

  // C. Cargos y abonos: crear, reportar abono y validar
  const cargoRes = await createCargo('cliente-nuevo-02', 'cliente', {
    tipo: 'venta_pos',
    descripcion: 'Agua Mineral 600ml (Test) x2',
    monto: 50,
    ventaId: ventaConCliente.ventaId,
  });
  assert.equal(cargoRes.success, true);
  const abonoRes = await reportarCargoAbono('cliente-nuevo-02', 'cliente', cargoRes.cargoId, {
    monto: 50,
    metodo: 'efectivo',
    nota: 'Prueba regresión',
  });
  assert.equal(abonoRes.success, true);
  const cargosBefore = await getUserCargos('cliente-nuevo-02', 'cliente');
  const createdCargo = cargosBefore.cargos.find((c) => c.id === cargoRes.cargoId);
  const abonoId = createdCargo.abonosReportados[0].id;
  const valRes = await validarCargoAbono('cliente-nuevo-02', 'cliente', cargoRes.cargoId, abonoId, 'validate');
  assert.equal(valRes.success, true);
  assert.equal(valRes.isPaid, true);
  results.C_CARGOS_ABONOS = 'OK';

  // D. Stripe
  if (!process.env.STRIPE_SECRET_KEY) {
    results.D_STRIPE = 'PENDIENTE (sin STRIPE_SECRET_KEY de modo test)';
  } else {
    results.D_STRIPE = 'DISPONIBLE_PARA_PRUEBA_MANUAL_CON_STRIPE_CLI';
  }

  // E. Paquetes: asignar sin sucursal, consultar y desasignar
  const assignRes = await assignPackageToUser('cliente-nuevo-02', 'pkg-mensual-01', 'Pronto Pago', '2026-12-21');
  assert.equal(assignRes.success, true);
  const userPkgs = await getUserPackages('cliente-nuevo-02');
  const assigned = userPkgs.packages.find((p) => p.id === assignRes.assignmentId);
  assert.ok(assigned, 'La asignación debe existir');
  assert.equal(assigned.sucursalId, undefined, 'No debe escribir sucursalId ni fallback valquirico');
  const remRes = await removePackageFromUser('cliente-nuevo-02', assignRes.assignmentId);
  assert.equal(remRes.success, true);
  results.E_PAQUETES = 'OK';

  // G. Finanzas: movimientos históricos + nuevos sin filtro de sucursal, dashboard y carryover
  const allTx = await transactionService.getAll({});
  assert.ok(allTx.some((t) => t.id === 'tx-hist-entrada-01'), 'Debe leer transacción histórica con sucursalId');
  assert.ok(allTx.some((t) => t.id === 'tx-nueva-entrada-02'), 'Debe leer transacción nueva sin sucursalId');
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
  const summary = await dashboardService.getMonthSummary(startOfMonth, endOfMonth);
  assert.ok(summary.entradas >= 3200, 'Dashboard debe consolidar entradas del mes');
  const carryover = await carryoverService.calculateCarryoverForSucursal(now.getFullYear(), now.getMonth() + 1, 'cualquier-id');
  assert.equal(carryover?.saldoArrastre, 3500, 'Carryover debe devolver el consolidado global');
  results.G_FINANZAS = 'OK';

  console.log('✅ RESULTADOS DE REGRESIÓN:', JSON.stringify(results, null, 2));
}

run().catch((err) => {
  console.error('❌ Fallo en regresión Fase 1:', err);
  process.exit(1);
});
