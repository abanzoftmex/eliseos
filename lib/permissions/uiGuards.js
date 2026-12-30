/**
 * Guardas deterministas de UI y consultas cliente-side alineadas con `firestore.rules`.
 * Fail-closed: sin autenticación o sin permiso explícito devuelve `false`.
 */

import {
  hasEffectivePermission,
  hasAnyEffectivePermission,
} from './resolver.js';

function normalizeAuthState(authState = {}) {
  return {
    isAuthenticated: authState?.isAuthenticated === true,
    isMaster: authState?.isMaster === true,
    permissions:
      authState?.permissions && typeof authState.permissions === 'object'
        ? authState.permissions
        : {},
  };
}

/**
 * Permisos requeridos para las consultas client-side del Dashboard.
 * Cada booleano refleja exactamente la regla `allow read` correspondiente en `firestore.rules`.
 */
export function getDashboardQueryGuards(authState = {}) {
  const { isAuthenticated, isMaster, permissions } = normalizeAuthState(authState);

  if (!isAuthenticated) {
    return {
      canReadClientes: false,
      canReadClinical: false,
      canEditClinical: false,
      canReadDirectorio: false,
      canReadClases: false,
    };
  }

  return {
    canReadClientes: hasAnyEffectivePermission(
      permissions,
      ['clientes.view', 'finanzas.configuracion.manage', 'ventas.create', 'dashboard.view'],
      isMaster
    ),
    canReadClinical: hasEffectivePermission(permissions, 'clientes.clinical.view', isMaster),
    canEditClinical: hasEffectivePermission(permissions, 'clientes.clinical.edit', isMaster),
    canReadDirectorio: hasAnyEffectivePermission(
      permissions,
      ['directorio.view', 'clases.create', 'clases.edit', 'dashboard.view'],
      isMaster
    ),
    canReadClases: hasAnyEffectivePermission(
      permissions,
      ['clases.view', 'clases.calendar.view', 'dashboard.view', 'ventas.view'],
      isMaster
    ),
  };
}

/**
 * Permisos requeridos para las consultas y secciones de `/clientes/[id]`.
 * Cada booleano refleja exactamente las reglas de `firestore.rules` y las APIs protegidas.
 */
export function getClienteDetailGuards(authState = {}) {
  const { isAuthenticated, isMaster, permissions } = normalizeAuthState(authState);

  if (!isAuthenticated) {
    return {
      canViewClient: false,
      canViewClinical: false,
      canEditClinical: false,
      canEditClient: false,
      canDeleteClient: false,
      canManageAccess: false,
      canViewNotes: false,
      canViewPackages: false,
      canAssignPackages: false,
      canManagePassport: false,
      canViewActivities: false,
      canManageEnrollments: false,
      canViewAccesos: false,
    };
  }

  const canReadClases = hasAnyEffectivePermission(
    permissions,
    ['clases.view', 'clases.calendar.view', 'dashboard.view', 'ventas.view'],
    isMaster
  );
  const canReadClasesAsignadas = hasAnyEffectivePermission(
    permissions,
    ['clientes.view', 'clases.view', 'clases.enrollments.manage', 'clientes.account.view', 'clientes.history.view'],
    isMaster
  );

  return {
    canViewClient: hasAnyEffectivePermission(
      permissions,
      ['clientes.view', 'finanzas.configuracion.manage', 'ventas.create', 'dashboard.view'],
      isMaster
    ),
    canViewClinical: hasEffectivePermission(permissions, 'clientes.clinical.view', isMaster),
    canEditClinical: hasEffectivePermission(permissions, 'clientes.clinical.edit', isMaster),
    canEditClient: hasEffectivePermission(permissions, 'clientes.edit', isMaster),
    canDeleteClient: hasEffectivePermission(permissions, 'clientes.delete', isMaster),
    canManageAccess: hasEffectivePermission(permissions, 'clientes.access.manage', isMaster),
    canViewNotes: hasAnyEffectivePermission(
      permissions,
      ['clientes.view', 'clientes.clinical.view'],
      isMaster
    ),
    canViewPackages: hasAnyEffectivePermission(
      permissions,
      ['clientes.view', 'paquetes.view', 'paquetes.assign', 'finanzas.cuentasPorCobrar.manage'],
      isMaster
    ),
    canAssignPackages: hasEffectivePermission(permissions, 'paquetes.assign', isMaster),
    canManagePassport: hasEffectivePermission(permissions, 'clientes.passport.manage', isMaster),
    canViewActivities: canReadClases && canReadClasesAsignadas,
    canManageEnrollments: hasEffectivePermission(permissions, 'clases.enrollments.manage', isMaster),
    canViewAccesos: hasAnyEffectivePermission(
      permissions,
      ['accesos.view', 'accesos.history.view', 'clientes.history.view'],
      isMaster
    ),
  };
}
