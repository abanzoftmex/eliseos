/**
 * Resolutor determinista de permisos efectivos (fail-closed).
 * Compatible con frontend (browser) y backend (Node.js).
 */

import {
  ALL_PERMISSION_IDS,
  PERMISSIONS_BY_ID,
  CORE_LEGACY_MODULE_MAP,
  FINANZAS_LEGACY_PERMISSION_MAP,
  MASTER_ONLY_DELEGATION_IDS,
  ROUTE_PERMISSION_MAP,
} from './catalog.js';
import { getTemplatePermissions } from './templates.js';

export function buildAllPermissionsMap() {
  const map = {};
  ALL_PERMISSION_IDS.forEach((id) => {
    map[id] = true;
  });
  return map;
}

/**
 * Expande dependencias transitivas (`requires`) sobre un mapa de permisos válidos.
 */
export function expandDependencies(permissionsMap) {
  const result = {};
  const queue = Object.keys(permissionsMap).filter(
    (id) => permissionsMap[id] === true && PERMISSIONS_BY_ID[id]
  );

  while (queue.length > 0) {
    const current = queue.shift();
    if (result[current]) continue;
    result[current] = true;
    const deps = PERMISSIONS_BY_ID[current]?.requires || [];
    deps.forEach((dep) => {
      if (PERMISSIONS_BY_ID[dep] && !result[dep]) {
        queue.push(dep);
      }
    });
  }

  return result;
}

/**
 * Normaliza entrada de permisos (objeto booleano o arreglo de IDs),
 * descarta permisos desconocidos y garantiza dependencias requeridas.
 */
export function normalizePermissionsInput(rawPermissions) {
  const clean = {};
  if (!rawPermissions) return clean;

  if (Array.isArray(rawPermissions)) {
    rawPermissions.forEach((id) => {
      if (typeof id === 'string' && PERMISSIONS_BY_ID[id]) {
        clean[id] = true;
      }
    });
  } else if (typeof rawPermissions === 'object') {
    Object.entries(rawPermissions).forEach(([id, enabled]) => {
      if (enabled === true && PERMISSIONS_BY_ID[id]) {
        clean[id] = true;
      }
    });
  }

  return expandDependencies(clean);
}

/**
 * Activa o desactiva un permiso respetando dependencias:
 * - Al activar: agrega transitivamente sus dependencias `requires`.
 * - Al desactivar: retira también los permisos que dependen de él.
 * Nunca agrega permisos que no sean requeridos (p. ej. delete NO agrega edit).
 */
export function togglePermissionWithDependencies(currentMap = {}, permId, enabled) {
  if (!PERMISSIONS_BY_ID[permId]) {
    return { ...currentMap };
  }

  const next = {};
  Object.entries(currentMap).forEach(([k, v]) => {
    if (v === true && PERMISSIONS_BY_ID[k]) next[k] = true;
  });

  if (enabled) {
    next[permId] = true;
    return expandDependencies(next);
  }

  // Desactivar permId y dependientes transitivos
  delete next[permId];
  const toRemove = [permId];
  while (toRemove.length > 0) {
    const target = toRemove.shift();
    ALL_PERMISSION_IDS.forEach((candidate) => {
      if (!next[candidate]) return;
      const reqs = PERMISSIONS_BY_ID[candidate]?.requires || [];
      if (reqs.includes(target)) {
        delete next[candidate];
        toRemove.push(candidate);
      }
    });
  }
  return next;
}

/**
 * Mapeo legacy SOLO para cuentas antiguas que aún no tienen permissionModelVersion >= 2.
 * Fail-closed: cualquier rol desconocido o ausente devuelve mapa vacío.
 */
