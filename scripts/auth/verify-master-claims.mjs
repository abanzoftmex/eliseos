/**
 * Script de verificación estrictamente de SOLO LECTURA para las 8 cuentas MASTER de Elíseos.
 *
 * Verifica por UID y correo:
 *  - Existencia en Firebase Authentication y estado `disabled === false`.
 *  - Custom Claim `customClaims.isMaster === true` (requerido por `firestore.rules`).
 *  - Existencia del documento espejo en `users/{uid}`, `activo !== false` e `isMaster === true`.
 *
 * NO realiza escrituras, NO modifica claims, NO altera documentos y NO imprime secretos ni tokens.
 *
 * Uso controlado (solo con autorización explícita contra el proyecto destino):
 *   node scripts/auth/verify-master-claims.mjs --confirm-readonly
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXPECTED_MASTERS = [
  { uid: '9ra1gfd7VlaPSBUq7GkNPQfw3Ve2', email: 'eduardo.fajardo@solucioncorporativa.com', nombre: 'Eduardo Fajardo' },
  { uid: '2chqB1Eh0FQmkQgC71ZGb8ONBbj1', email: 'luis.hernandez@solucioncorporativa.com', nombre: 'Luis Hernandez' },
  { uid: '9YyyH3xi59Ucy2uJIvXJ5fa88l33', email: 'ariana.garcia@solucioncorporativa.com', nombre: 'Ariana Garcia' },
  { uid: 'bni3CsBrJLZjR3hyIFdY5qc8w3F3', email: 'pedro.garcia@solucioncorporativa.com', nombre: 'Pedro Garcia' },
  { uid: 'vye9tk7dmFMIh8P61HUI3Lxv1h12', email: 'octavio.fajardo@solucioncorporativa.com', nombre: 'Octavio Fajardo' },
  { uid: 'kYWFZ4xY5YY1fM5BTDcrc2wsgk33', email: 'admin@prueba.com', nombre: 'Administrador ELÍSEO' },
  { uid: 'n2koK2pgAJh1AxX3Hk5QhnhBrrd2', email: 'desarrollo@proyectosb.mx', nombre: 'PROYECTOSB' },
  { uid: 'Zy7ZqJtGdyMR0nAhnsvzBt4ATUx2', email: 'gabo.hernandez09@gmail.com', nombre: 'Gabriel Hernandez Flores' },
];

/**
 * Función pura de evaluación para las cuentas MASTER.
 * Permite probar la lógica de verificación en memoria sin conexión a Firebase.
 */
export function evaluateMasterAccounts(expectedList = EXPECTED_MASTERS, authByUid = new Map(), fsByUid = new Map()) {
  const rows = [];
  let missingAuth = 0;
  let missingClaim = 0;
  let emailMismatch = 0;
  let disabled = 0;
  let missingFirestore = 0;
  let missingFirestoreMirror = 0;
  let inactiveFirestore = 0;

  for (const expected of expectedList) {
    const authRecord = authByUid instanceof Map ? authByUid.get(expected.uid) : authByUid?.[expected.uid];
    const fsDoc = fsByUid instanceof Map ? fsByUid.get(expected.uid) : fsByUid?.[expected.uid];

    const authExists = Boolean(authRecord);
    const authEmailMatch =
      authExists &&
      typeof authRecord.email === 'string' &&
      authRecord.email.trim().toLowerCase() === expected.email.trim().toLowerCase();
    const authActive = authExists && authRecord.disabled !== true;
    const claimIsMaster = authExists && authRecord.customClaims?.isMaster === true;

    const fsExists = Boolean(fsDoc);
    const fsEmailMatch =
      fsExists &&
      typeof fsDoc.email === 'string' &&
      fsDoc.email.trim().toLowerCase() === expected.email.trim().toLowerCase();
    const fsActive = fsExists && fsDoc.activo !== false;
    const fsIsMaster = fsExists && fsDoc.isMaster === true;

    const issues = [];
    if (!authExists) {
      missingAuth++;
      issues.push('FALTA_EN_AUTH');
    } else {
      if (!authEmailMatch) {
        emailMismatch++;
        issues.push('EMAIL_AUTH_DIFERENTE');
      }
      if (!authActive) {
        disabled++;
        issues.push('AUTH_DESHABILITADA');
      }
      if (!claimIsMaster) {
        missingClaim++;
        issues.push('SIN_CLAIM_IS_MASTER');
      }
    }

    if (!fsExists) {
      missingFirestore++;
      issues.push('FALTA_DOC_USERS');
    } else {
      if (!fsEmailMatch) {
        emailMismatch++;
        issues.push('EMAIL_USERS_DIFERENTE');
      }
      if (!fsActive) {
        inactiveFirestore++;
        issues.push('USERS_INACTIVO');
      }
      if (!fsIsMaster) {
        missingFirestoreMirror++;
        issues.push('SIN_ESPEJO_IS_MASTER');
      }
    }

    rows.push({
      nombre: expected.nombre,
      email: expected.email,
      uid: expected.uid,
      authExists,
      authActive,
      claimIsMaster,
      fsExists,
      fsActive,
      fsIsMaster,
      ok: issues.length === 0,
      issues,
    });
  }

  return {
    rows,
    allOk: rows.length === expectedList.length && rows.every((r) => r.ok),
    summary: {
      total: rows.length,
      passed: rows.filter((r) => r.ok).length,
      missingAuth,
      missingClaim,
      emailMismatch,
      disabled,
      missingFirestore,
      missingFirestoreMirror,
      inactiveFirestore,
    },
  };
}

