/**
 * Verificación preflight del entorno aislado de emuladores (Elíseos).
 * Comprueba que `.env.emulator` cumple todas las garantías y que el guard
 * rechaza producción (`elise-7e942`), ADC, service accounts y Stripe Live.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  assertEmulatorSafeEnv,
  PRODUCTION_PROJECT_ID,
  EMULATOR_PROJECT_ID,
} from '../../lib/server/emulatorPreflight.js';

const envPath = path.join(process.cwd(), '.env.emulator');
assert.equal(fs.existsSync(envPath), true, 'Falta el archivo .env.emulator');

const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));

// 1. Validar .env.emulator limpio
const ok = assertEmulatorSafeEnv(parsed);
assert.equal(ok.projectId, EMULATOR_PROJECT_ID);

// 2. Verificar rechazo de producción elise-7e942
assert.throws(
  () => assertEmulatorSafeEnv({ ...parsed, FIREBASE_PROJECT_ID: PRODUCTION_PROJECT_ID }),
  /elise-7e942/
);
assert.throws(
  () => assertEmulatorSafeEnv({ ...parsed, NEXT_PUBLIC_FIREBASE_PROJECT_ID: PRODUCTION_PROJECT_ID }),
  /elise-7e942/
);

// 3. Verificar rechazo de ADC / credenciales de producción
assert.throws(
  () => assertEmulatorSafeEnv({ ...parsed, GOOGLE_APPLICATION_CREDENTIALS: '/tmp/sa.json' }),
  /GOOGLE_APPLICATION_CREDENTIALS/
);
assert.throws(
  () => assertEmulatorSafeEnv({ ...parsed, FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----' }),
  /FIREBASE_PRIVATE_KEY/
);
assert.throws(
  () => assertEmulatorSafeEnv({ ...parsed, FIREBASE_CLIENT_EMAIL: 'sa@elise-7e942.iam.gserviceaccount.com' }),
  /FIREBASE_CLIENT_EMAIL/
);

// 4. Verificar rechazo de Stripe Live y hosts no locales
assert.throws(
  () => assertEmulatorSafeEnv({ ...parsed, STRIPE_SECRET_KEY: 'sk_live_12345' }),
  /sk_live_/
);
assert.throws(
  () => assertEmulatorSafeEnv({ ...parsed, FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' }),
  /FIRESTORE_EMULATOR_HOST/
);

console.log(
  `[PASS] Emulator Preflight OK: project=${ok.projectId}, firestore=${ok.firestoreHost}, auth=${ok.authHost}`
);
