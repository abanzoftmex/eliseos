import { NextResponse } from 'next/server';

const SESSION_COOKIE_NAME = 'eliseos_session';

/**
 * Evalúa la política de borde (Edge) para rutas internas sin confiar nunca en
 * cookies manipulables heredadas (`auth-token`, `auth-role`) ni en cookies del Portal.
 * La verificación criptográfica (firma, expiración, revocación y RBAC) ocurre
 * siempre en Node.js (`lib/server/authSession.js` + `lib/server/requirePageAuth.js`).
 */
export function evaluateInternalMiddlewareDecision({ pathname = '/', hasSessionCookie = false }) {
  const isUserPortalRoute =
    pathname === '/portal' ||
    pathname.startsWith('/portal/') ||
    /^\/_next\/data\/[^/]+\/portal(?:\/|\.json)/.test(pathname);
  const isShareRoute = pathname.startsWith('/compartir/');
  const isPublicFichaRoute = pathname.startsWith('/f/');
  const publicRoutes = ['/', '/login'];
  const isPublicNextData = /^\/_next\/data\/[^/]+\/(?:index|login)\.json$/.test(pathname);

  // Permitir rutas del Portal de Atletas (sistema independiente) y rutas públicas
  if (
    isUserPortalRoute ||
    isShareRoute ||
    isPublicFichaRoute ||
    publicRoutes.includes(pathname) ||
    isPublicNextData
  ) {
    return { action: 'next' };
  }

  // En rutas internas protegidas exigir presencia de la cookie oficial `eliseos_session`.
  // Nunca aceptar `auth-token` ni `auth-role` como sustituto de autenticación.
  if (!hasSessionCookie) {
    return { action: 'redirect', destination: '/login' };
  }

  return { action: 'next' };
}

export function middleware(request) {
  const { pathname } = request.nextUrl;
  const rawSession = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const hasSessionCookie = typeof rawSession === 'string' && rawSession.trim().length > 0;

  const decision = evaluateInternalMiddlewareDecision({ pathname, hasSessionCookie });

  if (decision.action === 'redirect') {
    const response = NextResponse.redirect(new URL(decision.destination, request.url));
    response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|img).*)',
  ],
};
