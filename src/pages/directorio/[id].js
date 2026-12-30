import React, { useState } from 'react';
import { useRouter } from 'next/router';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../../../lib/firebase';
import useAuthStore from '../../store/authStore';
import PermissionsBuilder from '../../components/permissions/PermissionsBuilder';
import CoachScheduleSummary from '../../components/directorio/CoachScheduleSummary';
import CoachScheduleEditor from '../../components/directorio/CoachScheduleEditor';
import { getTemplateById, diffPermissionsFromTemplate } from '../../../lib/permissions/templates';
import { ALL_PERMISSION_IDS } from '../../../lib/permissions/catalog';
import {
  isCoachEmployee,
  normalizeCoachSchedule,
  validateCoachSchedule,
  hasScheduleChanged,
} from '../../../lib/schedules/coachSchedule';
import { showSuccessToast, showErrorToast } from '../../utils/toast';
import { confirmDialog } from '../../utils/dialogs';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowLeft,
  faEnvelope,
  faPhone,
  faBuilding,
  faFileText,
  faEdit,
  faCheckCircle,
  faTimesCircle,
  faTag,
  faComments,
  faUser,
  faShieldAlt,
  faKey,
  faPowerOff,
  faLock,
  faClock,
  faHistory,
} from '@fortawesome/free-solid-svg-icons';

