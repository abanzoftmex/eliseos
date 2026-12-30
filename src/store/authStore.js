import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { clearUserNameCache } from '../utils/userUtils';
import { deleteCookies } from '../utils/cookieUtils';
import { getSafeLocalStorage } from '../utils/safeStorage';
import {
  hasEffectivePermission,
  hasAnyEffectivePermission,
  resolveLegacyRolePermissions,
  canAccessFinanzas,
} from '../../lib/permissions/resolver';

export const AUTH_BROADCAST_CHANNEL = 'eliseos-auth';

export function broadcastAuthEvent(payload) {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return;
  }
  try {
    const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
    channel.postMessage({ ...payload, timestamp: Date.now() });
    channel.close();
  } catch {
    // Fallback silencioso si el navegador restringe BroadcastChannel
  }
}

const useAuthStore = create(
  persist(
    (set, get) => ({
      currentUser: null,
      userRole: null,
      isMaster: false,
      permissions: {},
      permissionTemplate: null,
      directorioId: null,
      isAuthenticated: false,
      // Estado estrictamente en memoria (NUNCA se persiste en localStorage)
      sessionVerified: false,
      lastVerifiedAt: null,
      sessionCheckError: null,
      isRevalidating: false,
      loading: false,
      hasHydrated: false,
      permissionsVersion: 7,

      // Establecer usuario actual (hidratado preferentemente desde /api/auth/session)
      setCurrentUser: (user, role, sessionData = null, options = {}) => {
        const isMaster = sessionData?.isMaster === true || user?.isMaster === true;
        const permissions =
          sessionData?.permissions && typeof sessionData.permissions === 'object'
            ? sessionData.permissions
            : user?.permissions && typeof user.permissions === 'object'
            ? user.permissions
            : isMaster
            ? {}
            : resolveLegacyRolePermissions(role || user?.rol);

        const verifiedByServer = Boolean(sessionData);

        set({
          currentUser: user,
          userRole: role || user?.rol || null,
          isMaster,
          permissions,
          permissionTemplate:
            sessionData?.permissionTemplate ?? user?.permissionTemplate ?? null,
          directorioId: sessionData?.directorioId ?? user?.directorioId ?? null,
          isAuthenticated: !!user,
          sessionVerified: verifiedByServer,
          lastVerifiedAt: verifiedByServer ? Date.now() : null,
          sessionCheckError: null,
        });

        if (verifiedByServer && options.broadcast !== false) {
          broadcastAuthEvent({
            type: 'SESSION_UPDATED',
            uid: user?.uid || null,
          });
        }
      },

      setSessionVerified: (verified) => {
        set({
          sessionVerified: verified,
          lastVerifiedAt: verified ? Date.now() : null,
        });
      },

      markSessionStale: () => {
        set({ lastVerifiedAt: 0 });
      },

      setSessionCheckError: (message) => {
        set({ sessionCheckError: message || null });
      },

      setIsRevalidating: (val) => {
        set({ isRevalidating: Boolean(val) });
      },

      clearSessionState: (options = {}) => {
        set({
          currentUser: null,
          userRole: null,
          isMaster: false,
          permissions: {},
          permissionTemplate: null,
          directorioId: null,
          isAuthenticated: false,
          sessionVerified: false,
          lastVerifiedAt: null,
          sessionCheckError: null,
          isRevalidating: false,
        });
        if (typeof window !== 'undefined') {
          localStorage.removeItem('auth-storage');
          deleteCookies(['auth-token', 'auth-role']);
        }
        clearUserNameCache();
        if (options.broadcast) {
          broadcastAuthEvent({ type: 'LOGOUT' });
        }
      },

      logout: () => {
        if (typeof window !== 'undefined') {
          fetch('/api/auth/session', { method: 'DELETE' }).catch(() => {});
        }
        get().clearSessionState({ broadcast: true });
      },

      logoutAndClearAll: () => {
        if (typeof window !== 'undefined') {
          fetch('/api/auth/session', { method: 'DELETE' }).catch(() => {});
          localStorage.removeItem('sidebar-preferences');
          localStorage.removeItem('dashboard-view-storage');
        }
        get().clearSessionState({ broadcast: true });
      },

      // Mapa efectivo de permisos
      getPermissions: () => {
        const { permissions } = get();
        return permissions || {};
      },

      // Verifica un permiso (ID v2 o alias legacy). Fail-closed por defecto.
      hasAccess: (permissionId) => {
        const { permissions, isMaster, isAuthenticated } = get();
        if (!isAuthenticated) return false;
        if (isMaster === true) return true;
        return hasEffectivePermission(permissions, permissionId, isMaster);
      },

      hasAnyAccess: (permissionIds = []) => {
        const { permissions, isMaster, isAuthenticated } = get();
        if (!isAuthenticated) return false;
        if (isMaster === true) return true;
        return hasAnyEffectivePermission(permissions, permissionIds, isMaster);
      },

      canAccessFinanzasModule: () => {
        const { permissions, isMaster, isAuthenticated } = get();
        if (!isAuthenticated) return false;
        return canAccessFinanzas(permissions, isMaster);
      },

      isAdmin: () => {
        const { isMaster, permissions, isAuthenticated } = get();
        if (!isAuthenticated) return false;
        return (
          isMaster === true ||
          hasEffectivePermission(permissions, 'configuracion.view', false)
        );
      },

      isMasterUser: () => {
        return get().isMaster === true;
      },

      isMedico: () => {
        return get().userRole === 'medico';
      },

      getRole: () => {
        return get().userRole;
      },

      setLoading: (loading) => {
        set({ loading });
      },

      setHasHydrated: (hasHydrated) => {
        set({ hasHydrated });
      },
    }),
    {
      name: 'auth-storage',
      storage: createJSONStorage(() => getSafeLocalStorage()),
      version: 6,
      // Solo datos básicos de presentación; NUNCA persistir sessionVerified ni lastVerifiedAt
      partialize: (state) => ({
        currentUser: state.currentUser,
        userRole: state.userRole,
        isMaster: false, // Siempre se confirma contra el servidor al rehidratar
        permissions: {},
        permissionTemplate: state.permissionTemplate,
        directorioId: state.directorioId,
        isAuthenticated: state.isAuthenticated,
        permissionsVersion: state.permissionsVersion,
      }),
      migrate: (persistedState) => ({
        currentUser: persistedState?.currentUser || null,
        userRole: persistedState?.userRole || null,
        isMaster: false,
        permissions: {},
        permissionTemplate: null,
        directorioId: null,
        isAuthenticated: Boolean(persistedState?.isAuthenticated),
        permissionsVersion: 7,
      }),
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error('Error hidratando auth-storage:', error);
        }
        state?.setHasHydrated(true);
      },
    }
  )
);

export default useAuthStore;
