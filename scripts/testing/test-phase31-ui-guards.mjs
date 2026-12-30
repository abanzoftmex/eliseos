/**
 * Suite de verificación Fase 3.1:
 *  1. Guardas de UI/consultas (`getDashboardQueryGuards` y `getClienteDetailGuards`) por los 6 perfiles + anónimo.
 *  2. Verificación estática de `DirectorioFormModal.jsx` (sin escrituras directas a Firestore) y 0 escrituras directas a `directorio` en `src/`.
 *  3. Verificación estática de guardas aplicadas en `src/pages/clientes/[id]/index.js`, `src/pages/dashboard.js` y `src/components/Dashboard.jsx`.
 *  4. Verificación estática de 0 dependencias Client SDK en todas las APIs de `src/pages/api/`.
 *  5. Pruebas unitarias en memoria del verificador solo lectura `scripts/auth/verify-master-claims.mjs` (sin red ni Firebase).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getDashboardQueryGuards,
  getClienteDetailGuards,
} from '../../lib/permissions/uiGuards.js';
import { getTemplatePermissions } from '../../lib/permissions/templates.js';
import {
  EXPECTED_MASTERS,
  evaluateMasterAccounts,
  formatMasterVerificationTable,
} from '../auth/verify-master-claims.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}\n  -> ${err?.message || err}`);
    failed++;
  }
}

function walkFiles(dir, exts = ['.js', '.jsx', '.mjs']) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// 1. Guardas de UI para Dashboard y Detalle de Cliente por los 6 perfiles
// ---------------------------------------------------------------------------

test('Anónimo: todas las guardas de Dashboard y Cliente Detail son false (fail-closed)', () => {
  const dash = getDashboardQueryGuards({ isAuthenticated: false, isMaster: true, permissions: {} });
  assert.equal(dash.canReadClientes, false);
  assert.equal(dash.canReadClinical, false);
  assert.equal(dash.canEditClinical, false);
  assert.equal(dash.canReadDirectorio, false);
  assert.equal(dash.canReadClases, false);

  const detail = getClienteDetailGuards({ isAuthenticated: false, isMaster: true, permissions: {} });
  Object.values(detail).forEach((val) => assert.equal(val, false));
});

test('Perfil MASTER: acceso total en Dashboard y Cliente Detail', () => {
  const dash = getDashboardQueryGuards({ isAuthenticated: true, isMaster: true, permissions: {} });
  assert.equal(dash.canReadClientes, true);
  assert.equal(dash.canReadClinical, true);
  assert.equal(dash.canEditClinical, true);
  assert.equal(dash.canReadDirectorio, true);
  assert.equal(dash.canReadClases, true);

  const detail = getClienteDetailGuards({ isAuthenticated: true, isMaster: true, permissions: {} });
  Object.values(detail).forEach((val) => assert.equal(val, true));
});

test('Perfil personal_clinico: acceso clínico habilitado sin edición/eliminación administrativa de clientes', () => {
  const perms = getTemplatePermissions('personal_clinico');
  const dash = getDashboardQueryGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(dash.canReadClientes, true);
  assert.equal(dash.canReadClinical, true);
  assert.equal(dash.canEditClinical, true);
  assert.equal(dash.canReadDirectorio, true);
  assert.equal(dash.canReadClases, true);

  const detail = getClienteDetailGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(detail.canViewClinical, true);
  assert.equal(detail.canEditClinical, true);
  assert.equal(detail.canViewNotes, true);
  assert.equal(detail.canViewAccesos, true);
  assert.equal(detail.canViewActivities, true);
  assert.equal(detail.canEditClient, false);
  assert.equal(detail.canDeleteClient, false);
  assert.equal(detail.canManageEnrollments, false);
  assert.equal(detail.canManagePassport, false);
});

test('Perfil recepcion: bloquea consultas clínicas y permite operación de clientes, paquetes, actividades y accesos', () => {
  const perms = getTemplatePermissions('recepcion');
  const dash = getDashboardQueryGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(dash.canReadClientes, true);
  assert.equal(dash.canReadClinical, false);
  assert.equal(dash.canEditClinical, false);
  assert.equal(dash.canReadDirectorio, true);
  assert.equal(dash.canReadClases, true);

  const detail = getClienteDetailGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(detail.canViewClinical, false);
  assert.equal(detail.canEditClinical, false);
  assert.equal(detail.canEditClient, true);
  assert.equal(detail.canDeleteClient, false);
  assert.equal(detail.canViewPackages, true);
  assert.equal(detail.canAssignPackages, true);
  assert.equal(detail.canManagePassport, true);
  assert.equal(detail.canViewActivities, true);
  assert.equal(detail.canManageEnrollments, true);
  assert.equal(detail.canViewAccesos, true);
});

test('Perfil coach: bloquea consultas clínicas y edición de clientes; permite clases, pasaporte y accesos', () => {
  const perms = getTemplatePermissions('coach');
  const dash = getDashboardQueryGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(dash.canReadClientes, true);
  assert.equal(dash.canReadClinical, false);
  assert.equal(dash.canEditClinical, false);
  assert.equal(dash.canReadDirectorio, true);
  assert.equal(dash.canReadClases, true);

  const detail = getClienteDetailGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(detail.canViewClinical, false);
  assert.equal(detail.canEditClinical, false);
  assert.equal(detail.canEditClient, false);
  assert.equal(detail.canDeleteClient, false);
  assert.equal(detail.canManagePassport, true);
  assert.equal(detail.canViewActivities, true);
  assert.equal(detail.canManageEnrollments, false);
  assert.equal(detail.canViewAccesos, true);
});

test('Perfil finanzas_contador: bloquea consultas clínicas y accesos (evita PERMISSION_DENIED en accesos)', () => {
  const perms = getTemplatePermissions('finanzas_contador');
  const dash = getDashboardQueryGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(dash.canReadClientes, true);
  assert.equal(dash.canReadClinical, false);
  assert.equal(dash.canEditClinical, false);
  assert.equal(dash.canReadDirectorio, true);
  assert.equal(dash.canReadClases, true);

  const detail = getClienteDetailGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(detail.canViewClinical, false);
  assert.equal(detail.canEditClinical, false);
  assert.equal(detail.canViewAccesos, false);
  assert.equal(detail.canEditClient, false);
  assert.equal(detail.canDeleteClient, false);
  assert.equal(detail.canManagePassport, false);
  assert.equal(detail.canViewPackages, true);
});

test('Perfil solo_lectura: bloquea consultas clínicas y toda acción de escritura', () => {
  const perms = getTemplatePermissions('solo_lectura');
  const dash = getDashboardQueryGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(dash.canReadClientes, true);
  assert.equal(dash.canReadClinical, false);
  assert.equal(dash.canEditClinical, false);
  assert.equal(dash.canReadDirectorio, true);
  assert.equal(dash.canReadClases, true);

  const detail = getClienteDetailGuards({ isAuthenticated: true, isMaster: false, permissions: perms });
  assert.equal(detail.canViewClinical, false);
  assert.equal(detail.canEditClinical, false);
  assert.equal(detail.canEditClient, false);
  assert.equal(detail.canDeleteClient, false);
  assert.equal(detail.canAssignPackages, false);
  assert.equal(detail.canManagePassport, false);
  assert.equal(detail.canManageEnrollments, false);
  assert.equal(detail.canViewAccesos, true);
  assert.equal(detail.canViewActivities, true);
});

// ---------------------------------------------------------------------------
// 2. Auditoría estática de DirectorioFormModal y escrituras directas en directorio
// ---------------------------------------------------------------------------

test('DirectorioFormModal.jsx no importa firebase/firestore ni escribe directo en directorio', () => {
  const filePath = path.join(ROOT, 'src/components/DirectorioFormModal.jsx');
  const src = fs.readFileSync(filePath, 'utf8');
  assert.equal(src.includes('firebase/firestore'), false, 'No debe importar firebase/firestore');
  assert.equal(/\b(addDoc|updateDoc|setDoc|deleteDoc)\s*\(/.test(src), false, 'No debe llamar escrituras Firestore');
  assert.equal(src.includes('/api/directorio/'), true, 'Debe editar vía PUT /api/directorio/[id]');
  assert.equal(src.includes('/directorio/nuevo'), true, 'Debe redirigir altas a /directorio/nuevo');
});

test('Ningún archivo cliente en src/ escribe directamente a la colección directorio', () => {
  const srcFiles = walkFiles(path.join(ROOT, 'src')).filter(
    (f) => !f.includes(`${path.sep}pages${path.sep}api${path.sep}`)
  );

  const directWritePattern =
    /(addDoc|setDoc|updateDoc|deleteDoc)\s*\([\s\S]{0,160}['"`]directorio['"`]/;

  const offenders = [];
  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    if (directWritePattern.test(content)) {
      offenders.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(offenders, [], `Escrituras directas a directorio encontradas en: ${offenders.join(', ')}`);
});

// ---------------------------------------------------------------------------
// 3. Auditoría estática de guardas en clientes/[id], dashboard.js y Dashboard.jsx
// ---------------------------------------------------------------------------

test('clientes/[id]/index.js, dashboard.js y Dashboard.jsx aplican las guardas de permisos', () => {
  const clienteDetail = fs.readFileSync(path.join(ROOT, 'src/pages/clientes/[id]/index.js'), 'utf8');
  assert.equal(clienteDetail.includes('getClienteDetailGuards'), true);
  assert.equal(clienteDetail.includes('guards.canViewClinical'), true);
  assert.equal(clienteDetail.includes('guards.canViewAccesos'), true);
  assert.equal(clienteDetail.includes('guards.canViewActivities'), true);

  const activeDash = fs.readFileSync(path.join(ROOT, 'src/pages/dashboard.js'), 'utf8');
  assert.equal(activeDash.includes('getDashboardQueryGuards'), true);
  assert.equal(activeDash.includes('guards.canReadClinical'), true);
  assert.equal(activeDash.includes("permission: 'clientes.clinical.view'"), true);

  const legacyDash = fs.readFileSync(path.join(ROOT, 'src/components/Dashboard.jsx'), 'utf8');
  assert.equal(legacyDash.includes('getDashboardQueryGuards'), true);
  assert.equal(legacyDash.includes('guards.canReadClinical'), true);
  assert.equal(legacyDash.includes('guards.canEditClinical'), true);
});

// ---------------------------------------------------------------------------
// 4. Verificación de 0 dependencias Client SDK en todas las rutas API
// ---------------------------------------------------------------------------

test('Todas las rutas API en src/pages/api/ tienen 0 dependencias de Firebase Client SDK', () => {
  const apiDir = path.join(ROOT, 'src/pages/api');
  const apiFiles = walkFiles(apiDir);
  assert.equal(apiFiles.length, 83, `Se esperaban 83 rutas API, encontradas ${apiFiles.length}`);

  const forbidden = [
    /from\s+['"]firebase\/(firestore|auth|app|storage)['"]/,
    /require\(['"]firebase\/(firestore|auth|app|storage)['"]\)/,
    /from\s+['"][^'"]*lib\/firebase['"]/,
    /from\s+['"][^'"]*firebaseConfig['"]/,
  ];

  const offenders = [];
  for (const file of apiFiles) {
    const content = fs.readFileSync(file, 'utf8');
    if (forbidden.some((re) => re.test(content))) {
      offenders.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(offenders, [], `APIs con Client SDK: ${offenders.join(', ')}`);
});

// ---------------------------------------------------------------------------
// 5. Pruebas unitarias en memoria del verificador solo lectura MASTER
// ---------------------------------------------------------------------------

test('verify-master-claims.mjs evalúa correctamente las 8 cuentas MASTER y detecta faltantes', () => {
  assert.equal(EXPECTED_MASTERS.length, 8);

  const allGoodAuth = new Map();
  const allGoodFs = new Map();
  for (const m of EXPECTED_MASTERS) {
    allGoodAuth.set(m.uid, {
      uid: m.uid,
      email: m.email,
      disabled: false,
      customClaims: { isMaster: true },
    });
    allGoodFs.set(m.uid, {
      email: m.email,
      activo: true,
      isMaster: true,
    });
  }

  const okEval = evaluateMasterAccounts(EXPECTED_MASTERS, allGoodAuth, allGoodFs);
  assert.equal(okEval.allOk, true);
  assert.equal(okEval.summary.passed, 8);

  const table = formatMasterVerificationTable(okEval.rows);
  assert.equal(table.includes('| 1 | Eduardo Fajardo |'), true);
  assert.equal(table.includes('| 8 | Gabriel Hernandez Flores |'), true);

  // Simular una cuenta sin custom claim isMaster: true
  const brokenAuth = new Map(allGoodAuth);
  brokenAuth.set(EXPECTED_MASTERS[0].uid, {
    uid: EXPECTED_MASTERS[0].uid,
    email: EXPECTED_MASTERS[0].email,
    disabled: false,
    customClaims: {},
  });

  const badEval = evaluateMasterAccounts(EXPECTED_MASTERS, brokenAuth, allGoodFs);
  assert.equal(badEval.allOk, false);
  assert.equal(badEval.summary.missingClaim, 1);
  assert.equal(badEval.rows[0].issues.includes('SIN_CLAIM_IS_MASTER'), true);
});

console.log(`\n=== RESUMEN FASE 3.1 UI GUARDS: ${passed} PASS, ${failed} FAIL ===`);
if (failed > 0) {
  process.exit(1);
}
