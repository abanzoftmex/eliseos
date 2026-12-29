// lib/firebase.js
import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import { getAuth, connectAuthEmulator } from "firebase/auth";

const PRODUCTION_PROJECT_ID = "elise-7e942";
const USE_EMULATOR = process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === "true";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

if (USE_EMULATOR) {
  const projectId = firebaseConfig.projectId || "";
  if (!projectId || projectId === PRODUCTION_PROJECT_ID || !projectId.startsWith("demo-")) {
    throw new Error(
      `[Firebase Emulator Guard] Bloqueado: en modo emulador NEXT_PUBLIC_FIREBASE_PROJECT_ID debe iniciar con "demo-" y nunca ser "${PRODUCTION_PROJECT_ID}".`
    );
  }
}

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

const db = getFirestore(app);
const storage = getStorage(app);
const auth = getAuth(app);

if (USE_EMULATOR && !globalThis.__ELISEOS_FIREBASE_EMULATORS_CONNECTED__) {
  const firestoreHost = process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST;
  const authHost = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST;

  if (!firestoreHost || !authHost) {
    throw new Error(
      "[Firebase Emulator Guard] Bloqueado: NEXT_PUBLIC_USE_FIREBASE_EMULATOR=true requiere definir FIRESTORE_EMULATOR_HOST y FIREBASE_AUTH_EMULATOR_HOST."
    );
  }

  const [fsHost, fsPortRaw] = firestoreHost.split(":");
  const fsPort = Number(fsPortRaw || 8080);
  connectFirestoreEmulator(db, fsHost, fsPort);
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  globalThis.__ELISEOS_FIREBASE_EMULATORS_CONNECTED__ = true;
}

export { app, db, storage, auth };
