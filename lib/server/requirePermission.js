/**
 * Helpers de autorización reutilizables para endpoints API de Next.js.
 * Fail-closed: deniegan por defecto (401 sin sesión, 403 sin permiso).
 */

import { getAuthenticatedUser } from './authSession.js';
import {
  hasEffectivePermission,
  hasAnyEffectivePermission,
} from '../permissions/resolver.js';

export async function requireAuth(req, res) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({
      success: false,
      error: 'No autenticado. Inicia sesión para continuar.',
    });
    return null;
  }
  return user;
}

export async function requireMaster(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return null;

  if (user.isMaster !== true) {
    res.status(403).json({
      success: false,
      error: 'Esta acción requiere privilegios MASTER.',
    });
    return null;
  }
  return user;
}

export async function requirePermission(req, res, permissionId) {
  const user = await requireAuth(req, res);
  if (!user) return null;

  if (!hasEffectivePermission(user.permissions, permissionId, user.isMaster)) {
    res.status(403).json({
      success: false,
      error: 'No tienes permisos para realizar esta acción.',
      requiredPermission: permissionId,
    });
    return null;
  }
  return user;
}

export async function requireAnyPermission(req, res, permissionIds = []) {
  const user = await requireAuth(req, res);
  if (!user) return null;

  if (!hasAnyEffectivePermission(user.permissions, permissionIds, user.isMaster)) {
    res.status(403).json({
      success: false,
      error: 'No tienes permisos para realizar esta acción.',
      requiredAnyPermission: permissionIds,
    });
    return null;
  }
  return user;
}
