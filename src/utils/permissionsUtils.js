/**
 * Capa de compatibilidad unificada sobre el catálogo y resolutor v2 (`lib/permissions/*`).
 */

import {
  ALL_PERMISSION_IDS,
  PERMISSION_MODULES,
  PERMISSIONS_BY_ID,
} from '../../lib/permissions/catalog';
import {
  resolveLegacyRolePermissions,
  hasEffectivePermission,
  hasAnyEffectivePermission,
  getRequiredPermissionsForRoute,
} from '../../lib/permissions/resolver';

export const VALID_ROLES = [
  'admin',
  'coach',
  'staff',
  'medico',
  'personal',
  'asistente',
  'invitado',
];

// Mantener export de compatibilidad
export const ROLE_PERMISSIONS = VALID_ROLES.reduce((acc, role) => {
  acc[role] = Object.keys(resolveLegacyRolePermissions(role));
  return acc;
}, {});

export { PERMISSION_MODULES, PERMISSIONS_BY_ID, ALL_PERMISSION_IDS };

export const getPermissionsByRole = (role) => {
  return Object.keys(resolveLegacyRolePermissions(role));
};

/**
 * Verifica si un usuario (o rol legacy) tiene acceso a una ruta específica.
 * Fail-closed: si la ruta interna no está mapeada, deniega.
 */
export const hasAccessToRoute = (roleOrAuthState, route) => {
  const required = getRequiredPermissionsForRoute(route);
  // Ruta pública
  if (required === null) return true;

  const isAuthObj = roleOrAuthState && typeof roleOrAuthState === 'object';
  const isMaster = isAuthObj ? roleOrAuthState.isMaster === true : false;
  const permissionsMap = isAuthObj
    ? roleOrAuthState.permissions || {}
    : resolveLegacyRolePermissions(roleOrAuthState);

  if (isMaster) return true;
  if (required.length === 0) return true; // Ruta base autenticada (/perfil)
  if (required.includes('__deny__')) return false;

  return hasAnyEffectivePermission(permissionsMap, required, isMaster);
};

export const hasRole = (userRole, allowedRoles) => {
  if (Array.isArray(allowedRoles)) {
    return allowedRoles.includes(userRole);
  }
  return userRole === allowedRoles;
};

export const isAdmin = (role) => {
  return role === 'admin';
};

export const isMedicoOrAdmin = (role) => {
  return ['admin', 'medico'].includes(role);
};

export const getDefaultRouteByRole = () => {
  return '/dashboard';
};

export const getRoleInfo = (role) => {
  const roleInfo = {
    admin: {
      label: 'Administrador operativo',
      color: 'emerald',
      description: 'Gestión operativa del sistema',
      icon: '👑',
    },
    coach: {
      label: 'Coach',
      color: 'teal',
      description: 'Clases, asistencias y seguimiento deportivo',
      icon: '🏋️',
    },
    staff: {
      label: 'Staff',
      color: 'teal',
      description: 'Operación diaria del gimnasio',
      icon: '👤',
    },
    medico: {
      label: 'Personal clínico',
      color: 'blue',
      description: 'Acceso a notas clínicas y evaluaciones',
      icon: '🩺',
    },
    personal: {
      label: 'Personal Interno',
      color: 'cyan',
      description: 'Atención a miembros y operación diaria',
      icon: '👤',
    },
    asistente: {
      label: 'Asistente',
      color: 'amber',
      description: 'Acceso operativo asignado',
      icon: '👤',
    },
    invitado: {
      label: 'Solo lectura',
      color: 'gray',
      description: 'Visualización básica',
      icon: '👁️',
    },
  };

  return roleInfo[role] || roleInfo.invitado;
};

export const isValidRole = (role) => {
  return VALID_ROLES.includes(role);
};

export const getAllRoles = () => {
  return [...VALID_ROLES];
};

/**
 * Evalúa permiso tanto si recibe (role, perm) como ({ permissions, isMaster }, perm).
 */
export const hasPermission = (roleOrAuthState, permission) => {
  if (!permission) return false;
  if (roleOrAuthState && typeof roleOrAuthState === 'object') {
    return hasEffectivePermission(
      roleOrAuthState.permissions || {},
      permission,
      roleOrAuthState.isMaster === true
    );
  }
  const map = resolveLegacyRolePermissions(roleOrAuthState);
  return hasEffectivePermission(map, permission, false);
};
