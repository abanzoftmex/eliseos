/**
 * Cola global FIFO de diálogos de confirmación y entrada de texto para Elíseos.
 * Sustituye window.confirm() y window.prompt() sin dependencias externas.
 */

let nextId = 1;
let queue = [];
const listeners = new Set();
let orphanCleanupScheduled = false;

function getCancelValue(entry) {
  return entry?.type === 'input' ? null : false;
}

function cleanupEntryAbort(entry) {
  if (entry?.signal && entry?.onAbort) {
    try {
      entry.signal.removeEventListener('abort', entry.onAbort);
    } catch {
      // Ignorar errores de limpieza en AbortSignal
    }
  }
}

function safeResolve(entry, value) {
  cleanupEntryAbort(entry);
  try {
    entry.resolve(value);
  } catch {
    // Evitar que un error en el consumidor afecte la cola
  }
}

function emit() {
  const active = queue.length > 0 ? queue[0] : null;
  // Iterar sobre copia para tolerar desuscripciones durante la notificación
  Array.from(listeners).forEach((listener) => {
    try {
      listener(active);
    } catch {
      // No romper la notificación de otros suscriptores
    }
  });
}

function scheduleOrphanCleanup() {
  if (orphanCleanupScheduled) return;
  orphanCleanupScheduled = true;

  const run = () => {
    orphanCleanupScheduled = false;
    if (listeners.size === 0 && queue.length > 0) {
      cancelAllDialogs();
    }
  };

  // Deferir un tick para tolerar remount sincrónico de React StrictMode
  if (typeof setTimeout === 'function') {
    setTimeout(run, 0);
  } else {
    Promise.resolve().then(run);
  }
}

export function getActiveDialog() {
  return queue.length > 0 ? queue[0] : null;
}

export function getDialogQueueLength() {
  return queue.length;
}

export function subscribeDialogs(listener) {
  listeners.add(listener);
  try {
    listener(getActiveDialog());
  } catch {
    // No romper la suscripción si el listener falla inicialmente
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && queue.length > 0) {
      scheduleOrphanCleanup();
    }
  };
}

/**
 * Cancela un diálogo específico (activo o en espera) y resuelve su Promise de forma segura.
 */
export function cancelDialogById(id) {
  const idx = queue.findIndex((item) => item.id === id);
  if (idx === -1) return false;
  const [removed] = queue.splice(idx, 1);
  queue = [...queue];
  emit();
  safeResolve(removed, getCancelValue(removed));
  return true;
}

/**
 * Cancela todos los diálogos pendientes en orden FIFO para evitar Promises colgadas.
 */
export function cancelAllDialogs() {
  if (queue.length === 0) return;
  const pending = queue;
  queue = [];
  emit();
  pending.forEach((entry) => {
    safeResolve(entry, getCancelValue(entry));
  });
}

function enqueue(entry) {
  // En SSR sin suscriptores activos, no dejar Promises pendientes en memoria
  if (typeof window === 'undefined' && listeners.size === 0) {
    return Promise.resolve(getCancelValue(entry));
  }

  // Si ya llega abortado, resolver inmediatamente sin encolar
  if (entry.signal?.aborted) {
    return Promise.resolve(getCancelValue(entry));
  }

  return new Promise((resolve) => {
    const id = nextId++;
    const item = { ...entry, id, resolve };

    if (entry.signal && typeof entry.signal.addEventListener === 'function') {
      const onAbort = () => {
        cancelDialogById(id);
      };
      item.onAbort = onAbort;
      entry.signal.addEventListener('abort', onAbort, { once: true });
    }

    queue = [...queue, item];
    emit();

    // Si no hay ningún host montado tras encolar, evitar bloqueo indefinido
    if (listeners.size === 0) {
      scheduleOrphanCleanup();
    }
  });
}

export function resolveActiveDialog(id, value) {
  if (queue.length === 0 || queue[0].id !== id) return false;
  const [current, ...rest] = queue;
  queue = rest;
  emit();
  safeResolve(current, value);
  return true;
}

/**
 * Abre un diálogo de confirmación accesible.
 * @returns {Promise<boolean>} true si el usuario confirmó, false si canceló.
 */
export function confirmDialog({
  title = 'Confirmar acción',
  description = '',
  confirmText = 'Confirmar',
  cancelText = 'Cancelar',
  variant = 'default', // 'info' | 'default' | 'warning' | 'destructive'
  onConfirm = null,
  signal = null,
} = {}) {
  return enqueue({
    type: 'confirm',
    title,
    description,
    confirmText,
    cancelText,
    variant,
    onConfirm,
    signal,
  });
}

/**
 * Abre un diálogo de entrada de texto accesible.
 * @returns {Promise<string|null>} texto ingresado o null si se canceló.
 */
export function inputDialog({
  title = 'Ingresa la información solicitada',
  description = '',
  label = '',
  placeholder = '',
  defaultValue = '',
  required = false,
  minLength = 0,
  maxLength = 500,
  multiline = false,
  confirmText = 'Confirmar',
  cancelText = 'Cancelar',
  variant = 'default', // 'info' | 'default' | 'warning' | 'destructive'
  validate = null,
  signal = null,
} = {}) {
  return enqueue({
    type: 'input',
    title,
    description,
    label,
    placeholder,
    defaultValue,
    required,
    minLength,
    maxLength,
    multiline,
    confirmText,
    cancelText,
    variant,
    validate,
    signal,
  });
}

const dialogs = {
  confirm: confirmDialog,
  input: inputDialog,
  cancelAll: cancelAllDialogs,
};

export default dialogs;
