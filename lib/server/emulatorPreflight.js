/**
 * Preflight de seguridad obligatorio para ejecución de Firebase Emulator Suite.
 * Impide de forma estricta (fail-closed) cualquier conexión accidental con `elise-7e942`,
 * credenciales de producción, ADC o Stripe Live.
 */

export const PRODUCTION_PROJECT_ID = 'elise-7e942';
export const EMULATOR_PROJECT_ID = 'demo-eliseos-test';

function isLocalEmulatorHost(hostValue) {
  if (typeof hostValue !== 'string' || !hostValue.trim()) return false;
  const trimmed = hostValue.trim().toLowerCase();
  return /^((127\.0\.0\.1)|(localhost)):\d{2,5}$/.test(trimmed);
}

/**
 * Valida que el entorno apunte exclusivamente al emulador local `demo-eliseos-test`.
 * Lanza Error si detecta cualquier riesgo de conexión a producción.
 */
export function assertEmulatorSafeEnv(env = process.env) {
  const projectCandidates = [
    ['FIREBASE_PROJECT_ID', env.FIREBASE_PROJECT_ID],
    ['NEXT_PUBLIC_FIREBASE_PROJECT_ID', env.NEXT_PUBLIC_FIREBASE_PROJECT_ID],
    ['GCLOUD_PROJECT', env.GCLOUD_PROJECT],
    ['GOOGLE_CLOUD_PROJECT', env.GOOGLE_CLOUD_PROJECT],
  ];

  for (const [key, val] of projectCandidates) {
    if (val && String(val).trim() === PRODUCTION_PROJECT_ID) {
      throw new Error(
        `[Emulator Preflight] BLOQUEADO: ${key} apunta al proyecto real de producción "${PRODUCTION_PROJECT_ID}".`
      );
    }
  }

  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  if (projectId !== EMULATOR_PROJECT_ID || !projectId.startsWith('demo-')) {
    throw new Error(
      `[Emulator Preflight] BLOQUEADO: FIREBASE_PROJECT_ID debe ser exactamente "${EMULATOR_PROJECT_ID}" (recibido: "${projectId || 'vacío'}").`
    );
  }

  const forbiddenCredVars = [
    'GOOGLE_APPLICATION_CREDENTIALS',
    'FIREBASE_PRIVATE_KEY',
    'FIREBASE_CLIENT_EMAIL',
  ];
  for (const credKey of forbiddenCredVars) {
    if (env[credKey] && String(env[credKey]).trim() !== '') {
      throw new Error(
        `[Emulator Preflight] BLOQUEADO: ${credKey} no puede estar presente en entorno de emulador (riesgo de ADC/producción).`
      );
    }
  }

  if (env.STRIPE_SECRET_KEY && String(env.STRIPE_SECRET_KEY).trim().startsWith('sk_live_')) {
    throw new Error(
      '[Emulator Preflight] BLOQUEADO: STRIPE_SECRET_KEY Live (sk_live_) prohibida en pruebas de emulador.'
    );
  }

  if (!isLocalEmulatorHost(env.FIRESTORE_EMULATOR_HOST)) {
    throw new Error(
      `[Emulator Preflight] BLOQUEADO: FIRESTORE_EMULATOR_HOST debe apuntar a 127.0.0.1 o localhost (recibido: "${env.FIRESTORE_EMULATOR_HOST || 'ausente'}").`
    );
  }

  if (!isLocalEmulatorHost(env.FIREBASE_AUTH_EMULATOR_HOST)) {
    throw new Error(
      `[Emulator Preflight] BLOQUEADO: FIREBASE_AUTH_EMULATOR_HOST debe apuntar a 127.0.0.1 o localhost (recibido: "${env.FIREBASE_AUTH_EMULATOR_HOST || 'ausente'}").`
    );
  }

  return {
    ok: true,
    projectId,
    firestoreHost: env.FIRESTORE_EMULATOR_HOST.trim(),
    authHost: env.FIREBASE_AUTH_EMULATOR_HOST.trim(),
  };
}