export default function DirectorioProfesionalDetail({
  profesional,
  initialAccountSummary = null,
  initialScheduleHistory = [],
}) {
  const router = useRouter();
  const currentProfesional = profesional;
  const { isMaster: actorIsMaster, hasAccess, currentUser } = useAuthStore();
  const [accountSummary, setAccountSummary] = useState(initialAccountSummary);
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [editTemplate, setEditTemplate] = useState(initialAccountSummary?.permissionTemplate || 'personalizado');
  const [editPermissions, setEditPermissions] = useState(initialAccountSummary?.permissions || {});
  const [savingPerms, setSavingPerms] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [localStatus, setLocalStatus] = useState(profesional?.status || 'active');

  // Estado local del horario laboral habitual (solo Coach)
  const [localSchedule, setLocalSchedule] = useState(profesional?.horarioLaboral || null);
  const [localHorarioMeta, setLocalHorarioMeta] = useState(profesional?.horarioMeta || null);
  const [scheduleHistory, setScheduleHistory] = useState(initialScheduleHistory || []);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [draftSchedule, setDraftSchedule] = useState(() =>
    normalizeCoachSchedule(profesional?.horarioLaboral)
  );
  const [showDraftErrors, setShowDraftErrors] = useState(false);
  const [draftDayErrors, setDraftDayErrors] = useState({});
  const [savingSchedule, setSavingSchedule] = useState(false);

  const canEditStaff = actorIsMaster || hasAccess('directorio.edit');
  const canManagePerms = actorIsMaster || hasAccess('directorio.managePermissions');
  const canDeactivate = actorIsMaster || hasAccess('directorio.deactivate');
  const canManageAccess = actorIsMaster || hasAccess('directorio.manageAccess');
  const canViewSchedule = actorIsMaster || hasAccess('directorio.schedules.view');
  const canEditSchedule = actorIsMaster || hasAccess('directorio.schedules.edit');
  const isCoach = isCoachEmployee(currentProfesional);

  if (router.isFallback) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Cargando información...</p>
        </div>
      </div>
    );
  }

  if (!currentProfesional) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <FontAwesomeIcon icon={faTimesCircle} className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-gray-800 mb-2">Profesional no encontrado</h2>
          <p className="text-gray-600 mb-4">El profesional que buscas no existe o fue eliminado.</p>
          <button
            onClick={() => router.push('/directorio')}
            className="px-6 py-2 bg-cyan-600 text-white rounded-lg hover:bg-cyan-700 transition-colors"
          >
            Volver al Directorio
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Header */}
      <header className="bg-white/80 backdrop-blur-sm shadow-lg border-b border-gray-200">
        <div className="px-6 py-5">
          <button
            onClick={() => router.push('/directorio')}
            className="flex items-center gap-2 text-cyan-600 hover:text-cyan-700 font-semibold mb-4 transition-colors"
          >
            <FontAwesomeIcon icon={faArrowLeft} className="w-5 h-5" />
            Volver al Directorio
          </button>
          
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              {currentProfesional.foto ? (
                <img 
                  src={currentProfesional.foto} 
                  alt={`${currentProfesional.nombre} ${currentProfesional.apellidoPaterno}`}
                  className="w-20 h-20 rounded-xl object-cover shadow-lg border-2 border-cyan-300"
                />
              ) : (
                <div className="w-20 h-20 bg-gradient-to-r from-cyan-500 to-cyan-600 rounded-xl flex items-center justify-center shadow-lg">
                  <FontAwesomeIcon icon={faUser} className="w-8 h-8 text-white" />
                </div>
              )}
              
              <div>
                <h1 className="text-3xl font-bold text-gray-800">
                  {currentProfesional.nombre} {currentProfesional.apellidoPaterno} {currentProfesional.apellidoMaterno}
                </h1>
                <p className="text-lg text-gray-600 mt-1">
                  {currentProfesional.puesto || currentProfesional.ocupacion || 'Profesional'}
                </p>
              </div>
            </div>

            {canEditStaff && (
              <button
                onClick={() => router.push(`/directorio/editar/${currentProfesional.id}`)}
                className="flex items-center gap-2 px-6 py-3 bg-[#1c4040] hover:bg-[#143030] text-white font-semibold rounded-lg transition-all duration-200 shadow-lg"
              >
                <FontAwesomeIcon icon={faEdit} className="w-4 h-4 text-[#c2ef03]" />
                Editar
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto py-8 px-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Columna Principal - Información de Contacto */}
          <div className="lg:col-span-2 space-y-6">
            {/* Card de Información de Contacto */}
            <div className="bg-white rounded-2xl shadow-xl border border-gray-100 p-6">
              <h2 className="text-2xl font-bold text-gray-800 mb-6 flex items-center gap-2">
                <FontAwesomeIcon icon={faEnvelope} className="w-6 h-6 text-cyan-600" />
                Información de Contacto
              </h2>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Email */}
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-cyan-50 rounded-lg">
                    <FontAwesomeIcon icon={faEnvelope} className="w-5 h-5 text-cyan-600" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm text-gray-500 font-semibold">Correo Electrónico</p>
                    <p className="text-gray-800 mt-1">
                      {currentProfesional.email || 'No especificado'}
                    </p>
                  </div>
                </div>

                {/* Teléfono */}
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-cyan-50 rounded-lg">
                    <FontAwesomeIcon icon={faPhone} className="w-5 h-5 text-cyan-600" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm text-gray-500 font-semibold">Teléfono</p>
                    <p className="text-gray-800 mt-1">
                      {currentProfesional.telefono || 'No especificado'}
                    </p>
                  </div>
                </div>

                {/* Teléfono de Contacto */}
                {currentProfesional.telefonoContacto && currentProfesional.telefonoContacto !== currentProfesional.telefono && (
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-cyan-50 rounded-lg">
                      <FontAwesomeIcon icon={faPhone} className="w-5 h-5 text-cyan-600" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm text-gray-500 font-semibold">Teléfono de Contacto Alternativo</p>
                      <p className="text-gray-800 mt-1">
                        {currentProfesional.telefonoContacto}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Card de Información Profesional */}
            <div className="bg-white rounded-2xl shadow-xl border border-gray-100 p-6">
              <h2 className="text-2xl font-bold text-gray-800 mb-6 flex items-center gap-2">
                <FontAwesomeIcon icon={faBuilding} className="w-6 h-6 text-cyan-600" />
                Información Profesional
              </h2>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Especialidad */}
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-cyan-50 rounded-lg">
                    <FontAwesomeIcon icon={faFileText} className="w-5 h-5 text-cyan-600" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm text-gray-500 font-semibold">Especialidad</p>
                    <p className="text-gray-800 mt-1">
                      {currentProfesional.especialidad || 'No especificada'}
                    </p>
                  </div>
                </div>

                {/* Puesto */}
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-cyan-50 rounded-lg">
                    <FontAwesomeIcon icon={faBuilding} className="w-5 h-5 text-cyan-600" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm text-gray-500 font-semibold">Puesto</p>
                    <p className="text-gray-800 mt-1">
                      {currentProfesional.puesto || currentProfesional.ocupacion || 'No especificado'}
                    </p>
                  </div>
                </div>

                {/* Área */}
                {currentProfesional.area && (
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-cyan-50 rounded-lg">
                      <FontAwesomeIcon icon={faTag} className="w-5 h-5 text-cyan-600" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm text-gray-500 font-semibold">Área</p>
                      <p className="text-gray-800 mt-1">
                        {currentProfesional.area}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Horario laboral habitual (solo Coach) */}
            {isCoach && canViewSchedule && (
              <div className="bg-white rounded-2xl shadow-xl border border-gray-100 p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                      <FontAwesomeIcon icon={faClock} className="w-6 h-6 text-[#1c4040]" />
                      Horario laboral habitual
                    </h2>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Días y horarios regulares de disponibilidad del coach.
                    </p>
                  </div>
                  {canEditSchedule && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftSchedule(normalizeCoachSchedule(localSchedule));
                        setShowDraftErrors(false);
                        setDraftDayErrors({});
                        setShowScheduleModal(true);
                      }}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#1c4040] hover:bg-[#143030] text-white text-sm font-semibold rounded-xl transition-colors"
                    >
                      <FontAwesomeIcon icon={faEdit} className="w-3.5 h-3.5 text-[#c2ef03]" />
                      {localSchedule ? 'Editar horario' : 'Configurar horario'}
                    </button>
                  )}
                </div>

                <CoachScheduleSummary schedule={localSchedule} />

                {localHorarioMeta?.updatedAt && (
                  <p className="text-xs text-gray-400 pt-2 border-t border-gray-100">
                    Última actualización:{' '}
                    <span className="font-medium text-gray-600">
                      {new Date(localHorarioMeta.updatedAt).toLocaleString('es-MX', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </span>
                    {localHorarioMeta.updatedByName || localHorarioMeta.updatedByEmail
                      ? ` por ${localHorarioMeta.updatedByName || localHorarioMeta.updatedByEmail}`
                      : ''}
                  </p>
                )}

                {scheduleHistory.length > 0 && (
                  <details className="pt-2 border-t border-gray-100">
                    <summary className="cursor-pointer text-xs font-semibold text-[#1c4040] flex items-center gap-1.5 select-none">
                      <FontAwesomeIcon icon={faHistory} className="w-3.5 h-3.5" />
                      Historial de cambios ({scheduleHistory.length})
                    </summary>
                    <ul className="mt-2.5 space-y-2">
                      {scheduleHistory.slice(0, 5).map((entry) => (
                        <li
                          key={entry.id}
                          className="text-xs bg-gray-50 border border-gray-200/80 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                        >
                          <span className="text-gray-700 font-medium">
                            {entry.action === 'schedule_created'
                              ? 'Horario inicial configurado'
                              : 'Horario laboral actualizado'}{' '}
                            por{' '}
                            <span className="font-semibold text-gray-900">
                              {entry.updatedByName || entry.updatedByEmail || entry.updatedBy}
                            </span>
                          </span>
                          <span className="text-gray-400 shrink-0">
                            {entry.timestamp
                              ? new Date(entry.timestamp).toLocaleString('es-MX', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })
                              : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}

            {/* Observaciones */}
            {currentProfesional.observaciones && (
              <div className="bg-white rounded-2xl shadow-xl border border-gray-100 p-6">
                <h2 className="text-2xl font-bold text-gray-800 mb-4 flex items-center gap-2">
                  <FontAwesomeIcon icon={faComments} className="w-6 h-6 text-cyan-600" />
                  Observaciones
                </h2>
                <p className="text-gray-700 leading-relaxed whitespace-pre-wrap">
                  {currentProfesional.observaciones}
                </p>
              </div>
            )}
          </div>

          {/* Columna Lateral - Estado e Información Adicional */}
          <div className="space-y-6">
            {/* Card de Estado */}
            <div className="bg-white rounded-2xl shadow-xl border border-gray-100 p-6">
              <h3 className="text-lg font-bold text-gray-800 mb-4">Estado</h3>
              
              <div className="space-y-4">
                {/* Estado Actual */}
                <div className="flex items-center gap-3">
                  {currentProfesional.status === 'active' ? (
                    <FontAwesomeIcon icon={faCheckCircle} className="w-6 h-6 text-green-500" />
                  ) : (
                    <FontAwesomeIcon icon={faTimesCircle} className="w-6 h-6 text-red-500" />
                  )}
                  <div>
                    <p className="text-sm text-gray-500">Estado</p>
                    <p className={`font-semibold ${
                      currentProfesional.status === 'active' 
                        ? 'text-green-700' 
                        : 'text-red-700'
                    }`}>
                      {currentProfesional.status === 'active' ? 'Activo' : 'Inactivo'}
                    </p>
                  </div>
                </div>

                {/* Tipo */}
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-cyan-50 rounded-lg">
                    <FontAwesomeIcon icon={faTag} className="w-5 h-5 text-cyan-600" />
                  </div>
                  <div>
                    <p className="text-sm text-gray-500">Tipo</p>
                    <p className="font-semibold text-gray-800">
                      {currentProfesional.tipo || 'Staff'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Card de Acceso al Sistema y Permisos */}
            <div className="bg-white rounded-2xl shadow-xl border border-gray-100 p-6 space-y-4">
              <h3 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                <FontAwesomeIcon icon={faShieldAlt} className="w-5 h-5 text-[#1c4040]" />
                Acceso al Sistema y Permisos
              </h3>

              {accountSummary ? (
                <>
                  <div className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-gray-500">Cuenta vinculada</span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          accountSummary.activo
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {accountSummary.activo ? 'Activa' : 'Suspendida'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-gray-500">Nivel</span>
                      {accountSummary.isMaster ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#1c4040] text-[#c2ef03]">
                          MASTER (Protegida)
                        </span>
                      ) : (
                        <span className="font-semibold text-gray-800">
                          {getTemplateById(accountSummary.permissionTemplate)?.name || 'Personalizado'}
                        </span>
                      )}
                    </div>

                    {!accountSummary.isMaster && (() => {
                      const activeCount = ALL_PERMISSION_IDS.filter(
                        (pid) => accountSummary.permissions?.[pid] === true
                      ).length;
                      const diff = diffPermissionsFromTemplate(
                        accountSummary.permissions || {},
                        accountSummary.permissionTemplate
                      );
                      return (
                        <div className="bg-gray-50 rounded-xl p-3 border border-gray-200 space-y-1">
                          <p className="text-xs font-semibold text-gray-700">
                            {activeCount} de {ALL_PERMISSION_IDS.length} permisos activos
                          </p>
                          {diff.isCustomized && (
                            <p className="text-[11px] text-amber-700 font-medium">
                              Personalizado (+{diff.added.length} / -{diff.removed.length} respecto a plantilla)
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="space-y-2 pt-2 border-t border-gray-100">
                    {canManagePerms && currentUser?.uid !== accountSummary.uid && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditTemplate(accountSummary.permissionTemplate || 'personalizado');
                          setEditPermissions(accountSummary.permissions || {});
                          setShowPermissionsModal(true);
                        }}
                        className="w-full py-2.5 px-4 bg-[#1c4040] hover:bg-[#143030] text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2"
                      >
                        <FontAwesomeIcon icon={accountSummary.isMaster ? faLock : faShieldAlt} className="w-3.5 h-3.5 text-[#c2ef03]" />
                        {accountSummary.isMaster ? 'Ver Permisos (MASTER)' : 'Editar Permisos'}
                      </button>
                    )}

                    {canManageAccess && accountSummary.email && (
                      <button
                        type="button"
                        disabled={sendingReset}
                        onClick={async () => {
                          const confirmed = await confirmDialog({
                            title: '¿Enviar correo de recuperación?',
                            description: `Se enviará un correo de recuperación de contraseña a ${accountSummary.email}.`,
                            confirmText: 'Enviar correo',
                            variant: 'info',
                          });
                          if (!confirmed) return;
                          try {
                            setSendingReset(true);
                            await sendPasswordResetEmail(auth, accountSummary.email);
                            showSuccessToast(`Correo de recuperación enviado a ${accountSummary.email}`);
                          } catch (err) {
                            showErrorToast(err.message || 'No se pudo enviar el correo.');
                          } finally {
                            setSendingReset(false);
                          }
                        }}
                        className="w-full py-2.5 px-4 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <FontAwesomeIcon icon={faKey} className="w-3.5 h-3.5 text-gray-500" />
                        {sendingReset ? 'Enviando...' : 'Recuperar Contraseña'}
                      </button>
                    )}

                    {canDeactivate && !accountSummary.isMaster && currentUser?.uid !== accountSummary.uid && (
                      <button
                        type="button"
                        disabled={togglingStatus}
                        onClick={async () => {
                          const nextActivo = localStatus !== 'active';
                          const actionLabel = nextActivo ? 'activar' : 'desactivar';
                          const confirmed = await confirmDialog({
                            title: `¿${nextActivo ? 'Activar' : 'Desactivar'} empleado?`,
                            description: `¿Deseas ${actionLabel} a este empleado y su cuenta de acceso?`,
                            confirmText: nextActivo ? 'Activar' : 'Desactivar',
                            variant: nextActivo ? 'default' : 'warning',
                          });
                          if (!confirmed) return;
                          try {
                            setTogglingStatus(true);
                            const res = await fetch(`/api/directorio/${currentProfesional.id}`, {
                              method: 'PUT',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                nombre: currentProfesional.nombre,
                                apellidoPaterno: currentProfesional.apellidoPaterno,
                                apellidoMaterno: currentProfesional.apellidoMaterno || '',
                                email: currentProfesional.email || '',
                                telefonoContacto: currentProfesional.telefonoContacto || currentProfesional.telefono || '',
                                puesto: currentProfesional.puesto || '',
                                especialidad: currentProfesional.especialidad || '',
                                area: currentProfesional.area || '',
                                tipo: currentProfesional.tipo || 'Staff',
                                status: nextActivo ? 'active' : 'inactive',
                                activo: nextActivo,
                              }),
                            });
                            const data = await res.json().catch(() => ({}));
                            if (!res.ok || !data.success) {
                              throw new Error(data.error || 'No se pudo actualizar el estado.');
                            }
                            setLocalStatus(nextActivo ? 'active' : 'inactive');
                            setAccountSummary((prev) => (prev ? { ...prev, activo: nextActivo } : prev));
                            showSuccessToast(`Empleado ${nextActivo ? 'activado' : 'desactivado'} correctamente.`);
                          } catch (err) {
                            showErrorToast(err.message);
                          } finally {
                            setTogglingStatus(false);
                          }
                        }}
                        className={`w-full py-2.5 px-4 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 border disabled:opacity-50 ${
                          localStatus === 'active'
                            ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        <FontAwesomeIcon icon={faPowerOff} className="w-3.5 h-3.5" />
                        {togglingStatus
                          ? 'Actualizando...'
                          : localStatus === 'active'
                          ? 'Desactivar Acceso'
                          : 'Reactivar Acceso'}
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800">
                  Ficha histórica sin cuenta vinculada en <code>users</code>.
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Modal de edición independiente de horario laboral */}
      {showScheduleModal && isCoach && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-gray-900">
                  Horario laboral habitual — {currentProfesional.nombre} {currentProfesional.apellidoPaterno}
                </h3>
                <p className="text-xs text-gray-500">
                  Este cambio actualiza únicamente el horario habitual del coach sin afectar datos personales, permisos ni clases.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowScheduleModal(false)}
                className="p-2 rounded-lg text-gray-500 hover:bg-gray-200"
              >
                <FontAwesomeIcon icon={faTimesCircle} className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              <CoachScheduleEditor
                value={draftSchedule}
                onChange={(next) => {
                  setDraftSchedule(next);
                  if (Object.keys(draftDayErrors).length > 0) setDraftDayErrors({});
                }}
                disabled={savingSchedule}
                showValidationErrors={showDraftErrors}
                externalDayErrors={draftDayErrors}
              />
            </div>
            <div className="px-6 py-4 bg-gray-50 border-t border-gray-200 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowScheduleModal(false)}
                disabled={savingSchedule}
                className="px-4 py-2 rounded-xl border border-gray-300 bg-white text-gray-700 font-semibold text-sm hover:bg-gray-100 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingSchedule}
                onClick={async () => {
                  const validation = validateCoachSchedule(draftSchedule);
                  if (!validation.valid) {
                    setShowDraftErrors(true);
                    setDraftDayErrors(validation.dayErrors || {});
                    showErrorToast(validation.errors[0]);
                    return;
                  }

                  const changed = !localSchedule || hasScheduleChanged(localSchedule, validation.normalized);
                  if (!changed) {
                    showSuccessToast('El horario no presentó cambios.');
                    setShowScheduleModal(false);
                    return;
                  }

                  const confirmed = await confirmDialog({
                    title: '¿Actualizar horario laboral?',
                    description: 'Se actualizará el horario laboral habitual de este coach. ¿Deseas guardar el cambio?',
                    confirmText: 'Guardar cambio',
                    variant: 'default',
                  });
                  if (!confirmed) return;

                  try {
                    setSavingSchedule(true);
                    const res = await fetch(`/api/directorio/${currentProfesional.id}/horario`, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        horarioLaboral: validation.normalized,
                      }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok || !data.success) {
                      if (data.dayErrors) setDraftDayErrors(data.dayErrors);
                      throw new Error(data.error || 'No se pudo actualizar el horario laboral.');
                    }

                    setLocalSchedule(data.data.horarioLaboral);
                    setLocalHorarioMeta(data.data.horarioMeta || null);
                    if (data.data.latestAudit) {
                      setScheduleHistory((prev) => [data.data.latestAudit, ...prev]);
                    }
                    showSuccessToast('Horario laboral actualizado exitosamente.');
                    setShowScheduleModal(false);
                  } catch (err) {
                    showErrorToast(err.message);
                  } finally {
                    setSavingSchedule(false);
                  }
                }}
                className="px-5 py-2 rounded-xl bg-[#1c4040] hover:bg-[#143030] text-white font-semibold text-sm disabled:opacity-50"
              >
                {savingSchedule ? 'Guardando...' : 'Guardar Horario'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de edición de permisos */}
      {showPermissionsModal && accountSummary && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-gray-900">
                  Permisos de {currentProfesional.nombre} {currentProfesional.apellidoPaterno}
                </h3>
                <p className="text-xs text-gray-500">{accountSummary.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowPermissionsModal(false)}
                className="p-2 rounded-lg text-gray-500 hover:bg-gray-200"
              >
                <FontAwesomeIcon icon={faTimesCircle} className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              <PermissionsBuilder
                selectedTemplate={editTemplate}
                permissions={editPermissions}
                onTemplateChange={setEditTemplate}
                onPermissionsChange={setEditPermissions}
                actorIsMaster={actorIsMaster}
                readOnlyMaster={accountSummary.isMaster}
                disabled={savingPerms}
              />
            </div>
            <div className="px-6 py-4 bg-gray-50 border-t border-gray-200 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowPermissionsModal(false)}
                className="px-4 py-2 rounded-xl border border-gray-300 bg-white text-gray-700 font-semibold text-sm hover:bg-gray-100"
              >
                Cerrar
              </button>
              {!accountSummary.isMaster && (
                <button
                  type="button"
                  disabled={savingPerms}
                  onClick={async () => {
                    try {
                      setSavingPerms(true);
                      const res = await fetch(`/api/usuarios/${accountSummary.uid}/permisos`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          permissionTemplate: editTemplate,
                          permissions: editPermissions,
                        }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok || !data.success) {
                        throw new Error(data.error || 'Error al guardar permisos.');
                      }
                      setAccountSummary((prev) =>
                        prev
                          ? {
                              ...prev,
                              permissionTemplate: data.data.permissionTemplate,
                              permissions: data.data.permissions,
                            }
                          : prev
                      );
                      showSuccessToast('Permisos actualizados exitosamente');
                      setShowPermissionsModal(false);
                    } catch (err) {
                      showErrorToast(err.message);
                    } finally {
                      setSavingPerms(false);
                    }
                  }}
                  className="px-5 py-2 rounded-xl bg-[#1c4040] hover:bg-[#143030] text-white font-semibold text-sm disabled:opacity-50"
                >
                  {savingPerms ? 'Guardando...' : 'Guardar Permisos'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export async function getServerSideProps(context) {
  const { requirePageAuth } = await import('../../../lib/server/requirePageAuth');
  const auth = await requirePageAuth(context, {
    permission: 'directorio.view',
  });
  if (!auth.authorized) {
    return auth.result;
  }

  const { id } = context.params;

  try {
    const { adminDb } = await import('../../core/firebase/admin');
    const { isVerifiedMasterIdentity } = await import('../../../lib/server/masterAccounts');
    const { resolveEffectivePermissions } = await import('../../../lib/permissions/resolver');

    const profesionalSnap = await adminDb.collection('directorio').doc(id).get();

    if (!profesionalSnap.exists) {
      return {
        props: {
          title: "Personal no encontrado - Elíseos Box & Fitness",
          breadcrumbs: [
            { label: 'Dashboard', href: '/dashboard' },
            { label: 'Coaches/Staff', href: '/directorio' },
            { label: 'Detalle', href: `/directorio/${id}`, isLast: true }
          ],
          showBreadcrumbs: true,
          requireAuth: true,
          requiredPermission: 'directorio.view',
          profesional: null,
          initialAccountSummary: null
        }
      };
    }

    const profesionalData = {
      id: profesionalSnap.id,
      ...profesionalSnap.data()
    };

    let initialAccountSummary = null;
    if (profesionalData.userId) {
      const userSnap = await adminDb.collection('users').doc(profesionalData.userId).get();
      if (userSnap.exists) {
        const uDoc = userSnap.data() || {};
        const isMaster = uDoc.isMaster === true && isVerifiedMasterIdentity(profesionalData.userId, uDoc.email);
        initialAccountSummary = {
          uid: profesionalData.userId,
          email: uDoc.email || profesionalData.email || '',
          activo: uDoc.activo !== false,
          isMaster,
          permissionTemplate: uDoc.permissionTemplate || null,
          permissions: resolveEffectivePermissions({ userDoc: uDoc, isMaster }),
        };
      }
    }

    let initialScheduleHistory = [];
    try {
      const histSnap = await adminDb
        .collection('directorio')
        .doc(id)
        .collection('horarioHistorial')
        .orderBy('timestamp', 'desc')
        .limit(10)
        .get();
      initialScheduleHistory = histSnap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
      }));
    } catch (histErr) {
      initialScheduleHistory = [];
    }

    return {
      props: {
        title: `${profesionalData.nombre} ${profesionalData.apellidoPaterno} - Coaches/Staff`,
        breadcrumbs: [
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Coaches/Staff', href: '/directorio' },
          { label: `${profesionalData.nombre} ${profesionalData.apellidoPaterno}`, href: `/directorio/${id}`, isLast: true }
        ],
        showBreadcrumbs: true,
        requireAuth: true,
        requiredPermission: 'directorio.view',
        profesional: profesionalData,
        initialAccountSummary,
        initialScheduleHistory
      }
    };
  } catch (error) {
    console.error('Error fetching professional details:', error);
    
    return {
      props: {
        title: "Error - Elíseos Box & Fitness",
        breadcrumbs: [
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Coaches/Staff', href: '/directorio' },
          { label: 'Detalle', href: `/directorio/${id}`, isLast: true }
        ],
        showBreadcrumbs: true,
        requireAuth: true,
        requiredPermission: 'directorio.view',
        profesional: null,
        initialAccountSummary: null
      }
    };
  }
}
