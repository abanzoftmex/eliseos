import { useEffect, useMemo } from 'react';
import { useRouter } from 'next/router';
import useAuthStore from '../store/authStore';
import { hasAccessToRoute, getDefaultRouteByRole } from '../utils/permissionsUtils';

export function withAuth(Component, allowedRoles = null) {
  return function ProtectedRoute(props) {
    const router = useRouter();
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const userRole = useAuthStore((s) => s.userRole);
    const isMaster = useAuthStore((s) => s.isMaster);
    const permissions = useAuthStore((s) => s.permissions);
    const hasHydrated = useAuthStore((s) => s.hasHydrated);
    const sessionVerified = useAuthStore((s) => s.sessionVerified);

    const isAllowed = useMemo(() => {
      if (!hasHydrated || !sessionVerified || !isAuthenticated) return false;
      if (isMaster) return true;
      if (allowedRoles && !allowedRoles.includes(userRole)) return false;
      return hasAccessToRoute({ permissions, isMaster }, router.pathname);
    }, [hasHydrated, sessionVerified, isAuthenticated, isMaster, userRole, permissions, router.pathname]);

    useEffect(() => {
      if (!hasHydrated || !sessionVerified) return;
      if (!isAuthenticated) {
        router.replace('/login');
        return;
      }
      if (!isAllowed) {
        router.replace(getDefaultRouteByRole(userRole));
      }
    }, [hasHydrated, sessionVerified, isAuthenticated, isAllowed, userRole, router]);

    if (!hasHydrated || !sessionVerified) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <div className="text-center">
            <svg className="animate-spin h-10 w-10 mx-auto text-[#1c4040]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
            <p className="text-gray-600 mt-4">Verificando acceso...</p>
          </div>
        </div>
      );
    }

    if (!isAllowed) {
      return null;
    }

    return <Component {...props} />;
  };
}

export function usePermissions() {
  const {
    userRole,
    isMaster,
    permissions,
    permissionTemplate,
    hasAccess,
    hasAnyAccess,
    isAdmin,
  } = useAuthStore();
  const router = useRouter();

  return {
    userRole,
    isMaster,
    permissionTemplate,
    permissions,
    hasAccess,
    hasPermission: hasAccess,
    hasAnyPermission: hasAnyAccess,
    isAdmin: isAdmin(),
    checkRole: (roles) =>
      isMaster || (Array.isArray(roles) ? roles.includes(userRole) : userRole === roles),
    redirectIfNoAccess: (permission, redirectTo = '/dashboard') => {
      if (!hasAccess(permission)) {
        router.push(redirectTo);
        return false;
      }
      return true;
    },
  };
}

export function RequireRole({ roles, children, fallback = null }) {
  const { userRole, isMaster } = useAuthStore();
  if (isMaster) return children;
  const hasRequiredRole = Array.isArray(roles) ? roles.includes(userRole) : userRole === roles;
  return hasRequiredRole ? children : fallback;
}

export function RequirePermission({ permission, children, fallback = null }) {
  const { hasAccess } = useAuthStore();
  return hasAccess(permission) ? children : fallback;
}

export default withAuth;
