/**
 * Script de auditoría (SOLO LECTURA) de usuarios Firebase Auth, `users` y `directorio`.
 * Verifica las 8 cuentas MASTER exactas y detecta inconsistencias, duplicados y huérfanos.
 *
 * Uso: node scripts/auth/audit-users-directorio.mjs
 */

import dotenv from 'dotenv';
import admin from 'firebase-admin';

dotenv.config({ path: '.env.local' });

const EXPECTED_MASTERS = [
  { uid: '9ra1gfd7VlaPSBUq7GkNPQfw3Ve2', email: 'eduardo.fajardo@solucioncorporativa.com', nombre: 'Eduardo Fajardo' },
  { uid: '2chqB1Eh0FQmkQgC71ZGb8ONBbj1', email: 'luis.hernandez@solucioncorporativa.com', nombre: 'Luis Hernandez' },
  { uid: '9YyyH3xi59Ucy2uJIvXJ5fa88l33', email: 'ariana.garcia@solucioncorporativa.com', nombre: 'Ariana Garcia' },
  { uid: 'bni3CsBrJLZjR3hyIFdY5qc8w3F3', email: 'pedro.garcia@solucioncorporativa.com', nombre: 'Pedro Garcia' },
  { uid: 'vye9tk7dmFMIh8P61HUI3Lxv1h12', email: 'octavio.fajardo@solucioncorporativa.com', nombre: 'Octavio Fajardo' },
  { uid: 'kYWFZ4xY5YY1fM5BTDcrc2wsgk33', email: 'admin@prueba.com', nombre: 'Administrador ELÍSEO' },
  { uid: 'n2koK2pgAJh1AxX3Hk5QhnhBrrd2', email: 'desarrollo@proyectosb.mx', nombre: 'PROYECTOSB' },
  { uid: 'Zy7ZqJtGdyMR0nAhnsvzBt4ATUx2', email: 'gabo.hernandez09@gmail.com', nombre: 'Gabriel Hernandez Flores' },
];

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

const adminAuth = admin.auth();
const adminDb = admin.firestore();

async function run() {
  console.log('=== AUDITORÍA USERS / AUTH / DIRECTORIO (SOLO LECTURA) ===\n');

  const [usersSnap, dirSnap, authList] = await Promise.all([
    adminDb.collection('users').get(),
    adminDb.collection('directorio').get(),
    adminAuth.listUsers(1000),
  ]);

  const usersById = new Map();
  usersSnap.forEach((doc) => usersById.set(doc.id, { id: doc.id, ...doc.data() }));

  const authById = new Map();
  authList.users.forEach((u) => authById.set(u.uid, u));

  const dirDocs = dirSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  console.log(`Total Firebase Auth users: ${authById.size}`);
  console.log(`Total Firestore users: ${usersById.size}`);
  console.log(`Total Firestore directorio: ${dirDocs.length}\n`);

  console.log('--- Verificación de las 8 cuentas MASTER ---');
  let allMatched = true;
  for (const m of EXPECTED_MASTERS) {
    const authUser = authById.get(m.uid);
    const fsUser = usersById.get(m.uid);
    const authEmailOk = authUser && authUser.email?.toLowerCase() === m.email.toLowerCase();
    const fsEmailOk = fsUser && fsUser.email?.toLowerCase() === m.email.toLowerCase();
    const hasClaim = authUser?.customClaims?.isMaster === true;
    const hasMirror = fsUser?.isMaster === true;

    if (!authEmailOk || !fsEmailOk) allMatched = false;

    console.log(
      `${authEmailOk && fsEmailOk ? 'OK' : 'DISCREPANCIA'} | ${m.uid} | ${m.email} | Auth:${Boolean(authUser)} | FS:${Boolean(fsUser)} | claimIsMaster:${hasClaim} | fsIsMaster:${hasMirror}`
    );
  }

  // Detectar duplicados de email en directorio y fichas sin userId
  const dirEmails = new Map();
  const dirWithoutUserId = [];
  dirDocs.forEach((d) => {
    if (!d.userId) dirWithoutUserId.push({ id: d.id, email: d.email || '', nombre: d.nombre || '' });
    if (d.email) {
      const k = d.email.trim().toLowerCase();
      dirEmails.set(k, [...(dirEmails.get(k) || []), d.id]);
    }
  });
  const dupDirEmails = [...dirEmails.entries()].filter(([, ids]) => ids.length > 1);

  const authOnly = [...authById.keys()].filter((uid) => !usersById.has(uid));
  const fsOnly = [...usersById.keys()].filter((uid) => !authById.has(uid));

  console.log('\n--- Inconsistencias ---');
  console.log(`Auth sin documento en users: ${authOnly.length}`, authOnly);
  console.log(`Firestore users sin cuenta en Auth: ${fsOnly.length}`, fsOnly);
  console.log(`Directorio sin userId vinculado: ${dirWithoutUserId.length}`);
  console.log(`Emails duplicados en directorio: ${dupDirEmails.length}`);
  console.log(`\nVerificación estricta de las 8 cuentas MASTER: ${allMatched ? 'TODAS COINCIDEN' : 'HAY DISCREPANCIAS'}`);
}

run().catch((err) => {
  console.error('Error en auditoría:', err?.message || err);
  process.exit(1);
});
