import React, { createContext, useContext } from 'react';
import {
  signOut,
  updatePassword as firebaseUpdatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
} from 'firebase/auth';
import { auth } from '../firebase/firebaseConfig';
import { ROLES, getRolePermissions } from '../services/roleService';
import useAuthStore from '../../../store/authStore';
import {
  hasEffectivePermission,
  hasAnyEffectivePermission,
  getRequiredPermissionsForRoute,
} from '../../../../lib/permissions/resolver';

const AuthContext = createContext({});

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within a Finanzas AuthProvider');
  }
  return context;
};

/**
 * AuthProvider unificado del módulo Finanzas.
 * Consume los permisos efectivos reales desde `useAuthStore` (hidratado por /api/auth/session).
 * FAIL-CLOSED: nunca concede rol admin por defecto ante ausencia o error.
 */
export const AuthProvider = ({ children }) => {
  const currentUser = useAuthStore((state) => state.currentUser);
  const userRole = useAuthStore((state) => state.userRole);
  const isMaster = useAuthStore((state) => state.isMaster);
  const permissions = useAuthStore((state) => state.permissions);
  const storeLogout = useAuthStore((state) => state.logout);
  const hasHydrated = useAuthStore((state) => state.hasHydrated);
  const sessionVerified = useAuthStore((state) => state.sessionVerified);

  const logout = async () => {
    try {
      await signOut(auth).catch(() => {});
      storeLogout();
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  };

  const updatePassword = async (currentPassword, newPassword) => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('No hay un usuario autenticado');
    }
    if (currentPassword) {
      const credential = EmailAuthProvider.credential(fbUser.email, currentPassword);
      await reauthenticateWithCredential(fbUser, credential);
    }
    await firebaseUpdatePassword(fbUser, newPassword);
    return { success: true };
  };

  const checkPermission = (permission) => {
    if (isMaster === true) return true;
    return hasEffectivePermission(permissions || {}, permission, false);
  };

  const getUserPermissions = () => {
    if (isMaster === true) {
      return getRolePermissions(ROLES.ADMIN);
    }
    return permissions || {};
  };

  const canUserAccessRoute = (routePath) => {
    if (isMaster === true) return true;
    const required = getRequiredPermissionsForRoute(routePath);
    if (required === null) return true;
    if (required.length === 0) return true;
    if (required.includes('__deny__')) return false;
    return hasAnyEffectivePermission(permissions || {}, required, false);
  };

  const value = {
    user: currentUser || auth.currentUser,
    userRole: currentUser?.role || userRole || null,
    isMaster,
    permissions: permissions || {},
    roleLoading: !hasHydrated || !sessionVerified,
    loading: !hasHydrated || !sessionVerified,
    logout,
    updatePassword,
    checkPermission,
    getUserPermissions,
    canUserAccessRoute,
    ROLES,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export default AuthProvider;
