import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Toaster } from 'react-hot-toast';
import {
  AlertTriangle,
  Info,
  HelpCircle,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { subscribeDialogs, resolveActiveDialog } from '@/utils/dialogs';

const VARIANT_STYLES = {
  info: {
    Icon: Info,
    iconWrap: 'bg-[#1c4040]/10 text-[#1c4040]',
    confirmBtn:
      'bg-[#1c4040] text-white hover:bg-[#163333] focus:ring-[#1c4040]/40',
    role: 'dialog',
  },
  default: {
    Icon: HelpCircle,
    iconWrap: 'bg-[#1c4040]/10 text-[#1c4040]',
    confirmBtn:
      'bg-[#1c4040] text-[#c2ef03] hover:bg-[#163333] focus:ring-[#1c4040]/40',
    role: 'dialog',
  },
  warning: {
    Icon: AlertTriangle,
    iconWrap: 'bg-amber-100 text-amber-700',
    confirmBtn:
      'bg-amber-600 text-white hover:bg-amber-700 focus:ring-amber-500/40',
    role: 'alertdialog',
  },
  destructive: {
    Icon: Trash2,
    iconWrap: 'bg-red-100 text-red-600',
    confirmBtn: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500/40',
    role: 'alertdialog',
  },
};

function GlobalDialogHost() {
  const [dialog, setDialog] = useState(null);
  const [loading, setLoading] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [inputError, setInputError] = useState('');
  const previousFocusRef = useRef(null);
  const previousOverflowRef = useRef(null);
  const modalRef = useRef(null);
  const cancelBtnRef = useRef(null);
  const confirmBtnRef = useRef(null);
  const inputRef = useRef(null);
  const submittingRef = useRef(false);
  const activeDialogIdRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribeDialogs((active) => {
      activeDialogIdRef.current = active ? active.id : null;
      setDialog((prev) => {
        if (active && !prev) {
          previousFocusRef.current =
            typeof document !== 'undefined' ? document.activeElement : null;
        }
        return active;
      });
      setLoading(false);
      setInputError('');
      setInputValue(active?.type === 'input' ? active.defaultValue || '' : '');
      submittingRef.current = false;
    });

    return () => {
      mountedRef.current = false;
      activeDialogIdRef.current = null;
      if (previousOverflowRef.current !== null && typeof document !== 'undefined') {
        document.body.style.overflow = previousOverflowRef.current;
        previousOverflowRef.current = null;
      }
      unsubscribe();
    };
  }, []);

  // Bloqueo de scroll, foco inicial seguro y restauración de foco al vaciar la cola
  useEffect(() => {
    if (!dialog) {
      if (previousOverflowRef.current !== null) {
        document.body.style.overflow = previousOverflowRef.current;
        previousOverflowRef.current = null;
      }
      const prevEl = previousFocusRef.current;
      previousFocusRef.current = null;
      if (
        prevEl &&
        typeof prevEl.focus === 'function' &&
        (typeof document === 'undefined' || document.contains(prevEl))
      ) {
        try {
          prevEl.focus();
        } catch {
          // Ignorar si el elemento ya no puede recibir foco
        }
      }
      return;
    }

    if (previousOverflowRef.current === null) {
      previousOverflowRef.current = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }

    const focusTimer = window.setTimeout(() => {
      if (!mountedRef.current || activeDialogIdRef.current !== dialog.id) return;
      if (dialog.type === 'input' && inputRef.current) {
        inputRef.current.focus();
      } else if (
        (dialog.variant === 'destructive' || dialog.variant === 'warning') &&
        cancelBtnRef.current
      ) {
        cancelBtnRef.current.focus();
      } else if (confirmBtnRef.current) {
        confirmBtnRef.current.focus();
      }
    }, 10);

    return () => {
      window.clearTimeout(focusTimer);
    };
  }, [dialog]);

  const handleCancel = useCallback(() => {
    if (!dialog || loading || submittingRef.current) return;
    if (activeDialogIdRef.current !== dialog.id) return;
    submittingRef.current = true;
    resolveActiveDialog(dialog.id, dialog.type === 'input' ? null : false);
  }, [dialog, loading]);

  const handleConfirm = useCallback(async () => {
    if (!dialog || loading || submittingRef.current) return;
    const currentId = dialog.id;
    if (activeDialogIdRef.current !== currentId) return;

    if (dialog.type === 'input') {
      const raw = inputValue;
      const trimmed = raw.trim();

      if (dialog.required && trimmed.length === 0) {
        setInputError('Este campo es obligatorio.');
        inputRef.current?.focus();
        return;
      }
      if (dialog.minLength > 0 && trimmed.length > 0 && trimmed.length < dialog.minLength) {
        setInputError(`Debe tener al menos ${dialog.minLength} caracteres.`);
        inputRef.current?.focus();
        return;
      }
      if (dialog.required && dialog.minLength > 0 && trimmed.length < dialog.minLength) {
        setInputError(`Debe tener al menos ${dialog.minLength} caracteres.`);
        inputRef.current?.focus();
        return;
      }
      if (typeof dialog.validate === 'function') {
        const validationResult = dialog.validate(raw);
        if (typeof validationResult === 'string' && validationResult) {
          setInputError(validationResult);
          inputRef.current?.focus();
          return;
        }
        if (validationResult === false) {
          setInputError('Valor inválido.');
          inputRef.current?.focus();
          return;
        }
      }

      submittingRef.current = true;
      resolveActiveDialog(currentId, raw);
      return;
    }

    submittingRef.current = true;

    if (typeof dialog.onConfirm === 'function') {
      setLoading(true);
      setInputError('');
      try {
        await dialog.onConfirm();
        if (!mountedRef.current || activeDialogIdRef.current !== currentId) return;
        resolveActiveDialog(currentId, true);
      } catch (err) {
        if (!mountedRef.current || activeDialogIdRef.current !== currentId) return;
        setLoading(false);
        submittingRef.current = false;
        setInputError(err?.message || 'Ocurrió un error al procesar la acción.');
      }
      return;
    }

    resolveActiveDialog(currentId, true);
  }, [dialog, loading, inputValue]);

  // Escape y focus trap con Tab
  useEffect(() => {
    if (!dialog) return;

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
        return;
      }

      if (e.key === 'Tab' && modalRef.current) {
        const focusable = modalRef.current.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const activeEl = document.activeElement;

        if (!modalRef.current.contains(activeEl)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }

        if (e.shiftKey && activeEl === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && activeEl === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [dialog, handleCancel]);

  if (!dialog) return null;

  const variant = VARIANT_STYLES[dialog.variant] || VARIANT_STYLES.default;
  const Icon = variant.Icon;
  const titleId = `eliseos-dialog-title-${dialog.id}`;
  const descId = `eliseos-dialog-desc-${dialog.id}`;
  const inputId = `eliseos-dialog-input-${dialog.id}`;
  const inputFeedbackId = `eliseos-dialog-feedback-${dialog.id}`;

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center p-4"
      role="presentation"
    >
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={handleCancel}
        className="fixed inset-0 bg-slate-950/50 backdrop-blur-[2px] transition-opacity"
      />

      {/* Modal */}
      <div
        ref={modalRef}
        role={variant.role}
        aria-modal="true"
        aria-busy={loading ? 'true' : undefined}
        aria-labelledby={titleId}
        aria-describedby={dialog.description ? descId : undefined}
        className="relative z-10 max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-950/20"
      >
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${variant.iconWrap}`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
            </div>

            <div className="min-w-0 flex-1 pr-6">
              <h3
                id={titleId}
                className="text-base font-bold leading-snug text-slate-900 sm:text-lg"
              >
                {dialog.title}
              </h3>
              {dialog.description && (
                <p
                  id={descId}
                  className="mt-1.5 text-sm leading-relaxed text-slate-600 whitespace-pre-line break-words"
                >
                  {dialog.description}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={handleCancel}
              disabled={loading}
              aria-label="Cerrar diálogo"
              className="absolute right-3.5 top-3.5 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {dialog.type === 'input' && (
            <div className="mt-4">
              {dialog.label && (
                <label
                  htmlFor={inputId}
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600"
                >
                  {dialog.label}
                  {dialog.required && (
                    <span className="ml-1 text-red-500">*</span>
                  )}
                </label>
              )}
              {dialog.multiline ? (
                <textarea
                  ref={inputRef}
                  id={inputId}
                  value={inputValue}
                  onChange={(e) => {
                    setInputValue(e.target.value);
                    if (inputError) setInputError('');
                  }}
                  placeholder={dialog.placeholder}
                  maxLength={dialog.maxLength}
                  rows={3}
                  disabled={loading}
                  aria-invalid={inputError ? 'true' : undefined}
                  aria-describedby={
                    inputError || dialog.minLength > 0 ? inputFeedbackId : undefined
                  }
                  className={`w-full rounded-xl border px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-colors placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                    inputError
                      ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                      : 'border-slate-300 focus:border-[#1c4040] focus:ring-[#1c4040]/20'
                  }`}
                />
              ) : (
                <input
                  ref={inputRef}
                  id={inputId}
                  type="text"
                  value={inputValue}
                  onChange={(e) => {
                    setInputValue(e.target.value);
                    if (inputError) setInputError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConfirm();
                    }
                  }}
                  placeholder={dialog.placeholder}
                  maxLength={dialog.maxLength}
                  disabled={loading}
                  aria-invalid={inputError ? 'true' : undefined}
                  aria-describedby={
                    inputError || dialog.minLength > 0 ? inputFeedbackId : undefined
                  }
                  className={`w-full rounded-xl border px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-colors placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                    inputError
                      ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                      : 'border-slate-300 focus:border-[#1c4040] focus:ring-[#1c4040]/20'
                  }`}
                />
              )}
              <div className="mt-1.5 flex items-center justify-between gap-2">
                {inputError ? (
                  <p
                    id={inputFeedbackId}
                    className="text-xs font-medium text-red-600"
                    role="alert"
                  >
                    {inputError}
                  </p>
                ) : (
                  <span id={inputFeedbackId} className="text-xs text-slate-400">
                    {dialog.minLength > 0
                      ? `Mínimo ${dialog.minLength} caracteres`
                      : ''}
                  </span>
                )}
                {dialog.maxLength > 0 && (
                  <span className="text-xs text-slate-400 tabular-nums">
                    {inputValue.length}/{dialog.maxLength}
                  </span>
                )}
              </div>
            </div>
          )}

          {dialog.type === 'confirm' && inputError && (
            <p
              className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
              role="alert"
            >
              {inputError}
            </p>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 bg-slate-50/80 px-5 py-3.5 sm:flex-row sm:justify-end sm:gap-2.5 sm:px-6">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={handleCancel}
            disabled={loading}
            className="inline-flex w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:py-2"
          >
            {dialog.cancelText}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={handleConfirm}
            disabled={loading}
            className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto sm:py-2 ${variant.confirmBtn}`}
          >
            {loading && (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            <span>{loading ? 'Procesando...' : dialog.confirmText}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function GlobalFeedbackProvider() {
  return (
    <>
      <Toaster
        position="top-right"
        reverseOrder={false}
        gutter={10}
        containerStyle={{ zIndex: 9999 }}
      />
      <GlobalDialogHost />
    </>
  );
}
