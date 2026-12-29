/**
 * Carga datos semilla sintéticos EXCLUSIVAMENTE en Firebase Emulator Suite.
 * Falla cerrado si no detecta emuladores locales o si el proyecto es elise-7e942.
 *
 * Uso:
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
 *   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *   FIREBASE_PROJECT_ID=demo-eliseos-test \
 *   node scripts/testing/seed-emulator.mjs
 */

import admin from 'firebase-admin';

const PRODUCTION_PROJECT_ID = 'elise-7e942';

function assertEmulatorEnvironment() {
  const projectId = process.env.FIREBASE_PROJECT_ID || '';
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST || '';
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';

  if (!projectId || projectId === PRODUCTION_PROJECT_ID || !projectId.startsWith('demo-')) {
    throw new Error(`[GUARD] Bloqueado: FIREBASE_PROJECT_ID debe iniciar con "demo-" y nunca ser "${PRODUCTION_PROJECT_ID}".`);
  }
  if (!firestoreHost.startsWith('127.0.0.1:') && !firestoreHost.startsWith('localhost:')) {
    throw new Error(`[GUARD] Bloqueado: FIRESTORE_EMULATOR_HOST debe apuntar a localhost/127.0.0.1 (recibido: "${firestoreHost}").`);
  }
  if (!authHost.startsWith('127.0.0.1:') && !authHost.startsWith('localhost:')) {
    throw new Error(`[GUARD] Bloqueado: FIREBASE_AUTH_EMULATOR_HOST debe apuntar a localhost/127.0.0.1 (recibido: "${authHost}").`);
  }

  return { projectId, firestoreHost, authHost };
}

