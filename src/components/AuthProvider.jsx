import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/router';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from '../../lib/firebase';
import useAuthStore, { AUTH_BROADCAST_CHANNEL } from '../store/authStore';
import {
  getRequiredPermissionsForRoute,
  hasAnyEffectivePermission,
  hasEffectivePermission,
} from '../../lib/permissions/resolver';

const SESSION_REVALIDATE_TTL_MS = 60_000; // 60 s en navegación interna
const FOCUS_REVALIDATE_TTL_MS = 30_000;   // 30 s al volver a foco de pestaña

// Deduplicación de verificaciones en vuelo (evita ráfagas en StrictMode / renders concurrentes)
let inFlightSessionPromise = null;

/**
 * Evaluador puro y síncrono de autorización por ruta (fail-closed).
 */
export function evaluateRouteAuthorization({ user, isMaster, permissions, pathname, pageProps = {} }) {
  if (!user) return false;
  if (isMaster === true) return true;

  const perms = permissions && typeof permissions === 'object' ? permissions : {};

  if (pageProps.requiredMaster === true) return false;
  if (pageProps.requiredPermission) {
    return hasEffectivePermission(perms, pageProps.requiredPermission, false);
  }
  if (Array.isArray(pageProps.requiredAnyPermission)) {
    return hasAnyEffectivePermission(perms, pageProps.requiredAnyPermission, false);
  }

  const routeReqs = getRequiredPermissionsForRoute(pathname);
  if (routeReqs === null || routeReqs.length === 0) return true;
  if (routeReqs.includes('__deny__')) return false;
  return hasAnyEffectivePermission(perms, routeReqs, false);
}

/**
 * Consulta y verifica la sesión en servidor con deduplicación en vuelo.
 * Retorna:
 *   - { status: 'ok', user }
 *   - { status: 'unauthorized' } (401/403 real: expirada, revocada o inactiva)
 *   - { status: 'error', message } (error transitorio de red o 5xx)
 */
async function fetchVerifiedSessionFromServer() {
  if (inFlightSessionPromise) {
    return inFlightSessionPromise;
  }

  inFlightSessionPromise = (async () => {
    try {
      const sessionRes = await fetch('/api/auth/session', {
        method: 'GET',
        credentials: 'same-origin',
      });

      if (sessionRes.ok) {
        const data = await sessionRes.json().catch(() => ({}));
        if (data?.user) {
          return { status: 'ok', user: data.user };
        }
        return { status: 'unauthorized' };
      }

      if (sessionRes.status >= 500) {
        return {
          status: 'error',
          message: 'El servidor no pudo verificar tu sesión en este momento.',
        };
      }

      // 401/403: intentar transición única si existe sesión válida de Firebase Client Auth sin cookie aún
      const currentFirebaseUser = await new Promise((resolve) => {
        if (auth.currentUser) return resolve(auth.currentUser);
        const timeout = setTimeout(() => resolve(null), 1500);
        const unsub = onAuthStateChanged(auth, (u) => {
          clearTimeout(timeout);
          unsub();
          resolve(u);
        });
      });

      if (currentFirebaseUser) {
        const idToken = await currentFirebaseUser.getIdToken();
        const exchangeRes = await fetch('/api/auth/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ idToken }),
        });

        if (exchangeRes.ok) {
          const exData = await exchangeRes.json().catch(() => ({}));
          if (exData?.user) {
            return { status: 'ok', user: exData.user };
          }
        } else if (exchangeRes.status >= 500) {
          return {
            status: 'error',
            message: 'El servidor no pudo renovar tu sesión en este momento.',
          };
        } else {
          await signOut(auth).catch(() => {});
        }
      }

      return { status: 'unauthorized' };
    } catch {
      return {
        status: 'error',
        message: 'No pudimos conectar con el servidor para verificar tu sesión.',
      };
    } finally {
      inFlightSessionPromise = null;
    }
  })();

  return inFlightSessionPromise;
}

