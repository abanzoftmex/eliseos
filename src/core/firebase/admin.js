// Core Firebase Admin SDK Adapter
import admin from 'firebase-admin';

const PRODUCTION_PROJECT_ID = 'elise-7e942';

let adminApp;

function getFirebaseAdmin() {
  if (admin.apps.length > 0) {
    return admin.apps[0];
  }

  const useEmulator =
    process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === 'true' ||
    Boolean(process.env.FIRESTORE_EMULATOR_HOST) ||
    Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST);

  if (useEmulator) {
    const emulatorProjectId = process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '';
    if (!emulatorProjectId || emulatorProjectId === PRODUCTION_PROJECT_ID || !emulatorProjectId.startsWith('demo-')) {
      throw new Error(
        `[Firebase Admin Emulator Guard] Bloqueado: en modo emulador FIREBASE_PROJECT_ID debe iniciar con "demo-" y nunca ser "${PRODUCTION_PROJECT_ID}".`
      );
    }
    if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      throw new Error(
        '[Firebase Admin Emulator Guard] Bloqueado: GOOGLE_APPLICATION_CREDENTIALS no puede estar definida en modo emulador.'
      );
    }
    if (
      !process.env.FIRESTORE_EMULATOR_HOST ||
      !/^((127\.0\.0\.1)|(localhost)):\d{2,5}$/i.test(process.env.FIRESTORE_EMULATOR_HOST.trim())
    ) {
      throw new Error(
        '[Firebase Admin Emulator Guard] Bloqueado: FIRESTORE_EMULATOR_HOST debe apuntar a 127.0.0.1 o localhost.'
      );
    }
    return admin.initializeApp({ projectId: emulatorProjectId });
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  let privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (privateKey) {
    privateKey = privateKey.replace(/\\n/g, '\n');
  }

  if (projectId && clientEmail && privateKey) {
    try {
      return admin.initializeApp({
        credential: admin.credential.cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
    } catch (err) {
      console.error('Error initializing Firebase Admin SDK with cert:', err);
    }
  }

  try {
    return admin.initializeApp();
  } catch (err) {
    console.error('Error fallback initializing Firebase Admin SDK:', err);
  }

  return admin;
}

adminApp = getFirebaseAdmin();
const adminDb = admin.apps.length ? admin.firestore() : null;
const adminAuth = admin.apps.length ? admin.auth() : null;

export { admin, adminDb, adminAuth };
export default adminApp;