export function resolveLegacyRolePermissions(rol) {
  switch (rol) {
    case 'admin':
      return getTemplatePermissions('administrador_operativo');
    case 'coach':
    case 'staff':
      return getTemplatePermissions('coach');
    case 'medico':
      return getTemplatePermissions('personal_clinico');
    case 'personal':
    case 'asistente':
      return getTemplatePermissions('recepcion');
    case 'invitado':
      return getTemplatePermissions('solo_lectura');
    default:
      return {};
  }
}

/**
 * Resuelve los permisos efectivos de un usuario.
 * isMaster SOLO debe provenir de verificación confiable del servidor (Custom Claim).
 */
export function resolveEffectivePermissions({ userDoc, isMaster = false } = {}) {
  if (!userDoc || userDoc.activo === false) {
    return {};
  }

  if (isMaster === true) {
    return buildAllPermissionsMap();
  }

  if (userDoc.permissionModelVersion >= 2 && userDoc.permissions && typeof userDoc.permissions === 'object') {
    return normalizePermissionsInput(userDoc.permissions);
  }

  // Compatibilidad temporal para usuarios existentes sin modelo v2
  return resolveLegacyRolePermissions(userDoc.rol);
}

export function canAccessFinanzas(effectivePermissions = {}, isMaster = false) {
  if (isMaster === true) return true;
  if (!effectivePermissions || typeof effectivePermissions !== 'object') return false;
  return Object.keys(effectivePermissions).some(
    (id) => effectivePermissions[id] === true && id.startsWith('finanzas.')
  );
}

/**
 * Evalúa un permiso (soporta IDs v2 y claves legacy de Core y Finanzas).
 */
export function hasEffectivePermission(effectivePermissions = {}, permissionId, isMaster = false) {
  if (isMaster === true) return true;
  if (!permissionId || !effectivePermissions || typeof effectivePermissions !== 'object') {
    return false;
  }

  // Clave directa del catálogo v2
  if (PERMISSIONS_BY_ID[permissionId]) {
    return effectivePermissions[permissionId] === true;
  }

  // Alias especial legacy 'finanzas'
  if (permissionId === 'finanzas') {
    return canAccessFinanzas(effectivePermissions, isMaster);
  }

  // Alias legacy de Core
  if (CORE_LEGACY_MODULE_MAP[permissionId]) {
    return effectivePermissions[CORE_LEGACY_MODULE_MAP[permissionId]] === true;
  }

  // Alias legacy de Finanzas (canViewDashboard, canManageTransactions, etc.)
  if (FINANZAS_LEGACY_PERMISSION_MAP[permissionId]) {
    return FINANZAS_LEGACY_PERMISSION_MAP[permissionId].some(
      (mappedId) => effectivePermissions[mappedId] === true
    );
  }

  // Fail-closed para permisos desconocidos
  return false;
}

export function hasAnyEffectivePermission(effectivePermissions = {}, permissionIds = [], isMaster = false) {
  if (isMaster === true) return true;
  if (!Array.isArray(permissionIds) || permissionIds.length === 0) return true;
  return permissionIds.some((id) => hasEffectivePermission(effectivePermissions, id, isMaster));
}

/**
 * Devuelve la lista de permisos (OR) requeridos para una ruta Next.js.
 * - null: ruta pública (no requiere auth ni permiso).
 * - []: requiere solo estar autenticado.
 * - ['perm.a', ...]: requiere al menos uno de esos permisos.
 */
export function getRequiredPermissionsForRoute(pathname) {
  if (!pathname) return ['__deny__'];

  if (
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/portal' ||
    pathname.startsWith('/portal/') ||
    pathname.startsWith('/f/') ||
    pathname.startsWith('/compartir/')
  ) {
    return null;
  }

  if (Object.prototype.hasOwnProperty.call(ROUTE_PERMISSION_MAP, pathname)) {
    return ROUTE_PERMISSION_MAP[pathname];
  }

  // Coincidencia con patrones dinámicos [id] / [token]
  for (const [pattern, required] of Object.entries(ROUTE_PERMISSION_MAP)) {
    if (!pattern.includes('[')) continue;
    const regexStr = `^${pattern.replace(/\[[^\]]+\]/g, '[^/]+')}$`;
    if (new RegExp(regexStr).test(pathname)) {
      return required;
    }
  }

  // Fail-closed para rutas internas no declaradas
  return ['__deny__'];
}