const AuthProvider = ({ children, pageProps = {} }) => {
  const router = useRouter();
  const hasHydrated = useAuthStore((s) => s.hasHydrated);
  const currentUser = useAuthStore((s) => s.currentUser);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isMaster = useAuthStore((s) => s.isMaster);
  const permissions = useAuthStore((s) => s.permissions);
  const sessionVerified = useAuthStore((s) => s.sessionVerified);
  const lastVerifiedAt = useAuthStore((s) => s.lastVerifiedAt);
  const sessionCheckError = useAuthStore((s) => s.sessionCheckError);
  const setCurrentUser = useAuthStore((s) => s.setCurrentUser);
  const clearSessionState = useAuthStore((s) => s.clearSessionState);
  const setSessionCheckError = useAuthStore((s) => s.setSessionCheckError);
  const setIsRevalidating = useAuthStore((s) => s.setIsRevalidating);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const publicRoutes = ['/', '/login'];
  const isUserPortalRoute =
    router.pathname === '/portal' || router.pathname.startsWith('/portal/');
  const isPublicFichaRoute = router.pathname.startsWith('/f/');
  const isShareRoute = router.pathname.startsWith('/compartir/');

  const requireAuth =
    pageProps.requireAuth !== false &&
    !publicRoutes.includes(router.pathname) &&
    !isPublicFichaRoute &&
    !isShareRoute &&
    !isUserPortalRoute;

  const verifySession = useCallback(
    async ({ silent = false, fromBroadcast = false } = {}) => {
      if (silent) {
        setIsRevalidating(true);
      } else {
        setSessionCheckError(null);
      }

      const result = await fetchVerifiedSessionFromServer();

      if (!mountedRef.current) return;

      if (silent) {
        setIsRevalidating(false);
      }

      if (result.status === 'ok') {
        setCurrentUser(result.user, result.user.rol, result.user, {
          broadcast: !fromBroadcast && !silent,
        });
        return;
      }

      if (result.status === 'unauthorized') {
        await signOut(auth).catch(() => {});
        clearSessionState({ broadcast: false });
        if (router.pathname !== '/login') {
          router.replace('/login');
        }
        return;
      }

      // Error transitorio de red o 5xx:
      // - Si no había sesión verificada todavía, mostrar estado controlado fail-closed con "Reintentar".
      // - Si ya había una sesión válida verificada en esta pestaña, no cerrar sesión por un microcorte;
      //   reintentar en la próxima navegación/foco (las APIs siguen validando en servidor).
      if (!silent) {
        setSessionCheckError(result.message);
      }
    },
    [clearSessionState, router, setCurrentUser, setIsRevalidating, setSessionCheckError]
  );

  // 1. Verificación inicial (solo cuando sessionVerified === false) y revalidación silenciosa por TTL en navegación
  useEffect(() => {
    if (!hasHydrated || !requireAuth) return;

    if (!sessionVerified || !isAuthenticated || !currentUser) {
      verifySession({ silent: false });
      return;
    }

    const elapsed = Date.now() - (lastVerifiedAt || 0);
    if (elapsed >= SESSION_REVALIDATE_TTL_MS) {
      verifySession({ silent: true });
    }
  }, [
    hasHydrated,
    requireAuth,
    router.pathname,
    sessionVerified,
    isAuthenticated,
    currentUser,
    lastVerifiedAt,
    verifySession,
  ]);

  // 2. Revalidación silenciosa al regresar a foco de pestaña
  useEffect(() => {
    if (typeof window === 'undefined' || !requireAuth) return;

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState !== 'visible') return;
      const state = useAuthStore.getState();
      if (!state.sessionVerified || !state.isAuthenticated) return;
      const elapsed = Date.now() - (state.lastVerifiedAt || 0);
      if (elapsed >= FOCUS_REVALIDATE_TTL_MS) {
        verifySession({ silent: true });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [requireAuth, verifySession]);

  // 3. Sincronización multi-pestaña (logout y actualización de sesión/permisos)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
      return;
    }

    const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
    channel.onmessage = (event) => {
      const msg = event?.data || {};
      if (msg.type === 'LOGOUT') {
        clearSessionState({ broadcast: false });
        if (requireAuth && router.pathname !== '/login') {
          router.replace('/login');
        }
      } else if (msg.type === 'SESSION_UPDATED') {
        if (requireAuth) {
          verifySession({ silent: true, fromBroadcast: true });
        }
      }
    };

    return () => {
      channel.close();
    };
  }, [clearSessionState, requireAuth, router, verifySession]);

  // 4. Evaluación síncrona de permisos para la ruta actual (0 ms de flash en navegación interna)
  const isRouteAllowed = useMemo(() => {
    if (!requireAuth) return true;
    if (!sessionVerified || !isAuthenticated || !currentUser) return false;
    return evaluateRouteAuthorization({
      user: currentUser,
      isMaster,
      permissions,
      pathname: router.pathname,
      pageProps,
    });
  }, [
    requireAuth,
    sessionVerified,
    isAuthenticated,
    currentUser,
    isMaster,
    permissions,
    router.pathname,
    pageProps.requiredMaster,
    pageProps.requiredPermission,
    pageProps.requiredAnyPermission,
  ]);

  // Redirección controlada al dashboard si tiene dashboard.view pero no permiso para la ruta solicitada
  useEffect(() => {
    if (!requireAuth || !sessionVerified || !isAuthenticated || isRouteAllowed) {
      return;
    }
    if (
      router.pathname !== '/dashboard' &&
      hasEffectivePermission(permissions, 'dashboard.view', isMaster)
    ) {
      router.replace('/dashboard');
    }
  }, [requireAuth, sessionVerified, isAuthenticated, isRouteAllowed, router, permissions, isMaster]);

  // Rutas públicas: render inmediato sin bloqueo
  if (!requireAuth) {
    return children;
  }

  // Error temporal de red durante la verificación inicial (fail-closed)
  if (!sessionVerified && sessionCheckError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="bg-white rounded-2xl shadow-lg border border-gray-200 max-w-md w-full p-8 text-center">
          <h1 className="text-xl font-bold text-gray-900 mb-2">
            No se pudo verificar la sesión
          </h1>
          <p className="text-sm text-gray-600 mb-6">{sessionCheckError}</p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              type="button"
              onClick={() => verifySession({ silent: false })}
              className="px-5 py-2.5 bg-[#1c4040] hover:bg-[#255252] text-white font-semibold rounded-xl text-sm"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => {
                clearSessionState({ broadcast: false });
                router.replace('/login');
              }}
              className="px-5 py-2.5 border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 font-semibold rounded-xl text-sm"
            >
              Ir al login
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Loading inicial ÚNICAMENTE antes de verificar la sesión (recarga, URL directa o nueva pestaña)
  if (!hasHydrated || !sessionVerified || !isAuthenticated || !currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <svg
            className="animate-spin h-10 w-10 mx-auto text-[#1c4040]"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
          <p className="text-gray-600 mt-4">
            {!hasHydrated ? 'Cargando...' : 'Verificando permisos...'}
          </p>
        </div>
      </div>
    );
  }

  // Acceso denegado (evaluado síncronamente: nunca muestra contenido protegido ni parpadea)
  if (!isRouteAllowed) {
    if (
      router.pathname !== '/dashboard' &&
      hasEffectivePermission(permissions, 'dashboard.view', isMaster)
    ) {
      return null;
    }
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="bg-white rounded-2xl shadow-lg border border-gray-200 max-w-md w-full p-8 text-center">
          <h1 className="text-2xl font-bold text-gray-900 mb-2">Acceso restringido</h1>
          <p className="text-sm text-gray-600 mb-6">
            Tu cuenta no tiene permisos suficientes para acceder a este módulo. Si necesitas acceso, solicítalo a un administrador MASTER.
          </p>
          <button
            type="button"
            onClick={() => router.replace('/perfil')}
            className="px-5 py-2.5 bg-[#1c4040] hover:bg-[#255252] text-white font-semibold rounded-xl text-sm"
          >
            Ir a Mi Perfil
          </button>
        </div>
      </div>
    );
  }

  return children;
};

export default AuthProvider;
