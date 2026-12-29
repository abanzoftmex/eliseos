import { NextResponse } from 'next/server';

const SESSION_COOKIE_NAME = 'eliseos_session';

export function middleware(request) {
  const { pathname } = request.nextUrl;

  const isUserPortalRoute = pathname === '/portal' || pathname.startsWith('/portal/');
  const isShareRoute = pathname.startsWith('/compartir/');
  const isPublicFichaRoute = pathname.startsWith('/f/');
  const publicRoutes = ['/', '/login'];

  // Permitir rutas públicas sin autenticación
  if (isShareRoute || isPublicFichaRoute || isUserPortalRoute) {
    return NextResponse.next();
  }

  // Solo comprobar presencia de cookie HttpOnly `eliseos_session` en Edge Runtime.
  // La verificación criptográfica y de permisos efectivos ocurre SIEMPRE en Node.js
  // (lib/server/authSession.js) y nunca se confía en cookies manipulables como `auth-role`.
  const hasSessionCookie = Boolean(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  const hasLegacyAuthCookie = Boolean(request.cookies.get('auth-token')?.value);

  // En rutas de login/raíz, redirigir solo si ya existe la session cookie segura
  if (publicRoutes.includes(pathname) && hasSessionCookie) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  // En rutas protegidas, permitir transición únicamente si existe cookie legacy para que
  // AuthProvider canjee automáticamente la sesión real de Firebase Auth por `eliseos_session`.
  if (!publicRoutes.includes(pathname) && !hasSessionCookie && !hasLegacyAuthCookie) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|img).*)',
  ],
};
