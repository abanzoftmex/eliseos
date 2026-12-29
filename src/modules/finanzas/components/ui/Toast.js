import { notify } from '@/utils/toast';

/**
 * Adaptador de compatibilidad del módulo de Finanzas.
 * Delega todas las notificaciones al sistema global unificado de Elíseos.
 */

const unifiedToastApi = {
  toasts: [],
  addToast: (message, type = 'info', duration) => {
    const opts = typeof duration === 'number' && duration > 0 ? { duration } : {};
    if (type === 'error') return notify.error(message, opts);
    if (type === 'success') return notify.success(message, opts);
    if (type === 'warning') return notify.warning(message, opts);
    return notify.info(message, opts);
  },
  removeToast: (id) => notify.dismiss(id),
  success: (message, duration) =>
    notify.success(message, typeof duration === 'number' && duration > 0 ? { duration } : {}),
  error: (message, duration) =>
    notify.error(message, typeof duration === 'number' && duration > 0 ? { duration } : {}),
  warning: (message, duration) =>
    notify.warning(message, typeof duration === 'number' && duration > 0 ? { duration } : {}),
  info: (message, duration) =>
    notify.info(message, typeof duration === 'number' && duration > 0 ? { duration } : {}),
};

export const useToast = () => unifiedToastApi;

export const ToastProvider = ({ children }) => children;

export default function Toast() {
  return null;
}
