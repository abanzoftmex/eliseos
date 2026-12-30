import { useState } from 'react';
import { useRouter } from 'next/router';
import { signInWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../../lib/firebase';
import useAuthStore from '../store/authStore';
import {
  Mail,
  Lock,
  LogIn,
  AlertCircle,
  Eye,
  EyeOff,
  CheckCircle2,
  X,
} from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const { setCurrentUser } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Modal de recuperación de contraseña
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetMessage, setResetMessage] = useState('');
  const [resetError, setResetError] = useState('');

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const normalizedEmail = email.trim().toLowerCase();

      // 1. Autenticar con Firebase Authentication
      const userCredential = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      const user = userCredential.user;

      // 2. Obtener ID Token y canjear por Session Cookie HttpOnly verificada en servidor
      const idToken = await user.getIdToken(true);
      const sessionRes = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });

      const sessionData = await sessionRes.json().catch(() => ({}));

      if (!sessionRes.ok || !sessionData.success || !sessionData.user) {
        await signOut(auth);
        throw new Error(sessionData.error || 'Tu cuenta no tiene acceso autorizado al sistema.');
      }

      // 3. Hidratar estado de cliente con datos verificados por el servidor
      setCurrentUser(sessionData.user, sessionData.user.rol, sessionData.user);

      // 4. Navegación SPA al dashboard reutilizando la sesión recién verificada
      await router.replace('/dashboard');
    } catch (err) {
      if (err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password') {
        setError('Correo electrónico o contraseña incorrectos.');
      } else if (err.code === 'auth/user-not-found') {
        setError('No existe una cuenta registrada con este correo electrónico.');
      } else if (err.code === 'auth/user-disabled') {
        setError('Tu cuenta ha sido desactivada. Contacta al administrador.');
      } else if (err.code === 'auth/too-many-requests') {
        setError('Demasiados intentos fallidos. Intenta nuevamente más tarde.');
      } else if (err.code === 'auth/invalid-email') {
        setError('El formato del correo electrónico es inválido.');
      } else {
        setError(err.message || 'Error al iniciar sesión.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setResetError('');
    setResetMessage('');

    const targetEmail = resetEmail.trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setResetError('Ingresa un correo electrónico válido.');
      return;
    }

    setResetLoading(true);
    try {
      await sendPasswordResetEmail(auth, targetEmail);
      // Mensaje neutro para no confirmar existencia de cuentas
      setResetMessage(
        'Si el correo corresponde a una cuenta registrada, recibirás instrucciones para restablecer tu contraseña.'
      );
    } catch (err) {
      if (err.code === 'auth/invalid-email') {
        setResetError('El formato del correo electrónico es inválido.');
      } else if (err.code === 'auth/too-many-requests') {
        setResetError('Demasiadas solicitudes. Intenta nuevamente más tarde.');
      } else {
        setResetMessage(
          'Si el correo corresponde a una cuenta registrada, recibirás instrucciones para restablecer tu contraseña.'
        );
      }
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex">
      {/* Panel izquierdo - Formulario */}
      <div className="flex-1 flex items-center justify-center px-8 py-12 lg:px-16">
        <div className="w-full max-w-md">
          <div className="mb-10">
            <div className="mb-6">
              <img
                src="/img/logo_light.png"
                alt="Elíseos Box & Fitness"
                className="w-72 max-w-full h-auto object-contain"
              />
            </div>
            <h1 className="text-4xl font-bold text-gray-800 mb-3 font-serif">Bienvenido</h1>
            <p className="text-gray-600 text-lg">Inicia sesión en tu cuenta de staff</p>
          </div>

          {error && (
            <div className="mb-8 bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
              <div>
                <p className="text-sm font-medium text-red-900">Error de autenticación</p>
                <p className="text-sm text-red-700 mt-1">{error}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-3">
                Correo Electrónico
              </label>
              <div className="relative">
                <Mail className="absolute left-4 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-12 pr-4 py-4 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-[#1c4040] focus:bg-white transition-all duration-200 text-gray-900"
                  placeholder="usuario@eliseos.mx"
                  disabled={loading}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-3">
                <label className="block text-sm font-medium text-gray-700">
                  Contraseña
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setResetEmail(email);
                    setResetMessage('');
                    setResetError('');
                    setShowResetModal(true);
                  }}
                  className="text-xs font-semibold text-[#1c4040] hover:underline"
                >
                  ¿Olvidaste tu contraseña?
                </button>
              </div>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-12 pr-12 py-4 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-[#1c4040] focus:bg-white transition-all duration-200 text-gray-900"
                  placeholder="••••••••"
                  disabled={loading}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#1c4040] hover:bg-[#255252] text-white py-4 px-6 rounded-xl font-semibold transition-all duration-200 disabled:bg-gray-300 disabled:cursor-not-allowed flex items-center justify-center gap-3 shadow-lg shadow-[#1c4040]/20 mt-8"
            >
              {loading ? (
                <>
                  <svg className="animate-spin h-5 w-5 text-[#c2ef03]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  Iniciando sesión...
                </>
              ) : (
                <>
                  <LogIn size={20} className="text-[#c2ef03]" />
                  Iniciar Sesión
                </>
              )}
            </button>
          </form>

          <div className="mt-12 text-center">
            <p className="text-sm text-gray-500 mb-4">
              ¿No tienes cuenta? Contacta a la administración de Elíseos
            </p>
            <p className="text-xs text-gray-400">
              © {new Date().getFullYear()} Elíseos Box & Fitness. Todos los derechos reservados.
            </p>
          </div>
        </div>
      </div>

      {/* Panel derecho - Imagen */}
      <div className="hidden lg:flex lg:flex-1 relative">
        <div
          className="absolute inset-0 bg-cover bg-center bg-no-repeat"
          style={{ backgroundImage: `url("/img/poster_login.webp")` }}
        />
        <div className="absolute inset-0 bg-[#1c4040]/90"></div>
        <div className="relative z-10 flex flex-col justify-center items-start h-full p-16 text-white">
          <div className="mb-8">
            <img src="/img/logo_dark.png" alt="Logo" className="w-80 max-w-full h-auto object-contain" />
          </div>
          <h2 className="text-3xl font-bold mb-3 font-serif">Elíseos Box & Fitness</h2>
          <p className="text-gray-200 text-lg mb-8 max-w-md">
            Sistema de control operativo y rendimiento atlético
          </p>
          <div className="space-y-4 w-full max-w-sm">
            {[
              'Control y seguimiento de miembros',
              'Notas clínicas y evolución física',
              'Gestión de clases y reservaciones',
              'Control de paquetes y membresías',
            ].map((feature, index) => (
              <div key={index} className="flex items-center gap-3 text-gray-200">
                <div className="w-2 h-2 bg-[#c2ef03] rounded-full"></div>
                <span className="text-sm font-medium">{feature}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Modal recuperación de contraseña */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
              <h3 className="text-lg font-bold text-gray-900">Recuperar contraseña</h3>
              <button
                type="button"
                onClick={() => setShowResetModal(false)}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="p-6 space-y-4">
              <p className="text-sm text-gray-600">
                Ingresa tu correo electrónico registrado y te enviaremos un enlace seguro para restablecer tu contraseña.
              </p>

              {resetError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  {resetError}
                </div>
              )}

              {resetMessage && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-start gap-2">
                  <CheckCircle2 size={18} className="shrink-0 mt-0.5 text-emerald-600" />
                  <span>{resetMessage}</span>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  Correo electrónico
                </label>
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="usuario@eliseos.mx"
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-[#1c4040] focus:border-[#1c4040]"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowResetModal(false)}
                  className="flex-1 py-2.5 px-4 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-xl"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={resetLoading}
                  className="flex-1 py-2.5 px-4 bg-[#1c4040] hover:bg-[#255252] text-white font-semibold rounded-xl disabled:opacity-60"
                >
                  {resetLoading ? 'Enviando...' : 'Enviar enlace'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export async function getServerSideProps(context) {
  const {
    verifyServerSession,
    buildClearSessionCookies,
    hasAnyAuthRelatedCookie,
  } = await import('../../lib/server/authSession');

  context.res?.setHeader?.('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');

  if (hasAnyAuthRelatedCookie(context.req)) {
    const session = await verifyServerSession(context.req);
    if (session.authenticated && session.user) {
      return {
        redirect: {
          destination: '/dashboard',
          permanent: false,
        },
      };
    }
    // Limpiar cookie expirada, revocada, forjada o legacy para evitar bucles
    context.res?.setHeader?.('Set-Cookie', buildClearSessionCookies());
  }

  return { props: {} };
}
