/**
 * Runner seguro para pruebas sobre Firebase Emulator Suite (`demo-eliseos-test`).
 * Carga `.env.emulator`, purga credenciales heredadas de producción, ejecuta preflight
 * y corre `firebase emulators:exec --only firestore,auth --project demo-eliseos-test`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';
import { assertEmulatorSafeEnv, EMULATOR_PROJECT_ID } from '../../lib/server/emulatorPreflight.js';

const envPath = path.join(process.cwd(), '.env.emulator');
if (!fs.existsSync(envPath)) {
  console.error('Error: .env.emulator no existe.');
  process.exit(1);
}

const emulatorEnv = dotenv.parse(fs.readFileSync(envPath, 'utf8'));

// Construir entorno limpio sin credenciales heredadas de producción
const childEnv = { ...process.env };
for (const key of [
  'GOOGLE_APPLICATION_CREDENTIALS',
  'FIREBASE_PRIVATE_KEY',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PROJECT_ID',
  'NEXT_PUBLIC_FIREBASE_PROJECT_ID',
  'GCLOUD_PROJECT',
  'GOOGLE_CLOUD_PROJECT',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'RESEND_API_KEY',
]) {
  delete childEnv[key];
}

Object.assign(childEnv, emulatorEnv);

// Inyectar OpenJDK 25+ de Homebrew si existe (fallback a openjdk@21)
for (const candidateHome of ['/opt/homebrew/opt/openjdk', '/opt/homebrew/opt/openjdk@21']) {
  if (fs.existsSync(path.join(candidateHome, 'bin/java'))) {
    childEnv.JAVA_HOME = candidateHome;
    childEnv.PATH = `${path.join(candidateHome, 'bin')}:${childEnv.PATH || ''}`;
    break;
  }
}

// Preflight obligatorio antes de lanzar emuladores
const preflight = assertEmulatorSafeEnv(childEnv);
console.log(
  `[Emulator Runner] Preflight OK -> project=${preflight.projectId} firestore=${preflight.firestoreHost} auth=${preflight.authHost}`
);

const testCommand = process.argv[2] || 'node scripts/testing/test-phase2a-emulator.mjs';
const firebaseBin = path.join(process.cwd(), 'node_modules/.bin/firebase');
const cmd = fs.existsSync(firebaseBin) ? firebaseBin : 'npx';
const args = fs.existsSync(firebaseBin)
  ? ['emulators:exec', '--only', 'firestore,auth', '--project', EMULATOR_PROJECT_ID, testCommand]
  : ['firebase', 'emulators:exec', '--only', 'firestore,auth', '--project', EMULATOR_PROJECT_ID, testCommand];

const result = spawnSync(cmd, args, {
  stdio: 'inherit',
  env: childEnv,
});

process.exit(result.status ?? 1);
