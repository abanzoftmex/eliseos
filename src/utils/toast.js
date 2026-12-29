import React from 'react';
import toast from 'react-hot-toast';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Info,
  Loader2,
  X,
} from 'lucide-react';

/**
 * Sistema unificado de notificaciones toast de Elíseos
 */

const VARIANT_CONFIG = {
  success: {
    Icon: CheckCircle2,
    duration: 3500,
    role: 'status',
    ariaLive: 'polite',
    containerClass:
      'border-emerald-200 bg-white text-slate-900 shadow-lg shadow-emerald-950/10',
    accentClass: 'bg-emerald-500',
    iconWrapClass: 'bg-emerald-50 text-emerald-600',
  },
  error: {
    Icon: XCircle,
    duration: 6000,
    role: 'alert',
    ariaLive: 'assertive',
    containerClass:
      'border-red-200 bg-white text-slate-900 shadow-lg shadow-red-950/10',
    accentClass: 'bg-red-500',
    iconWrapClass: 'bg-red-50 text-red-600',
  },
  warning: {
    Icon: AlertTriangle,
    duration: 4500,
    role: 'status',
    ariaLive: 'polite',
    containerClass:
      'border-amber-200 bg-white text-slate-900 shadow-lg shadow-amber-950/10',
    accentClass: 'bg-amber-500',
    iconWrapClass: 'bg-amber-50 text-amber-600',
  },
  info: {
    Icon: Info,
    duration: 4500,
    role: 'status',
    ariaLive: 'polite',
    containerClass:
      'border-[#1c4040]/20 bg-white text-slate-900 shadow-lg shadow-[#1c4040]/10',
    accentClass: 'bg-[#1c4040]',
    iconWrapClass: 'bg-[#1c4040]/10 text-[#1c4040]',
  },
  loading: {
    Icon: Loader2,
    duration: Infinity,
    role: 'status',
    ariaLive: 'polite',
    containerClass:
      'border-[#1c4040]/20 bg-white text-slate-900 shadow-lg shadow-[#1c4040]/10',
    accentClass: 'bg-[#1c4040]',
    iconWrapClass: 'bg-[#1c4040]/10 text-[#1c4040]',
    spin: true,
  },
};

const renderEliseosToast = (t, type, message) => {
  const cfg = VARIANT_CONFIG[type] || VARIANT_CONFIG.info;
  const Icon = cfg.Icon;

  return (
    <div
      role={cfg.role}
      aria-live={cfg.ariaLive}
      className={`pointer-events-auto relative flex w-[calc(100vw-2rem)] max-w-sm items-start gap-3 overflow-hidden rounded-2xl border p-3.5 pr-10 transition-all duration-200 sm:w-full ${
        cfg.containerClass
      } ${
        t.visible
          ? 'translate-y-0 scale-100 opacity-100'
          : '-translate-y-2 scale-95 opacity-0'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-1 ${cfg.accentClass}`}
      />
      <div
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${cfg.iconWrapClass}`}
      >
        <Icon
          className={`h-4 w-4 ${cfg.spin ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
      </div>
      <div className="min-w-0 flex-1 pt-0.5 text-sm font-medium leading-snug text-slate-800 whitespace-pre-line break-words">
        {message}
      </div>
      {type !== 'loading' && (
        <button
          type="button"
          onClick={() => toast.dismiss(t.id)}
          aria-label="Cerrar notificación"
          className="absolute right-2.5 top-2.5 rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#1c4040]/30"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

const showVariantToast = (type, message, options = {}) => {
  const cfg = VARIANT_CONFIG[type] || VARIANT_CONFIG.info;
  const { duration, id, ...rest } = options || {};
  const normalizedMessage = message == null ? '' : message;
  return toast.custom((t) => renderEliseosToast(t, type, normalizedMessage), {
    id,
    duration: typeof duration === 'number' ? duration : cfg.duration,
    ...rest,
  });
};

export const showSuccessToast = (message, options = {}) =>
  showVariantToast('success', message, options);

export const showErrorToast = (message, options = {}) =>
  showVariantToast('error', message, options);

export const showLoadingToast = (message, options = {}) =>
  showVariantToast('loading', message, options);

export const showInfoToast = (message, options = {}) =>
  showVariantToast('info', message, options);

export const showWarningToast = (message, options = {}) =>
  showVariantToast('warning', message, options);

/**
 * Actualiza un toast existente
 * @param {string} toastId - ID del toast a actualizar
 * @param {string} message - Nuevo mensaje
 * @param {string} type - Tipo: 'success', 'error', 'warning', 'info', 'loading'
 * @param {object} options - Opciones adicionales
 */
export const updateToast = (toastId, message, type = 'success', options = {}) => {
  const normalizedType = VARIANT_CONFIG[type] ? type : 'info';
  return showVariantToast(normalizedType, message, { ...options, id: toastId });
};

/**
 * Cierra un toast específico
 */
export const dismissToast = (toastId) => {
  toast.dismiss(toastId);
};

/**
 * Cierra todos los toasts
 */
export const dismissAllToasts = () => {
  toast.dismiss();
};

/**
 * Toast personalizado con promesa
 * Muestra loading, y luego success o error según el resultado
 */
export const toastPromise = (promise, messages = {}) => {
  const id = showLoadingToast(messages.loading || 'Cargando...');
  return Promise.resolve(promise)
    .then((result) => {
      const successMsg =
        typeof messages.success === 'function'
          ? messages.success(result)
          : messages.success || '¡Éxito!';
      updateToast(id, successMsg, 'success');
      return result;
    })
    .catch((err) => {
      const errorMsg =
        typeof messages.error === 'function'
          ? messages.error(err)
          : messages.error || 'Ocurrió un error';
      updateToast(id, errorMsg, 'error');
      throw err;
    });
};

export const notify = {
  success: showSuccessToast,
  error: showErrorToast,
  loading: showLoadingToast,
  info: showInfoToast,
  warning: showWarningToast,
  update: updateToast,
  dismiss: dismissToast,
  dismissAll: dismissAllToasts,
  promise: toastPromise,
};

export default notify;