/**
 * Formatea el resultado en una tabla Markdown lista para bitácora operativa (sin secretos).
 */
export function formatMasterVerificationTable(rows = []) {
  const header = [
    '| # | Nombre | Correo | UID | Auth activo | Claim `isMaster: true` | `users/{uid}` activo | Espejo `isMaster` | Estado |',
    '|---|---|---|---|---|---|---|---|---|',
  ];

  const body = rows.map((row, index) => {
    const status = row.ok ? 'OK' : `REVISAR (${row.issues.join(', ')})`;
    return `| ${index + 1} | ${row.nombre} | ${row.email} | \`${row.uid}\` | ${row.authActive ? 'Sí' : 'No'} | ${row.claimIsMaster ? 'Sí' : 'No'} | ${row.fsActive ? 'Sí' : 'No'} | ${row.fsIsMaster ? 'Sí' : 'No'} | ${status} |`;
  });

  return [...header, ...body].join('\n');
}

async function main() {
  if (!process.argv.includes('--confirm-readonly')) {
    console.error(
      'Modo seguro: este script consulta Firebase Auth y Firestore en modo SOLO LECTURA.\n' +
        'Para ejecutarlo contra el proyecto configurado en .env.local, pasa explícitamente:\n' +
        '  node scripts/auth/verify-master-claims.mjs --confirm-readonly'
    );
    process.exit(2);
  }

  const [{ default: dotenv }, { default: admin }] = await Promise.all([
    import('dotenv'),
    import('firebase-admin'),
  ]);

  dotenv.config({ path: '.env.local' });

  const projectId =
    process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey) {
    console.error('Faltan variables de entorno de Firebase Admin en .env.local.');
    process.exit(1);
  }

  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId,
        clientEmail,
        privateKey,
      }),
    });
  }

  const adminAuth = admin.auth();
  const adminDb = admin.firestore();

  const authByUid = new Map();
  const fsByUid = new Map();

  for (const expected of EXPECTED_MASTERS) {
    try {
      const userRecord = await adminAuth.getUser(expected.uid);
      authByUid.set(expected.uid, {
        uid: userRecord.uid,
        email: userRecord.email || '',
        disabled: Boolean(userRecord.disabled),
        customClaims: userRecord.customClaims || {},
      });
    } catch {
      authByUid.set(expected.uid, null);
    }

    try {
      const snap = await adminDb.collection('users').doc(expected.uid).get();
      fsByUid.set(expected.uid, snap.exists ? snap.data() : null);
    } catch {
      fsByUid.set(expected.uid, null);
    }
  }

  const evaluation = evaluateMasterAccounts(EXPECTED_MASTERS, authByUid, fsByUid);

  console.log(`=== VERIFICACIÓN SOLO LECTURA DE CUSTOM CLAIMS MASTER (${projectId}) ===\n`);
  console.log(formatMasterVerificationTable(evaluation.rows));
  console.log('\nResumen:', JSON.stringify(evaluation.summary));

  if (!evaluation.allOk) {
    console.error(
      '\nBLOQUEADOR DETECTADO: al menos una cuenta MASTER no cumple con Custom Claim `isMaster: true` o documento espejo.'
    );
    process.exit(1);
  }

  console.log('\nRESULTADO: 8/8 cuentas MASTER verificadas correctamente (SOLO LECTURA).');
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((err) => {
    console.error('Error en verificación SOLO LECTURA:', err?.message || err);
    process.exit(1);
  });
}
