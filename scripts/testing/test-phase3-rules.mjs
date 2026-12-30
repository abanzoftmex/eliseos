/**
 * Suite real de validación de Firestore Security Rules con `@firebase/rules-unit-testing`
 * sobre Firebase Emulator Suite (`demo-eliseos-test`) — FASE 3 (Elíseos).
 *
 * Ejecutar SIEMPRE a través de:
 *   node scripts/testing/run-phase2a-emulator.mjs "node scripts/testing/test-phase3-rules.mjs"
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  collectionGroup,
  query,
  where,
} from 'firebase/firestore';
import { assertEmulatorSafeEnv, EMULATOR_PROJECT_ID } from '../../lib/server/emulatorPreflight.js';
import { getTemplatePermissions } from '../../lib/permissions/templates.js';

const preflight = assertEmulatorSafeEnv(process.env);
assert.equal(preflight.projectId, EMULATOR_PROJECT_ID);

const { adminDb } = await import('../../src/core/firebase/admin.js');

const [host, portStr] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const port = Number(portStr);
const rulesPath = path.join(process.cwd(), 'firestore.rules');
const rules = fs.readFileSync(rulesPath, 'utf8');

const testEnv = await initializeTestEnvironment({
  projectId: EMULATOR_PROJECT_ID,
  firestore: {
    host,
    port,
    rules,
  },
});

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

async function seedFixtureData() {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();

    // Perfiles internos
    await setDoc(doc(db, 'users', 'staff_recepcion'), {
      email: 'recep@eliseos-test.mx',
      nombre: 'Recepción Test',
      activo: true,
      permissionModelVersion: 2,
      permissions: getTemplatePermissions('recepcion'),
    });
    await setDoc(doc(db, 'users', 'staff_coach'), {
      email: 'coach@eliseos-test.mx',
      nombre: 'Coach Test',
      activo: true,
      permissionModelVersion: 2,
      permissions: getTemplatePermissions('coach'),
    });
    await setDoc(doc(db, 'users', 'staff_clinico'), {
      email: 'clinico@eliseos-test.mx',
      nombre: 'Clínico Test',
      activo: true,
      permissionModelVersion: 2,
      permissions: getTemplatePermissions('personal_clinico'),
    });
    await setDoc(doc(db, 'users', 'staff_finanzas'), {
      email: 'finanzas@eliseos-test.mx',
      nombre: 'Finanzas Test',
      activo: true,
      permissionModelVersion: 2,
      permissions: getTemplatePermissions('finanzas_contador'),
    });
    await setDoc(doc(db, 'users', 'staff_readonly'), {
      email: 'readonly@eliseos-test.mx',
      nombre: 'Solo Lectura',
      activo: true,
      permissionModelVersion: 2,
      permissions: getTemplatePermissions('solo_lectura'),
    });
    await setDoc(doc(db, 'users', 'staff_inactivo'), {
      email: 'inactivo@eliseos-test.mx',
      nombre: 'Staff Inactivo',
      activo: false,
      permissionModelVersion: 2,
      permissions: getTemplatePermissions('administrador_operativo'),
    });

    // Directorio
    await setDoc(doc(db, 'directorio', 'dir_1'), {
      nombre: 'Coach Test',
      puesto: 'Coach',
      userId: 'staff_coach',
    });

    // Clientes y subcolecciones
    await setDoc(doc(db, 'clientes', 'cli_1'), {
      nombre: 'Ana',
      apellidoPaterno: 'Atleta',
      email: 'ana@eliseos-test.mx',
      status: 'active',
      activo: true,
      portalAccessEnabled: true,
      qrToken: 'qr-secret-1',
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    await setDoc(doc(db, 'clientes', 'cli_2'), {
      nombre: 'Luis',
      apellidoPaterno: 'Otro',
      email: 'luis@eliseos-test.mx',
      status: 'active',
      activo: true,
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    await setDoc(doc(db, 'clientes', 'cli_1', 'cargos', 'cargo_1'), {
      tipo: 'venta_pos',
      monto: 240,
      montoPagado: 0,
      totalValidado: 0,
      estatus: 'pendiente',
      isPaid: false,
      createdAt: '2026-12-10T10:00:00.000Z',
    });
    await setDoc(doc(db, 'clientes', 'cli_1', 'paquetesAsignados', 'paq_1'), {
      idPaquete: 'pkg_1',
      nombre: 'Plan Mensual',
      precioOriginal: 1200,
      precioFinal: 1200,
      montoPagado: 0,
      status: 'active',
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    await setDoc(doc(db, 'clientes', 'cli_1', 'clasesAsignadas', 'asig_1'), {
      idClase: 'clase_1',
      estado: 'activa',
      precio: 150,
      totalValidado: 0,
      isPaid: false,
      createdAt: '2026-12-10T10:00:00.000Z',
    });
    await setDoc(doc(db, 'clientes', 'cli_1', 'notasClinicas', 'nc_1'), {
      clienteId: 'cli_1',
      contenido: 'Nota clínica confidencial',
      createdAt: '2026-12-10T10:00:00.000Z',
    });
    await setDoc(doc(db, 'clientes', 'cli_1', 'stripeCheckouts', 'cs_1'), {
      status: 'paid',
    });

    // Clínico
    await setDoc(doc(db, 'consultas', 'cons_1'), {
      clienteId: 'cli_1',
      type: 'normal',
      answers: { diagnosticoMedico: 'Tendinitis' },
      createdAt: '2026-12-10T10:00:00.000Z',
    });
    await setDoc(doc(db, 'citas', 'cita_1'), {
      clienteId: 'cli_1',
      notas: 'Evaluación inicial',
      createdAt: '2026-12-10T10:00:00.000Z',
    });
    await setDoc(doc(db, 'shortUrls', 'hash_token_1'), {
      consultaId: 'cons_1',
      clienteId: 'cli_1',
      type: 'normal',
      tokenVersion: 2,
      revoked: false,
    });
    await setDoc(doc(db, 'notas', 'nota_1'), {
      clienteId: 'cli_1',
      contenido: 'Nota operativa',
      createdAt: '2026-12-10T10:00:00.000Z',
    });

    // Operación y catálogos
    await setDoc(doc(db, 'packages', 'pkg_1'), {
      name: 'Plan Mensual',
      price: 1200,
      activo: true,
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    await setDoc(doc(db, 'productos', 'prod_1'), {
      name: 'Proteína',
      price: 850,
      inventarioInicial: 20,
      inventarioActual: 20,
      activo: true,
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    await setDoc(doc(db, 'clases', 'clase_1'), {
      nombre: 'CrossFit 7am',
      instructor: 'Coach Test',
      precio: 150,
      activo: true,
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    await setDoc(doc(db, 'pasaportes', 'cli_1_2026'), {
      userId: 'cli_1',
      year: 2026,
      totalSellos: 0,
      createdAt: '2026-12-01T10:00:00.000Z',
    });

    // Finanzas
    await setDoc(doc(db, 'transactions', 'tx_1'), {
      type: 'salida',
      amount: 500,
      status: 'pendiente',
      description: 'Compra material',
      createdAt: '2026-12-10T10:00:00.000Z',
    });

    // Colecciones 100% server-only (Admin SDK)
    await setDoc(doc(db, 'portalUserCredentials', 'cli_1'), {
      email: 'ana@eliseos-test.mx',
      passwordHash: 'scrypt_secret_hash',
      active: true,
    });
    await setDoc(doc(db, 'portalUserSessions', 'sess_1'), {
      userId: 'cli_1',
      active: true,
    });
    await setDoc(doc(db, 'memberAccessAuditLogs', 'audit_1'), {
      event: 'login',
    });
    await setDoc(doc(db, 'nominasCoaches', 'nom_1'), {
      total: 4000,
      status: 'closed',
    });
    await setDoc(doc(db, 'coachTarifas', 'dir_1'), {
      hourlyRate: 250,
    });
    await setDoc(doc(db, 'cuposPorFecha', 'clase_1_2026-12-30'), {
      ocupados: 1,
    });
    await setDoc(doc(db, 'accesosLocks', 'cli_1'), {
      lastAccesoAtMs: 1700000000000,
    });
    await setDoc(doc(db, 'integrationSyncLocks', 'clientes'), {
      lastRunAtMs: 1700000000000,
    });
  });
}

console.log('\n=== Pruebas de Firestore Security Rules (@firebase/rules-unit-testing) — FASE 3 ===\n');

// A. Acceso anónimo
await test('A. Acceso anónimo denegado en todas las colecciones privadas, clínicas, financieras, shortUrls y desconocidas', async () => {
  await seedFixtureData();
  const anonDb = testEnv.unauthenticatedContext().firestore();

  const readTargets = [
    doc(anonDb, 'clientes', 'cli_1'),
    doc(anonDb, 'users', 'staff_recepcion'),
    doc(anonDb, 'consultas', 'cons_1'),
    doc(anonDb, 'citas', 'cita_1'),
    doc(anonDb, 'clientes', 'cli_1', 'notasClinicas', 'nc_1'),
    doc(anonDb, 'shortUrls', 'hash_token_1'),
    doc(anonDb, 'transactions', 'tx_1'),
    doc(anonDb, 'portalUserCredentials', 'cli_1'),
    doc(anonDb, 'portalUserSessions', 'sess_1'),
    doc(anonDb, 'nominasCoaches', 'nom_1'),
    doc(anonDb, 'productos', 'prod_1'),
    doc(anonDb, 'packages', 'pkg_1'),
    doc(anonDb, 'clases', 'clase_1'),
    doc(anonDb, 'pasaportes', 'cli_1_2026'),
    doc(anonDb, 'cuposPorFecha', 'clase_1_2026-12-30'),
    doc(anonDb, 'coleccionDesconocida', 'doc_1'),
  ];

  for (const ref of readTargets) {
    await assertFails(getDoc(ref));
  }

  await assertFails(setDoc(doc(anonDb, 'clientes', 'cli_anon'), { nombre: 'Hack' }));
  await assertFails(setDoc(doc(anonDb, 'transactions', 'tx_anon'), { amount: 1 }));
  await assertFails(setDoc(doc(anonDb, 'shortUrls', 'evil'), { consultaId: 'cons_1', type: 'normal', views: 0 }));
});

// B. Usuarios internos (RBAC real, anti-escalamiento, campos privilegiados, inactivos)
await test('B. Usuarios internos: RBAC estricto, usuario inactivo bloqueado, anti-escalamiento en users/{uid} y bloqueo de campos privilegiados', async () => {
  await seedFixtureData();

  // 1) Staff inactivo -> bloqueado en todo
  const inactivoDb = testEnv.authenticatedContext('staff_inactivo').firestore();
  await assertFails(getDoc(doc(inactivoDb, 'clientes', 'cli_1')));
  await assertFails(updateDoc(doc(inactivoDb, 'users', 'staff_inactivo'), { nombre: 'Hack' }));

  // 2) Recepción: puede leer clientes, descontar stock POS, crear ventas; NO puede cambiar precio producto, NO puede cambiar status/qrToken/isMaster cliente, NO puede validar cargos ni leer clínico/finanzas
  const recepDb = testEnv.authenticatedContext('staff_recepcion').firestore();
  await assertSucceeds(getDoc(doc(recepDb, 'clientes', 'cli_1')));
  await assertSucceeds(updateDoc(doc(recepDb, 'productos', 'prod_1'), { inventarioInicial: 19, updatedAt: '2026-12-29T12:00:00.000Z' }));
  await assertFails(updateDoc(doc(recepDb, 'productos', 'prod_1'), { price: 1 }));
  await assertFails(updateDoc(doc(recepDb, 'clientes', 'cli_1'), { status: 'inactive' }));
  await assertFails(updateDoc(doc(recepDb, 'clientes', 'cli_1'), { qrToken: 'hijacked' }));
  await assertFails(updateDoc(doc(recepDb, 'clientes', 'cli_1'), { portalAccessEnabled: false }));
  await assertFails(updateDoc(doc(recepDb, 'clientes', 'cli_1'), { isMaster: true }));
  await assertFails(updateDoc(doc(recepDb, 'clientes', 'cli_1', 'cargos', 'cargo_1'), { isPaid: true, totalValidado: 240 }));
  await assertFails(getDoc(doc(recepDb, 'consultas', 'cons_1')));
  await assertFails(getDoc(doc(recepDb, 'citas', 'cita_1')));
  await assertFails(getDoc(doc(recepDb, 'transactions', 'tx_1')));

  // 3) Coach: puede marcar asistencia, pero NO puede marcar isPaid/totalValidado, NO puede editar clientes ni auto-escalar permisos
  const coachDb = testEnv.authenticatedContext('staff_coach').firestore();
  await assertSucceeds(updateDoc(doc(coachDb, 'clientes', 'cli_1', 'clasesAsignadas', 'asig_1'), { estado: 'asistida' }));
  await assertFails(updateDoc(doc(coachDb, 'clientes', 'cli_1', 'clasesAsignadas', 'asig_1'), { isPaid: true, totalValidado: 150 }));
  await assertFails(updateDoc(doc(coachDb, 'clientes', 'cli_1'), { nombre: 'Editado por coach' }));
  await assertSucceeds(updateDoc(doc(coachDb, 'users', 'staff_coach'), { nombre: 'Coach Renombrado', actualizadoEl: '2026-12-29T12:00:00.000Z' }));
  await assertFails(updateDoc(doc(coachDb, 'users', 'staff_coach'), { isMaster: true }));
  await assertFails(updateDoc(doc(coachDb, 'users', 'staff_coach'), { permissions: { 'configuracion.users.manage': true } }));
  await assertFails(updateDoc(doc(coachDb, 'users', 'staff_recepcion'), { nombre: 'Ajeno' }));

  // 4) Solo lectura: lee módulos operativos, denegado en escrituras y clínico/finanzas
  const roDb = testEnv.authenticatedContext('staff_readonly').firestore();
  await assertSucceeds(getDoc(doc(roDb, 'clientes', 'cli_1')));
  await assertSucceeds(getDoc(doc(roDb, 'clases', 'clase_1')));
  await assertFails(updateDoc(doc(roDb, 'clientes', 'cli_1'), { nombre: 'No' }));
  await assertFails(getDoc(doc(roDb, 'consultas', 'cons_1')));
  await assertFails(getDoc(doc(roDb, 'transactions', 'tx_1')));

  // 5) Finanzas: puede crear/actualizar transactions y validar cargos, NO puede borrar transactions ni tocar nominasCoaches directo
  const finDb = testEnv.authenticatedContext('staff_finanzas').firestore();
  await assertSucceeds(getDoc(doc(finDb, 'transactions', 'tx_1')));
  await assertSucceeds(updateDoc(doc(finDb, 'clientes', 'cli_1', 'cargos', 'cargo_1'), { totalValidado: 100, montoPagado: 100, estatus: 'parcial' }));
  await assertFails(deleteDoc(doc(finDb, 'transactions', 'tx_1')));
  await assertFails(getDoc(doc(finDb, 'nominasCoaches', 'nom_1')));
  await assertFails(getDoc(doc(finDb, 'consultas', 'cons_1')));

  // 6) MASTER: acceso administrativo permitido, pero colecciones 100% server-only siguen cerradas a Client SDK
  const masterDb = testEnv.authenticatedContext('master_1', { isMaster: true }).firestore();
  await assertSucceeds(deleteDoc(doc(masterDb, 'transactions', 'tx_1')));
  await assertFails(getDoc(doc(masterDb, 'portalUserCredentials', 'cli_1')));
  await assertFails(getDoc(doc(masterDb, 'portalUserSessions', 'sess_1')));
  await assertFails(getDoc(doc(masterDb, 'nominasCoaches', 'nom_1')));
  await assertFails(getDoc(doc(masterDb, 'cuposPorFecha', 'clase_1_2026-12-30')));
  await assertFails(setDoc(doc(masterDb, 'directorio', 'dir_hack'), { nombre: 'No directo' }));
});

// C. Portal de miembros y separación de identidades
await test('C. Portal de miembros: separación estricta entre identidad de portal y personal interno (0 acceso directo a Firestore)', async () => {
  await seedFixtureData();

  // Miembro del portal sin Firebase Auth (comportamiento real del navegador)
  const portalAnonDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(portalAnonDb, 'clientes', 'cli_1')));
  await assertFails(getDoc(doc(portalAnonDb, 'clientes', 'cli_2')));
  await assertFails(updateDoc(doc(portalAnonDb, 'clientes', 'cli_1', 'cargos', 'cargo_1'), { isPaid: true }));

  // Incluso un UID autenticado sintético `cli_1` SIN documento `users/cli_1` ni isMaster -> denegado en todo (propio y ajeno)
  const syntheticMemberDb = testEnv.authenticatedContext('cli_1').firestore();
  await assertFails(getDoc(doc(syntheticMemberDb, 'clientes', 'cli_1')));
  await assertFails(getDoc(doc(syntheticMemberDb, 'clientes', 'cli_2')));
  await assertFails(getDoc(doc(syntheticMemberDb, 'clientes', 'cli_1', 'cargos', 'cargo_1')));
  await assertFails(getDoc(doc(syntheticMemberDb, 'clientes', 'cli_1', 'paquetesAsignados', 'paq_1')));
  await assertFails(getDoc(doc(syntheticMemberDb, 'pasaportes', 'cli_1_2026')));
  await assertFails(getDoc(doc(syntheticMemberDb, 'portalUserCredentials', 'cli_1')));
  await assertFails(updateDoc(doc(syntheticMemberDb, 'clientes', 'cli_1', 'paquetesAsignados', 'paq_1'), { montoPagado: 1200 }));
});

// D. Información clínica y protección contra acceso cruzado
await test('D. Información clínica: restringida a personal clínico, bloquea cambio de clienteId (cross-client) y escrituras directas en shortUrls', async () => {
  await seedFixtureData();

  const clinDb = testEnv.authenticatedContext('staff_clinico').firestore();
  await assertSucceeds(getDoc(doc(clinDb, 'consultas', 'cons_1')));
  await assertSucceeds(getDoc(doc(clinDb, 'citas', 'cita_1')));
  await assertSucceeds(getDoc(doc(clinDb, 'clientes', 'cli_1', 'notasClinicas', 'nc_1')));
  await assertSucceeds(getDoc(doc(clinDb, 'shortUrls', 'hash_token_1')));

  // Actualización legítima sin cambiar clienteId -> PASS
  await assertSucceeds(updateDoc(doc(clinDb, 'consultas', 'cons_1'), { status: 'completed' }));
  // Intento de reasignar consulta o cita a otro cliente -> FAIL
  await assertFails(updateDoc(doc(clinDb, 'consultas', 'cons_1'), { clienteId: 'cli_2' }));
  await assertFails(updateDoc(doc(clinDb, 'citas', 'cita_1'), { clienteId: 'cli_2' }));
  // Escritura directa en shortUrls -> FAIL (Admin SDK only)
  await assertFails(setDoc(doc(clinDb, 'shortUrls', 'new_code'), { consultaId: 'cons_1', type: 'normal', views: 0 }));

  // Perfiles no clínicos bloqueados en notasClinicas y shortUrls
  for (const uid of ['staff_recepcion', 'staff_coach', 'staff_finanzas', 'staff_readonly']) {
    const db = testEnv.authenticatedContext(uid).firestore();
    await assertFails(getDoc(doc(db, 'clientes', 'cli_1', 'notasClinicas', 'nc_1')));
    await assertFails(getDoc(doc(db, 'shortUrls', 'hash_token_1')));
  }
});

// E. Operaciones legítimas de navegador y validación de esquemas
await test('E. Operaciones legítimas de navegador pasan y valores maliciosos/negativos son rechazados', async () => {
  await seedFixtureData();

  const recepDb = testEnv.authenticatedContext('staff_recepcion').firestore();
  // Crear venta legítima POS
  await assertSucceeds(addDoc(collection(recepDb, 'ventas'), {
    total: 150,
    subtotal: 150,
    metodoPago: 'efectivo',
    items: [{ id: 'prod_1', quantity: 1, price: 150 }],
  }));
  // Crear cargo POS inicial legítimo (montoPagado: 0, isPaid: false)
  await assertSucceeds(addDoc(collection(recepDb, 'clientes', 'cli_1', 'cargos'), {
    tipo: 'venta_pos',
    monto: 150,
    montoPagado: 0,
    totalValidado: 0,
    estatus: 'pendiente',
    isPaid: false,
  }));
  // Crear cargo intentando marcarlo pagado de inicio -> FAIL
  await assertFails(addDoc(collection(recepDb, 'clientes', 'cli_1', 'cargos'), {
    tipo: 'venta_pos',
    monto: 150,
    montoPagado: 150,
    isPaid: true,
  }));
  // Crear nota operativa legítima -> PASS; con campo extra no permitido -> FAIL
  await assertSucceeds(addDoc(collection(recepDb, 'notas'), {
    clienteId: 'cli_1',
    contenido: 'Cliente preguntó por horarios',
  }));
  await assertFails(addDoc(collection(recepDb, 'notas'), {
    clienteId: 'cli_1',
    contenido: 'Hack',
    isMaster: true,
  }));
  // Monto negativo en venta -> FAIL
  await assertFails(addDoc(collection(recepDb, 'ventas'), { total: -50 }));

  // Pasaporte: coach actualiza pasaporte propio, pero NO puede reasignar userId
  const coachDb = testEnv.authenticatedContext('staff_coach').firestore();
  await assertSucceeds(updateDoc(doc(coachDb, 'pasaportes', 'cli_1_2026'), { totalSellos: 1 }));
  await assertFails(updateDoc(doc(coachDb, 'pasaportes', 'cli_1_2026'), { userId: 'cli_2' }));
});

// F. Consultas (list / query / collectionGroup)
await test('F. Consultas legítimas permitidas y consultas que enumeran colecciones privadas rechazadas', async () => {
  await seedFixtureData();

  const recepDb = testEnv.authenticatedContext('staff_recepcion').firestore();
  const coachDb = testEnv.authenticatedContext('staff_coach').firestore();
  const clinDb = testEnv.authenticatedContext('staff_clinico').firestore();
  const finDb = testEnv.authenticatedContext('staff_finanzas').firestore();
  const anonDb = testEnv.unauthenticatedContext().firestore();

  // Consultas legítimas
  await assertSucceeds(getDocs(collection(recepDb, 'clientes')));
  await assertSucceeds(getDocs(collection(coachDb, 'clases')));
  await assertSucceeds(getDocs(collection(clinDb, 'consultas')));
  await assertSucceeds(getDocs(query(collectionGroup(finDb, 'paquetesAsignados'), where('idPaquete', '==', 'pkg_1'))));

  // Consultas que expondrían datos privados -> FAIL
  await assertFails(getDocs(collection(recepDb, 'consultas')));
  await assertFails(getDocs(collection(coachDb, 'users')));
  await assertFails(getDocs(collection(anonDb, 'shortUrls')));
  await assertFails(getDocs(collection(recepDb, 'shortUrls')));
  await assertFails(getDocs(collection(finDb, 'portalUserCredentials')));
  await assertFails(getDocs(collection(anonDb, 'clientes')));
});

// G. Admin SDK (prueba controlada en emulador)
await test('G. Admin SDK opera server-side sobre colecciones cerradas a Client SDK (portalUserCredentials y nominasCoaches)', async () => {
  await seedFixtureData();

  // Confirmar que Client SDK (incluso MASTER) es bloqueado
  const masterClientDb = testEnv.authenticatedContext('master_1', { isMaster: true }).firestore();
  await assertFails(getDoc(doc(masterClientDb, 'portalUserCredentials', 'cli_1')));
  await assertFails(getDoc(doc(masterClientDb, 'nominasCoaches', 'nom_1')));

  // Confirmar que Admin SDK server-side puede leer/escribir controladamente en el emulador
  const credSnap = await adminDb.collection('portalUserCredentials').doc('cli_1').get();
  assert.equal(credSnap.exists, true);
  assert.equal(credSnap.data().active, true);

  await adminDb.collection('nominasCoaches').doc('nom_admin_test').set({ total: 1200, status: 'draft' });
  const nomSnap = await adminDb.collection('nominasCoaches').doc('nom_admin_test').get();
  assert.equal(nomSnap.exists, true);
  assert.equal(nomSnap.data().total, 1200);
});

await testEnv.clearFirestore();
await testEnv.cleanup();

console.log(`\nResultado Fase 3 Security Rules: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
