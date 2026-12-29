/**
 * Limpia EXCLUSIVAMENTE los datos del Firebase Emulator Suite local.
 * Falla cerrado si el proyecto es elise-7e942 o si los hosts no son localhost/127.0.0.1.
 *
 * Uso:
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
 *   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *   FIREBASE_PROJECT_ID=demo-eliseos-test \
 *   node scripts/testing/clear-emulator.mjs
 */

const PRODUCTION_PROJECT_ID = 'elise-7e942';

async function clearEmulator() {
  const projectId = process.env.FIREBASE_PROJECT_ID || '';
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST || '';
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';

  if (!projectId || projectId === PRODUCTION_PROJECT_ID || !projectId.startsWith('demo-')) {
    throw new Error(`[GUARD] Bloqueado: FIREBASE_PROJECT_ID debe iniciar con "demo-" y nunca ser "${PRODUCTION_PROJECT_ID}".`);
  }
  if (!firestoreHost.startsWith('127.0.0.1:') && !firestoreHost.startsWith('localhost:')) {
    throw new Error(`[GUARD] Bloqueado: FIRESTORE_EMULATOR_HOST debe ser localhost/127.0.0.1.`);
  }
  if (!authHost.startsWith('127.0.0.1:') && !authHost.startsWith('localhost:')) {
    throw new Error(`[GUARD] Bloqueado: FIREBASE_AUTH_EMULATOR_HOST debe ser localhost/127.0.0.1.`);
  }

  const firestoreUrl = `http://${firestoreHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`;
  const authUrl = `http://${authHost}/emulator/v1/projects/${projectId}/accounts`;

  const fsRes = await fetch(firestoreUrl, { method: 'DELETE' });
  if (!fsRes.ok) {
    throw new Error(`Error limpiando Firestore Emulator: HTTP ${fsRes.status}`);
  }

  const authRes = await fetch(authUrl, { method: 'DELETE' });
  if (!authRes.ok) {
    throw new Error(`Error limpiando Auth Emulator: HTTP ${authRes.status}`);
  }

  console.log(`✅ Emuladores limpiados correctamente para proyecto aislado "${projectId}".`);
}

clearEmulator().catch((err) => {
  console.error('❌ Error en clear-emulator:', err.message);
  process.exit(1);
});