/**
 * Deriva el campo legacy `role` de Finanzas para compatibilidad histórica en documentos `users`.
 */
export function deriveLegacyFinanzasRole(effectivePermissions = {}) {
  if (
    effectivePermissions['finanzas.configuracion.manage'] &&
    effectivePermissions['finanzas.movimientos.delete']
  ) {
    return 'administrativo';
  }
  if (
    effectivePermissions['finanzas.ingresos.create'] ||
    effectivePermissions['finanzas.egresos.create'] ||
    effectivePermissions['finanzas.movimientos.edit']
  ) {
    return 'contador';
  }
  if (canAccessFinanzas(effectivePermissions, false)) {
    return 'director_general';
  }
  return 'personal';
}

/**
 * Valida la delegación de permisos bajo principio de mínimo privilegio (fail-closed):
 * 1. Impide autoasignación / automodificación (`actorUid === targetUid`).
 * 2. Permite a MASTER administrar permisos de otros usuarios.
 * 3. Si `requireMasterOnly` está activo, solo MASTER puede cambiar permisos de terceros.
 * 4. Impide que un no-MASTER modifique permisos reservados en `MASTER_ONLY_DELEGATION_IDS`.
 * 5. Verifica permisos efectivos del actor: un no-MASTER nunca puede delegar ni revocar
 *    permisos que su propia cuenta no posee (incluyendo dependencias transitivas).
 */
export function validatePermissionDelegation({
  actorIsMaster = false,
  actorUid = null,
  targetUid = null,
  actorPermissions = {},
  previousPermissions = {},
  nextPermissions = {},
  requireMasterOnly = false,
} = {}) {
  if (actorUid && targetUid && String(actorUid) === String(targetUid)) {
    return {
      allowed: false,
      code: 'self_modification_forbidden',
      reason: 'No puedes modificar tus propios permisos ni autoasignarte privilegios.',
    };
  }

  if (actorIsMaster === true) {
    return { allowed: true };
  }

  const actorNorm = normalizePermissionsInput(actorPermissions);
  const prevNorm = normalizePermissionsInput(previousPermissions);
  const nextNorm = normalizePermissionsInput(nextPermissions);

  const allKeys = new Set([...Object.keys(prevNorm), ...Object.keys(nextNorm)]);
  const changedIds = [];
  for (const id of allKeys) {
    const prevVal = prevNorm[id] === true;
    const nextVal = nextNorm[id] === true;
    if (prevVal !== nextVal) {
      changedIds.push(id);
    }
  }

  if (requireMasterOnly === true && changedIds.length > 0) {
    return {
      allowed: false,
      code: 'master_required',
      reason: 'Solo una cuenta MASTER puede administrar los permisos de otros usuarios.',
    };
  }

  for (const restrictedId of MASTER_ONLY_DELEGATION_IDS) {
    const prevVal = prevNorm[restrictedId] === true;
    const nextVal = nextNorm[restrictedId] === true;
    if (prevVal !== nextVal) {
      return {
        allowed: false,
        code: 'master_only_permission',
        missingPermission: restrictedId,
        reason: `Solo una cuenta MASTER puede modificar el permiso "${restrictedId}".`,
      };
    }
  }

  for (const permId of changedIds) {
    if (actorNorm[permId] !== true) {
      return {
        allowed: false,
        code: 'exceeds_actor_permissions',
        missingPermission: permId,
        reason: `No puedes delegar ni modificar el permiso "${permId}" porque tu cuenta no posee ese permiso.`,
      };
    }
  }

  return { allowed: true };
}
