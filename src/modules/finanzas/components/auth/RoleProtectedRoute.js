import { useEffect, useMemo } from "react";
import { useRouter } from "next/router";
import { useAuth } from "../../context/AuthContext";

const RoleProtectedRoute = ({
  children,
  requiredPermissions = [],
  requireAll = false,
}) => {
  const {
    user,
    roleLoading,
    loading,
    canUserAccessRoute,
    checkPermission,
  } = useAuth();
  const router = useRouter();

  const isAuthorized = useMemo(() => {
    if (loading || roleLoading || !user) return false;
    if (requiredPermissions.length === 0) return true;
    if (!canUserAccessRoute(router.pathname)) return false;

    if (requireAll) {
      return requiredPermissions.every((permission) =>
        checkPermission(permission)
      );
    }
    return requiredPermissions.some((permission) =>
      checkPermission(permission)
    );
  }, [
    loading,
    roleLoading,
    user,
    router.pathname,
    requiredPermissions,
    requireAll,
    canUserAccessRoute,
    checkPermission,
  ]);

  useEffect(() => {
    if (loading || roleLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (!isAuthorized) {
      router.replace("/finanzas/dashboard");
    }
  }, [loading, roleLoading, user, isAuthorized, router]);

  if (loading || roleLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-sm text-gray-600">Verificando permisos...</p>
        </div>
      </div>
    );
  }

  if (!user || !isAuthorized) {
    return null;
  }

  return children;
};

export default RoleProtectedRoute;
