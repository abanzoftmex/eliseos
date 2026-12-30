'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faKey,
  faShieldAlt,
  faPowerOff,
  faCheckCircle,
  faTimesCircle,
  faExclamationTriangle,
  faSignOutAlt,
} from '@fortawesome/free-solid-svg-icons';
import useAuthStore from '../../store/authStore';
import PasswordInputField from '../auth/PasswordInputField';
import { validateCustomPassword } from '../../../lib/permissions/passwordValidation';
import { showSuccessToast, showErrorToast } from '../../utils/toast';
import { confirmDialog } from '../../utils/dialogs';

function formatDateTime(iso) {
  if (!iso) return 'Sin registro';
  try {
    return new Date(iso).toLocaleString('es-MX', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return 'Sin registro';
  }
}

export default function MemberPortalAccessCard({ clienteId, onStatusChanged }) {
  const { isMaster, hasAccess } = useAuthStore();
  const canManageAccess = isMaster || hasAccess('clientes.access.manage');

  const [accessInfo, setAccessInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);

  // Modal de configurar / restablecer contraseña
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwErrors, setPwErrors] = useState({});

  const loadAccessInfo = useCallback(async () => {
    if (!clienteId) return;
    try {
      setLoading(true);
      const res = await fetch(`/api/clientes/${clienteId}/acceso`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setAccessInfo(json.data);
      }
    } catch (_) {
      // Silencioso; se mostrará estado no disponible
    } finally {
      setLoading(false);
    }
  }, [clienteId]);

  useEffect(() => {
    loadAccessInfo();
  }, [loadAccessInfo]);

  const handleSavePassword = async (e) => {
    e.preventDefault();
    const check = validateCustomPassword(password, confirmPassword, accessInfo?.email || '');
    if (!check.valid) {
      const nextErrs = {};
      if (!check.requirements.matchesConfirm && confirmPassword.length > 0) {
        nextErrs.confirm = 'La confirmación de contraseña no coincide.';
      }
      const firstErr = check.errors.find((m) => !m.includes('confirmación'));
      if (firstErr) nextErrs.password = firstErr;
      if (!nextErrs.password && !nextErrs.confirm) nextErrs.password = check.errors[0];
      setPwErrors(nextErrs);
      showErrorToast(check.errors[0]);
      return;
    }

    try {
      setBusyAction(true);
      setPwErrors({});
      const res = await fetch(`/api/clientes/${clienteId}/acceso`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_password',
          password,
          confirmPassword,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo actualizar la contraseña.');
      }

      setPassword('');
      setConfirmPassword('');
      setShowPasswordModal(false);
      showSuccessToast(json.message || 'Contraseña configurada exitosamente.');
      await loadAccessInfo();
      onStatusChanged?.();
    } catch (err) {
      showErrorToast(err.message);
    } finally {
      setBusyAction(false);
    }
  };

  const handleAction = async (action, dialogConfig = null) => {
    if (dialogConfig) {
      const confirmed = await confirmDialog(dialogConfig);
      if (!confirmed) return;
    }
    try {
      setBusyAction(true);
      const res = await fetch(`/api/clientes/${clienteId}/acceso`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo completar la acción.');
      }
      showSuccessToast(json.message || 'Acción completada.');
      await loadAccessInfo();
      onStatusChanged?.();
    } catch (err) {
      showErrorToast(err.message);
    } finally {
      setBusyAction(false);
    }
  };

  const statusMeta =
    accessInfo?.accessStatus === 'enabled'
      ? {
          label: 'Acceso habilitado',
          badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          icon: faCheckCircle,
        }
      : accessInfo?.accessStatus === 'disabled'
      ? {
          label: 'Acceso deshabilitado',
          badge: 'bg-red-50 text-red-700 border-red-200',
          icon: faTimesCircle,
        }
      : {
          label: 'Sin credenciales',
          badge: 'bg-amber-50 text-amber-800 border-amber-200',
          icon: faExclamationTriangle,
        };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
            <FontAwesomeIcon icon={faShieldAlt} className="w-4 h-4 text-[#1c4040]" />
            Acceso al portal
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Credenciales independientes del portal de miembros (sin privilegios internos).
          </p>
        </div>

        {!loading && accessInfo && (
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border self-start sm:self-auto ${statusMeta.badge}`}
          >
            <FontAwesomeIcon icon={statusMeta.icon} className="w-3.5 h-3.5" />
            {statusMeta.label}
          </span>
        )}
      </div>

      {loading ? (
        <p className="text-xs text-gray-400">Consultando estado de acceso en el servidor...</p>
      ) : !accessInfo ? (
        <p className="text-xs text-gray-500">No se pudo consultar el estado de acceso al portal.</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
              <p className="text-gray-400 font-semibold uppercase text-[10px]">Correo de acceso</p>
              <p className="font-semibold text-gray-800 mt-0.5 truncate">
                {accessInfo.email || 'Sin correo configurado'}
              </p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
              <p className="text-gray-400 font-semibold uppercase text-[10px]">Creación de credenciales</p>
              <p className="font-semibold text-gray-800 mt-0.5">
                {formatDateTime(accessInfo.createdAt)}
              </p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
              <p className="text-gray-400 font-semibold uppercase text-[10px]">Último cambio de contraseña</p>
              <p className="font-semibold text-gray-800 mt-0.5">
                {formatDateTime(accessInfo.passwordUpdatedAt)}
              </p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
              <p className="text-gray-400 font-semibold uppercase text-[10px]">Último acceso / Sesiones</p>
              <p className="font-semibold text-gray-800 mt-0.5">
                {formatDateTime(accessInfo.lastLoginAt)} ({accessInfo.activeSessionsCount || 0} activa
                {accessInfo.activeSessionsCount === 1 ? '' : 's'})
              </p>
            </div>
          </div>

          {canManageAccess && (
            <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                disabled={busyAction || !accessInfo.email}
                onClick={() => {
                  setPassword('');
                  setConfirmPassword('');
                  setPwErrors({});
                  setShowPasswordModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1c4040] hover:bg-[#143030] text-white text-xs font-semibold disabled:opacity-50"
              >
                <FontAwesomeIcon icon={faKey} className="w-3.5 h-3.5 text-[#c2ef03]" />
                {accessInfo.hasCredentials ? 'Restablecer contraseña' : 'Configurar contraseña'}
              </button>

              {accessInfo.accessStatus === 'enabled' && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() =>
                    handleAction('suspend', {
                      title: '¿Suspender acceso al portal?',
                      description:
                        '¿Suspender el acceso al portal de este miembro? Se cerrarán sus sesiones activas inmediatamente.',
                      confirmText: 'Suspender acceso',
                      variant: 'warning',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold disabled:opacity-50"
                >
                  <FontAwesomeIcon icon={faPowerOff} className="w-3.5 h-3.5" />
                  Suspender acceso
                </button>
              )}

              {accessInfo.accessStatus === 'disabled' && accessInfo.hasCredentials && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() =>
                    handleAction('enable', {
                      title: '¿Habilitar acceso al portal?',
                      description:
                        '¿Habilitar nuevamente el acceso al portal para este miembro?',
                      confirmText: 'Habilitar acceso',
                      variant: 'default',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold disabled:opacity-50"
                >
                  <FontAwesomeIcon icon={faPowerOff} className="w-3.5 h-3.5" />
                  Habilitar acceso
                </button>
              )}

              {(accessInfo.activeSessionsCount || 0) > 0 && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() =>
                    handleAction('revoke_sessions', {
                      title: '¿Cerrar sesiones activas?',
                      description:
                        '¿Revocar todas las sesiones activas de este miembro en el portal?',
                      confirmText: 'Cerrar sesiones',
                      variant: 'warning',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold disabled:opacity-50"
                >
                  <FontAwesomeIcon icon={faSignOutAlt} className="w-3.5 h-3.5" />
                  Cerrar sesiones ({accessInfo.activeSessionsCount})
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Modal para configurar / restablecer contraseña */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 bg-[#f4f8f8] border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#1c4040]">
                  {accessInfo?.hasCredentials
                    ? 'Restablecer contraseña del portal'
                    : 'Configurar contraseña del portal'}
                </h3>
                <p className="text-xs text-gray-500">
                  Se generará un nuevo hash seguro y se revocarán las sesiones activas previas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPassword('');
                  setConfirmPassword('');
                  setShowPasswordModal(false);
                }}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200"
              >
                <FontAwesomeIcon icon={faTimesCircle} className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePassword} className="p-6 space-y-5">
              <PasswordInputField
                password={password}
                confirmPassword={confirmPassword}
                onPasswordChange={(val) => {
                  setPassword(val);
                  if (pwErrors.password) setPwErrors((p) => ({ ...p, password: '' }));
                }}
                onConfirmPasswordChange={(val) => {
                  setConfirmPassword(val);
                  if (pwErrors.confirm) setPwErrors((p) => ({ ...p, confirm: '' }));
                }}
                email={accessInfo?.email || ''}
                disabled={busyAction}
                passwordError={pwErrors.password}
                confirmError={pwErrors.confirm}
              />

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    setPassword('');
                    setConfirmPassword('');
                    setShowPasswordModal(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-5 py-2 rounded-xl bg-[#1c4040] hover:bg-[#143030] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busyAction ? 'Guardando...' : 'Guardar contraseña'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