async function seed() {
  const { projectId } = assertEmulatorEnvironment();

  if (!admin.apps.length) {
    admin.initializeApp({ projectId });
  }

  const db = admin.firestore();
  const auth = admin.auth();
  const now = new Date();
  const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12, 0, 0);
  const currMonth = new Date(now.getFullYear(), now.getMonth(), 5, 12, 0, 0);

  // 1. Usuario administrador de prueba en Auth Emulator + colección users
  let adminUser;
  try {
    adminUser = await auth.getUserByEmail('admin.test@eliseos.demo');
  } catch {
    adminUser = await auth.createUser({
      uid: 'admin-test-01',
      email: 'admin.test@eliseos.demo',
      password: 'DemoPassword123!',
      displayName: 'Admin Prueba Elíseos',
    });
  }

  await db.collection('users').doc(adminUser.uid).set({
    email: 'admin.test@eliseos.demo',
    displayName: 'Admin Prueba Elíseos',
    role: 'admin',
    isActive: true,
    createdAt: admin.firestore.Timestamp.fromDate(now),
  });

  // 2. Dos clientes de prueba (uno histórico con sucursalId/sucursales y otro sin campos de sucursal)
  await db.collection('clientes').doc('cliente-historico-01').set({
    nombre: 'Carlos',
    apellidoPaterno: 'Histórico',
    apellidoMaterno: 'Prueba',
    email: 'carlos.historico@eliseos.demo',
    telefono: '2220000001',
    tipo: 'cliente',
    status: 'active',
    sucursal: 'sucursal-legacy-01',
    sucursales: ['sucursal-legacy-01'],
    createdAt: prevMonth.toISOString(),
    updatedAt: prevMonth.toISOString(),
  });

  await db.collection('clientes').doc('cliente-nuevo-02').set({
    nombre: 'Ana',
    apellidoPaterno: 'SinSucursal',
    apellidoMaterno: 'Prueba',
    email: 'ana.nueva@eliseos.demo',
    telefono: '2220000002',
    tipo: 'cliente',
    status: 'active',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });

  // 3. Dos productos de prueba
  await db.collection('productos').doc('prod-agua-01').set({
    name: 'Agua Mineral 600ml (Test)',
    description: 'Producto sintético para regresión POS',
    tipo: 'Cafetería',
    price: 25,
    inventarioInicial: 50,
    isActive: true,
    createdAt: admin.firestore.Timestamp.fromDate(prevMonth),
  });

  await db.collection('productos').doc('prod-proteina-02').set({
    name: 'Proteína Scoop (Test)',
    description: 'Producto sintético para regresión POS',
    tipo: 'Suplementos',
    price: 85,
    inventarioInicial: 30,
    isActive: true,
    createdAt: admin.firestore.Timestamp.fromDate(now),
  });

  // 4. Dos paquetes de prueba
  await db.collection('packages').doc('pkg-mensual-01').set({
    name: 'Mensualidad Box Ilimitada (Test)',
    description: 'Plan sintético mensual',
    tipo: 'grupal',
    price: 1500,
    sessions: 30,
    validityDays: 30,
    discounts: [{ name: 'Pronto Pago', percentage: 10 }],
    isActive: true,
    createdAt: admin.firestore.Timestamp.fromDate(prevMonth),
  });

  await db.collection('packages').doc('pkg-10sesiones-02').set({
    name: 'Paquete 10 Sesiones (Test)',
    description: 'Plan sintético de sesiones',
    tipo: 'personalizado',
    price: 1200,
    sessions: 10,
    validityDays: 60,
    discounts: [],
    isActive: true,
    createdAt: admin.firestore.Timestamp.fromDate(now),
  });

  // 5. Ventas históricas (con sucursalId) y nuevas (sin sucursalId)
  await db.collection('ventas').doc('venta-historica-01').set({
    items: [{ id: 'prod-agua-01', name: 'Agua Mineral 600ml (Test)', price: 25, quantity: 2, tipo: 'Cafetería' }],
    total: 50,
    totalItems: 2,
    client: { id: 'cliente-historico-01', nombre: 'Carlos', apellidoPaterno: 'Histórico' },
    sucursalId: 'sucursal-legacy-01',
    createdAt: admin.firestore.Timestamp.fromDate(prevMonth),
    date: admin.firestore.Timestamp.fromDate(prevMonth),
  });

  await db.collection('ventas').doc('venta-nueva-02').set({
    items: [{ id: 'prod-proteina-02', name: 'Proteína Scoop (Test)', price: 85, quantity: 1, tipo: 'Suplementos' }],
    total: 85,
    totalItems: 1,
    client: null,
    createdAt: admin.firestore.Timestamp.fromDate(currMonth),
    date: admin.firestore.Timestamp.fromDate(currMonth),
  });

  // 6. Cargo de prueba pendiente ("Paga después")
  await db.collection('clientes').doc('cliente-nuevo-02').collection('cargos').doc('cargo-seed-01').set({
    tipo: 'venta_pos',
    descripcion: 'Proteína Scoop (Test) x1',
    items: [{ productoId: 'prod-proteina-02', nombre: 'Proteína Scoop (Test)', cantidad: 1, precioUnitario: 85, subtotal: 85 }],
    monto: 85,
    montoPagado: 0,
    estatus: 'pendiente',
    ventaId: 'venta-nueva-02',
    isPaid: false,
    paymentPendingValidation: false,
    abonosReportados: [],
    totalReportado: 0,
    totalValidado: 0,
    createdAt: admin.firestore.Timestamp.fromDate(currMonth),
    updatedAt: admin.firestore.Timestamp.fromDate(currMonth),
  });

  // 7. Transacciones de Finanzas (histórica con sucursalId + nueva sin sucursalId) y carryover
  await db.collection('concepts').doc('concept-membresias-test').set({
    name: 'Membresías (Test)',
    type: 'entrada',
    createdAt: admin.firestore.Timestamp.fromDate(prevMonth),
  });

  await db.collection('concepts').doc('concept-renta-test').set({
    name: 'Operación (Test)',
    type: 'salida',
    createdAt: admin.firestore.Timestamp.fromDate(prevMonth),
  });

  await db.collection('transactions').doc('tx-hist-entrada-01').set({
    type: 'entrada',
    amount: 5000,
    conceptId: 'concept-membresias-test',
    description: 'Ingreso histórico con sucursalId',
    sucursalId: 'sucursal-legacy-01',
    status: 'pagado',
    date: admin.firestore.Timestamp.fromDate(prevMonth),
    createdAt: admin.firestore.Timestamp.fromDate(prevMonth),
  });

  await db.collection('transactions').doc('tx-hist-salida-01').set({
    type: 'salida',
    amount: 1500,
    conceptId: 'concept-renta-test',
    description: 'Gasto histórico con sucursalId',
    sucursalId: 'sucursal-legacy-01',
    status: 'pagado',
    date: admin.firestore.Timestamp.fromDate(prevMonth),
    createdAt: admin.firestore.Timestamp.fromDate(prevMonth),
  });

  await db.collection('transactions').doc('tx-nueva-entrada-02').set({
    type: 'entrada',
    amount: 3200,
    conceptId: 'concept-membresias-test',
    description: 'Ingreso nuevo sin sucursalId',
    status: 'pagado',
    date: admin.firestore.Timestamp.fromDate(currMonth),
    createdAt: admin.firestore.Timestamp.fromDate(currMonth),
  });

  const currYear = now.getFullYear();
  const currMonthNum = now.getMonth() + 1;
  const carryoverDocId = `${currYear}-${String(currMonthNum).padStart(2, '0')}`;
  await db.collection('carryovers').doc(carryoverDocId).set({
    year: currYear,
    month: currMonthNum,
    previousYear: prevMonth.getFullYear(),
    previousMonth: prevMonth.getMonth() + 1,
    totalIngresos: 5000,
    totalGastosPagados: 1500,
    saldoArrastre: 3500,
    createdAt: admin.firestore.Timestamp.fromDate(now),
  });

  console.log(`✅ Datos semilla cargados correctamente en emulador (${projectId}).`);
}

seed().catch((err) => {
  console.error('❌ Error en seed-emulator:', err.message);
  process.exit(1);
});
