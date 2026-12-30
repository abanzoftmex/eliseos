/**
 * Pruebas de integridad referencial de proveedores (`providerService.js`):
 *  1. Proveedor sin transacciones -> se puede eliminar.
 *  2. Proveedor con transacción `isDeleted: false` -> no se puede eliminar.
 *  3. Proveedor con transacción sin campo `isDeleted` -> no se puede eliminar.
 *  4. Proveedor con todas las transacciones `isDeleted: true` -> se puede eliminar.
 *  5. Proveedor con varias páginas de transacciones -> recorre paginación y no omite asociaciones.
 *  6. Error de Firestore al consultar -> falla en modo cerrado (nunca retorna `false`) y bloquea borrado.
 *  7. Bloqueo de roles no autorizados (`contador`, `director_general`) y concurrencia en vuelo.
 *  8. (Cuando `FIRESTORE_EMULATOR_HOST` está activo) Verificación real de paginación en Firestore Emulator (`demo-eliseos-test`).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

// Resolver de extensiones `.js` para imports relativos sin extensión (compatible con Next.js/Node ESM)
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        !path.extname(specifier) &&
        context.parentURL
      ) {
        const baseDir = path.dirname(fileURLToPath(context.parentURL));
        const candidate = path.resolve(baseDir, `${specifier}.js`);
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
      throw err;
    }
  },
});

// Variables ficticias de cliente solo si faltan (evita auth/invalid-api-key en Node sin .env.local)
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= 'demo-eliseos-test-api-key';
process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||= 'demo-eliseos-test.firebaseapp.com';
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= 'demo-eliseos-test';
process.env.NEXT_PUBLIC_FIREBASE_APP_ID ||= '1:000000000000:web:demoeliseos';

const {
  checkProviderHasAssociatedTransactions,
  deleteProviderWithIntegrity,
} = await import('../../src/modules/finanzas/services/providerService.js');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}\n    -> ${err?.message || err}`);
    failed++;
  }
}

function makeDoc(id, data) {
  return { id, data: () => data };
}

function makePaginatedFetcher(allDocs, pageSize) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    fetchPage: async (cursor) => {
      calls++;
      const startIndex = cursor ? allDocs.findIndex((d) => d.id === cursor.id) + 1 : 0;
      return allDocs.slice(startIndex, startIndex + pageSize);
    },
  };
}

console.log('\n=== Pruebas de Integridad de Proveedores (Elíseos) ===\n');

await test('1. Proveedor sin transacciones: hasAssociatedTransactions=false y delete() elimina', async () => {
  const pager = makePaginatedFetcher([], 2);
  const hasTx = await checkProviderHasAssociatedTransactions('prov-empty', {
    pageSize: 2,
    fetchPage: pager.fetchPage,
  });
  assert.equal(hasTx, false);

  let deletedId = null;
  const ok = await deleteProviderWithIntegrity('prov-empty', { role: 'administrativo' }, {
    pageSize: 2,
    fetchPage: pager.fetchPage,
    verifyProviderExists: async () => true,
    deleteProviderDoc: async (pid) => {
      deletedId = pid;
    },
  });
  assert.equal(ok, true);
  assert.equal(deletedId, 'prov-empty');
});

await test('2. Proveedor con transacción isDeleted=false: bloquea eliminación sin llamar deleteDoc', async () => {
  const docs = [makeDoc('tx-1', { providerId: 'prov-active', isDeleted: false })];
  const pager = makePaginatedFetcher(docs, 2);

  const hasTx = await checkProviderHasAssociatedTransactions('prov-active', {
    pageSize: 2,
    fetchPage: pager.fetchPage,
  });
  assert.equal(hasTx, true);

  let deleteCalled = false;
  await assert.rejects(
    () =>
      deleteProviderWithIntegrity('prov-active', { role: 'administrativo' }, {
        pageSize: 2,
        fetchPage: pager.fetchPage,
        verifyProviderExists: async () => true,
        deleteProviderDoc: async () => {
          deleteCalled = true;
        },
      }),
    /transacciones asociadas/i
  );
  assert.equal(deleteCalled, false);
});

await test('3. Proveedor con transacción SIN campo isDeleted: bloquea eliminación sin llamar deleteDoc', async () => {
  const docs = [makeDoc('tx-legacy', { providerId: 'prov-legacy', amount: 500 })];
  const pager = makePaginatedFetcher(docs, 2);

  const hasTx = await checkProviderHasAssociatedTransactions('prov-legacy', {
    pageSize: 2,
    fetchPage: pager.fetchPage,
  });
  assert.equal(hasTx, true);

  let deleteCalled = false;
  await assert.rejects(
    () =>
      deleteProviderWithIntegrity('prov-legacy', { role: 'administrativo' }, {
        pageSize: 2,
        fetchPage: pager.fetchPage,
        verifyProviderExists: async () => true,
        deleteProviderDoc: async () => {
          deleteCalled = true;
        },
      }),
    /transacciones asociadas/i
  );
  assert.equal(deleteCalled, false);
});

await test('4. Proveedor con todas las transacciones marcadas isDeleted=true: permite eliminación', async () => {
  const docs = [
    makeDoc('tx-d1', { providerId: 'prov-del', isDeleted: true }),
    makeDoc('tx-d2', { providerId: 'prov-del', isDeleted: true }),
    makeDoc('tx-d3', { providerId: 'prov-del', isDeleted: true }),
  ];
  const pager = makePaginatedFetcher(docs, 2);

  const hasTx = await checkProviderHasAssociatedTransactions('prov-del', {
    pageSize: 2,
    fetchPage: pager.fetchPage,
  });
  assert.equal(hasTx, false);
  assert.equal(pager.calls, 2);

  let deletedId = null;
  const ok = await deleteProviderWithIntegrity('prov-del', { role: 'administrativo' }, {
    pageSize: 2,
    fetchPage: makePaginatedFetcher(docs, 2).fetchPage,
    verifyProviderExists: async () => true,
    deleteProviderDoc: async (pid) => {
      deletedId = pid;
    },
  });
  assert.equal(ok, true);
  assert.equal(deletedId, 'prov-del');
});

await test('5. Proveedor con varias páginas: detecta transacción sin isDeleted en página 3', async () => {
  const docs = [
    makeDoc('tx-p1-1', { providerId: 'prov-multi', isDeleted: true }),
    makeDoc('tx-p1-2', { providerId: 'prov-multi', isDeleted: true }),
    makeDoc('tx-p2-1', { providerId: 'prov-multi', isDeleted: true }),
    makeDoc('tx-p2-2', { providerId: 'prov-multi', isDeleted: true }),
    makeDoc('tx-p3-1', { providerId: 'prov-multi', amount: 1200 }), // sin isDeleted
  ];
  const pager = makePaginatedFetcher(docs, 2);

  const hasTx = await checkProviderHasAssociatedTransactions('prov-multi', {
    pageSize: 2,
    fetchPage: pager.fetchPage,
  });
  assert.equal(hasTx, true);
  assert.equal(pager.calls, 3);

  let deleteCalled = false;
  await assert.rejects(
    () =>
      deleteProviderWithIntegrity('prov-multi', { role: 'administrativo' }, {
        pageSize: 2,
        fetchPage: makePaginatedFetcher(docs, 2).fetchPage,
        verifyProviderExists: async () => true,
        deleteProviderDoc: async () => {
          deleteCalled = true;
        },
      }),
    /transacciones asociadas/i
  );
  assert.equal(deleteCalled, false);
});

await test('6. Error de Firestore al consultar: falla en modo cerrado (nunca devuelve false) y bloquea delete()', async () => {
  const failingFetch = async () => {
    throw new Error('PERMISSION_DENIED: simulated firestore failure');
  };

  await assert.rejects(
    () => checkProviderHasAssociatedTransactions('prov-err', { fetchPage: failingFetch }),
    /No se pudo verificar/i
  );

  let deleteCalled = false;
  await assert.rejects(
    () =>
      deleteProviderWithIntegrity('prov-err', { role: 'administrativo' }, {
        fetchPage: failingFetch,
        verifyProviderExists: async () => true,
        deleteProviderDoc: async () => {
          deleteCalled = true;
        },
      }),
    /No se pudo verificar/i
  );
  assert.equal(deleteCalled, false);
});

await test('7. Bloqueo de roles contador/director_general y protección contra doble eliminación concurrente', async () => {
  await assert.rejects(
    () => deleteProviderWithIntegrity('prov-1', { role: 'contador' }),
    /No tienes permisos/i
  );
  await assert.rejects(
    () => deleteProviderWithIntegrity('prov-1', { role: 'director_general' }),
    /No tienes permisos/i
  );

  // Concurrencia: segunda llamada mientras la primera está en vuelo debe rechazarse
  let releaseFirst;
  const gate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  let deleteCount = 0;

  const sharedLocks = new Set();
  const firstCall = deleteProviderWithIntegrity('prov-race', { role: 'administrativo' }, {
    inFlightDeletes: sharedLocks,
    hasAssociatedTransactions: async () => {
      await gate;
      return false;
    },
    verifyProviderExists: async () => true,
    deleteProviderDoc: async () => {
      deleteCount++;
    },
  });

  await assert.rejects(
    () =>
      deleteProviderWithIntegrity('prov-race', { role: 'administrativo' }, {
        inFlightDeletes: sharedLocks,
        hasAssociatedTransactions: async () => false,
        verifyProviderExists: async () => true,
        deleteProviderDoc: async () => {
          deleteCount++;
        },
      }),
    /eliminación en curso/i
  );

  releaseFirst();
  assert.equal(await firstCall, true);
  assert.equal(deleteCount, 1);
  assert.equal(sharedLocks.has('prov-race'), false);
});

// 8. Prueba real contra Firebase Emulator Suite (cuando está activo)
if (process.env.FIRESTORE_EMULATOR_HOST) {
  await test('8. Firestore Emulator real (demo-eliseos-test): paginación por documentId() detecta isDeleted ausente y respeta isDeleted=true', async () => {
    const { assertEmulatorSafeEnv } = await import('../../lib/server/emulatorPreflight.js');
    assertEmulatorSafeEnv(process.env);

    const { default: admin } = await import('firebase-admin');
    const { FieldPath } = await import('firebase-admin/firestore');
    if (!admin.apps.length) {
      admin.initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID });
    }
    const adminDb = admin.firestore();

    const makeAdminFetcher = (provId, pageSize) => async (cursor) => {
      let q = adminDb
        .collection('transactions')
        .where('providerId', '==', provId)
        .orderBy(FieldPath.documentId())
        .limit(pageSize);
      if (cursor) q = q.startAfter(cursor);
      const snap = await q.get();
      return snap.docs;
    };

    // Sembrar 3 proveedores de prueba en el emulador
    await Promise.all([
      adminDb.collection('providers').doc('emu-prov-clean').set({ name: 'Prov Limpio' }),
      adminDb.collection('providers').doc('emu-prov-missing').set({ name: 'Prov Sin Campo' }),
      adminDb.collection('providers').doc('emu-prov-deleted').set({ name: 'Prov Solo Borradas' }),
      // Prov Sin Campo: 2 docs isDeleted=true en página 1 + 1 doc SIN isDeleted en página 2
      adminDb.collection('transactions').doc('emu-tx-a1').set({ providerId: 'emu-prov-missing', isDeleted: true }),
      adminDb.collection('transactions').doc('emu-tx-a2').set({ providerId: 'emu-prov-missing', isDeleted: true }),
      adminDb.collection('transactions').doc('emu-tx-a3').set({ providerId: 'emu-prov-missing', amount: 250 }),
      // Prov Solo Borradas: 3 docs todos isDeleted=true
      adminDb.collection('transactions').doc('emu-tx-b1').set({ providerId: 'emu-prov-deleted', isDeleted: true }),
      adminDb.collection('transactions').doc('emu-tx-b2').set({ providerId: 'emu-prov-deleted', isDeleted: true }),
      adminDb.collection('transactions').doc('emu-tx-b3').set({ providerId: 'emu-prov-deleted', isDeleted: true }),
    ]);

    assert.equal(
      await checkProviderHasAssociatedTransactions('emu-prov-clean', {
        pageSize: 2,
        fetchPage: makeAdminFetcher('emu-prov-clean', 2),
      }),
      false
    );
    assert.equal(
      await checkProviderHasAssociatedTransactions('emu-prov-missing', {
        pageSize: 2,
        fetchPage: makeAdminFetcher('emu-prov-missing', 2),
      }),
      true
    );
    assert.equal(
      await checkProviderHasAssociatedTransactions('emu-prov-deleted', {
        pageSize: 2,
        fetchPage: makeAdminFetcher('emu-prov-deleted', 2),
      }),
      false
    );
  });
}

console.log(`\nResultado Pruebas Proveedores: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
