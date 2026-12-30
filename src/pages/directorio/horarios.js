import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowLeft,
  faClock,
  faList,
  faCalendarWeek,
  faUser,
  faEdit,
  faFilter,
  faTimesCircle,
  faExternalLinkAlt,
} from '@fortawesome/free-solid-svg-icons';
import useAuthStore from '../../store/authStore';
import CoachScheduleSummary from '../../components/directorio/CoachScheduleSummary';
import CoachScheduleEditor from '../../components/directorio/CoachScheduleEditor';
import CoachWeeklyCalendar from '../../components/directorio/CoachWeeklyCalendar';
import { showSuccessToast, showErrorToast } from '../../utils/toast';
import { confirmDialog } from '../../utils/dialogs';
import {
  WEEK_DAYS,
  isCoachEmployee,
  hasConfiguredSchedule,
  normalizeCoachSchedule,
  validateCoachSchedule,
  hasScheduleChanged,
} from '../../../lib/schedules/coachSchedule';

export default function HorariosCoachesPage({ initialCoaches = [] }) {
  const router = useRouter();
  const { isMaster: actorIsMaster, hasAccess } = useAuthStore();
  const canEditSchedule = actorIsMaster || hasAccess('directorio.schedules.edit');

  const [coaches, setCoaches] = useState(initialCoaches);
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'calendar'

  // Filtros
  const [selectedCoachId, setSelectedCoachId] = useState('');
  const [selectedDay, setSelectedDay] = useState('');
  const [scheduleStatusFilter, setScheduleStatusFilter] = useState('all'); // 'all' | 'configured' | 'pending'

  // Modal de edición rápida independiente
  const [editingCoach, setEditingCoach] = useState(null);
  const [draftSchedule, setDraftSchedule] = useState(null);
  const [showDraftErrors, setShowDraftErrors] = useState(false);
  const [draftDayErrors, setDraftDayErrors] = useState({});
  const [savingSchedule, setSavingSchedule] = useState(false);

  const summary = useMemo(() => {
    const total = coaches.length;
    const configured = coaches.filter((c) => c.horarioConfigurado).length;
    return {
      total,
      configured,
      pending: total - configured,
    };
  }, [coaches]);

  const filteredCoaches = useMemo(() => {
    return coaches.filter((coach) => {
      if (selectedCoachId && coach.id !== selectedCoachId) return false;
      if (scheduleStatusFilter === 'configured' && !coach.horarioConfigurado) return false;
      if (scheduleStatusFilter === 'pending' && coach.horarioConfigurado) return false;
      if (selectedDay) {
        if (!coach.horarioConfigurado || !coach.horarioLaboral?.[selectedDay]?.activo) {
          return false;
        }
      }
      return true;
    });
  }, [coaches, selectedCoachId, selectedDay, scheduleStatusFilter]);

  const hasActiveFilters = Boolean(
    selectedCoachId || selectedDay || scheduleStatusFilter !== 'all'
  );

  const clearFilters = () => {
    setSelectedCoachId('');
    setSelectedDay('');
    setScheduleStatusFilter('all');
  };

  const openEditModal = (coach) => {
    if (!canEditSchedule) return;
    setEditingCoach(coach);
    setDraftSchedule(normalizeCoachSchedule(coach.horarioLaboral));
    setShowDraftErrors(false);
    setDraftDayErrors({});
  };

  const handleSaveQuickSchedule = async () => {
    if (!editingCoach) return;
    const validation = validateCoachSchedule(draftSchedule);
    if (!validation.valid) {
      setShowDraftErrors(true);
      setDraftDayErrors(validation.dayErrors || {});
      showErrorToast(validation.errors[0]);
      return;
    }

    const changed =
      !editingCoach.horarioLaboral ||
      hasScheduleChanged(editingCoach.horarioLaboral, validation.normalized);

    if (!changed) {
      showSuccessToast('El horario no presentó cambios.');
      setEditingCoach(null);
      return;
    }

    const confirmed = await confirmDialog({
      title: '¿Actualizar horario laboral?',
      description: `Se actualizará el horario laboral habitual de ${editingCoach.nombreCompleto}. ¿Deseas guardar el cambio?`,
      confirmText: 'Guardar cambio',
      variant: 'default',
    });
    if (!confirmed) return;

    try {
      setSavingSchedule(true);
      const res = await fetch(`/api/directorio/${editingCoach.id}/horario`, {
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

      const updatedSchedule = data.data.horarioLaboral;
      setCoaches((prev) =>
        prev.map((c) =>
          c.id === editingCoach.id
            ? {
                ...c,
                horarioLaboral: updatedSchedule,
                horarioMeta: data.data.horarioMeta || c.horarioMeta,
                horarioConfigurado: hasConfiguredSchedule(updatedSchedule),
              }
            : c
        )
      );

      showSuccessToast('Horario laboral actualizado exitosamente.');
      setEditingCoach(null);
    } catch (err) {
      showErrorToast(err.message);
    } finally {
      setSavingSchedule(false);
    }
  };

  return (
    <>
      <header className="bg-white border-b border-gray-100">
        <div className="px-6 py-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3">
              <button
                type="button"
                onClick={() => router.push('/directorio')}
                className="p-2 rounded-lg text-gray-500 hover:text-[#1c4040] hover:bg-gray-100 transition-colors mt-0.5 sm:mt-0"
                title="Volver a Personal Interno"
              >
                <FontAwesomeIcon icon={faArrowLeft} className="w-4 h-4" />
              </button>
              <div className="w-10 h-10 rounded-lg bg-[#1c4040] flex items-center justify-center shrink-0">
                <FontAwesomeIcon icon={faClock} className="w-5 h-5 text-[#c2ef03]" />
              </div>
              <div>
                <h1 className="text-xl font-semibold text-gray-900">Horarios de Coaches</h1>
                <p className="text-sm text-gray-400">
                  Disponibilidad laboral habitual semanal del equipo de entrenadores
                </p>
              </div>
            </div>

            {/* Selector de vista: Lista vs Calendario Semanal */}
            <div className="inline-flex rounded-xl bg-gray-100 p-1 self-start lg:self-auto">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`px-4 py-2 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-all ${
                  viewMode === 'list'
                    ? 'bg-white text-[#1c4040] shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <FontAwesomeIcon icon={faList} className="w-3.5 h-3.5" />
                Lista
              </button>
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`px-4 py-2 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-all ${
                  viewMode === 'calendar'
                    ? 'bg-white text-[#1c4040] shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <FontAwesomeIcon icon={faCalendarWeek} className="w-3.5 h-3.5" />
                Calendario semanal
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
        {/* Resumen rápido */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Total de coaches
            </p>
            <p className="text-2xl font-bold text-gray-900 mt-1">{summary.total}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">
              Con horario configurado
            </p>
            <p className="text-2xl font-bold text-emerald-700 mt-1">{summary.configured}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-xs font-semibold text-amber-700 uppercase tracking-wider">
              Pendientes de configurar
            </p>
            <p className="text-2xl font-bold text-amber-700 mt-1">{summary.pending}</p>
          </div>
        </div>

        {/* Barra de filtros */}
        <div className="bg-white rounded-2xl border border-gray-200 p-4">
          <div className="flex flex-col md:flex-row md:items-end gap-3">
            <div className="flex-1 min-w-[180px]">
              <label className="block text-xs font-semibold text-gray-500 mb-1">
                Filtrar por coach
              </label>
              <select
                value={selectedCoachId}
                onChange={(e) => setSelectedCoachId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
              >
                <option value="">Todos los coaches ({coaches.length})</option>
                {coaches.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombreCompleto}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 min-w-[160px]">
              <label className="block text-xs font-semibold text-gray-500 mb-1">
                Día de la semana
              </label>
              <select
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
              >
                <option value="">Todos los días</option>
                {WEEK_DAYS.map((day) => (
                  <option key={day.key} value={day.key}>
                    {day.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 min-w-[180px]">
              <label className="block text-xs font-semibold text-gray-500 mb-1">
                Estado del horario
              </label>
              <select
                value={scheduleStatusFilter}
                onChange={(e) => setScheduleStatusFilter(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
              >
                <option value="all">Todos</option>
                <option value="configured">Con horario configurado</option>
                <option value="pending">Pendiente de configurar</option>
              </select>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="px-3.5 py-2 text-xs font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors inline-flex items-center justify-center gap-1.5"
              >
                <FontAwesomeIcon icon={faFilter} className="w-3 h-3" />
                Limpiar filtros
              </button>
            )}
          </div>
        </div>

        {/* Contenido principal */}
        {coaches.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-12 text-center">
            <div className="w-12 h-12 rounded-full bg-[#f4f8f8] flex items-center justify-center mx-auto mb-3">
              <FontAwesomeIcon icon={faClock} className="w-5 h-5 text-[#1c4040]" />
            </div>
            <h3 className="text-base font-bold text-gray-800">
              No hay coaches registrados todavía
            </h3>
            <p className="text-sm text-gray-500 mt-1 max-w-md mx-auto">
              Cuando registres personal con puesto Coach en Directorio, aquí podrás consultar y
              administrar su disponibilidad laboral semanal.
            </p>
          </div>
        ) : filteredCoaches.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center">
            <p className="text-base font-semibold text-gray-700">
              Ningún coach coincide con los filtros seleccionados.
            </p>
            <button
              type="button"
              onClick={clearFilters}
              className="mt-3 px-4 py-2 text-sm font-semibold text-[#1c4040] bg-[#e8f2f2] hover:bg-[#d6e6e6] rounded-xl"
            >
              Mostrar todos los coaches
            </button>
          </div>
        ) : viewMode === 'list' ? (
          /* VISTA DE LISTA */
          <div className="space-y-3">
            {filteredCoaches.map((coach) => (
              <div
                key={coach.id}
                className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:border-[#1c4040]/30 transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0 lg:w-72 shrink-0">
                  {coach.foto ? (
                    <img
                      src={coach.foto}
                      alt={coach.nombreCompleto}
                      className="w-12 h-12 rounded-xl object-cover shrink-0 border border-gray-200"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-[#e8f2f2] text-[#1c4040] flex items-center justify-center shrink-0">
                      <FontAwesomeIcon icon={faUser} className="w-5 h-5" />
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-bold text-gray-900 truncate">
                        {coach.nombreCompleto}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          coach.activo
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-gray-100 text-gray-500'
                        }`}
                      >
                        {coach.activo ? 'Activo' : 'Inactivo'}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5 truncate">
                      {coach.especialidad || coach.puesto || 'Coach'}
                    </p>
                  </div>
                </div>

                {/* Resumen de días y rangos */}
                <div className="flex-1 min-w-0">
                  <CoachScheduleSummary schedule={coach.horarioLaboral} compact />
                </div>

                {/* Acciones */}
                <div className="flex items-center gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-gray-100">
                  <button
                    type="button"
                    onClick={() => router.push(`/directorio/${coach.id}`)}
                    className="px-3.5 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <FontAwesomeIcon icon={faExternalLinkAlt} className="w-3 h-3" />
                    Ver ficha
                  </button>
                  {canEditSchedule && (
                    <button
                      type="button"
                      onClick={() => openEditModal(coach)}
                      className="px-3.5 py-2 rounded-xl bg-[#1c4040] hover:bg-[#143030] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <FontAwesomeIcon icon={faEdit} className="w-3 h-3 text-[#c2ef03]" />
                      {coach.horarioConfigurado ? 'Editar horario' : 'Configurar'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* VISTA DE CALENDARIO SEMANAL HABITUAL */
          <CoachWeeklyCalendar
            coaches={filteredCoaches}
            selectedDayFilter={selectedDay}
            canEditSchedule={canEditSchedule}
            onViewCoach={(coach) => router.push(`/directorio/${coach.id}`)}
            onEditCoach={(coach) => openEditModal(coach)}
          />
        )}
      </main>

      {/* Modal de edición independiente de horario */}
      {editingCoach && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-gray-900">
                  Horario laboral habitual — {editingCoach.nombreCompleto}
                </h3>
                <p className="text-xs text-gray-500">
                  Modifica únicamente los días y horas laborales habituales de este coach.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCoach(null)}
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
                onClick={() => setEditingCoach(null)}
                disabled={savingSchedule}
                className="px-4 py-2 rounded-xl border border-gray-300 bg-white text-gray-700 font-semibold text-sm hover:bg-gray-100 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingSchedule}
                onClick={handleSaveQuickSchedule}
                className="px-5 py-2 rounded-xl bg-[#1c4040] hover:bg-[#143030] text-white font-semibold text-sm disabled:opacity-50"
              >
                {savingSchedule ? 'Guardando...' : 'Guardar Horario'}
              </button>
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
    permission: 'directorio.schedules.view',
  });
  if (!auth.authorized) {
    return auth.result;
  }

  try {
    const { adminDb } = await import('../../core/firebase/admin');

    const snapshot = await adminDb
      .collection('directorio')
      .orderBy('nombre', 'asc')
      .get();

    const initialCoaches = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((emp) => isCoachEmployee(emp))
      .map((emp) => {
        const configured = hasConfiguredSchedule(emp.horarioLaboral);
        return {
          id: emp.id,
          nombre: emp.nombre || '',
          apellidoPaterno: emp.apellidoPaterno || '',
          apellidoMaterno: emp.apellidoMaterno || '',
          nombreCompleto: [emp.nombre, emp.apellidoPaterno, emp.apellidoMaterno]
            .filter(Boolean)
            .join(' '),
          foto: emp.foto || '',
          puesto: emp.puesto || emp.ocupacion || 'Coach',
          especialidad: emp.especialidad || '',
          area: emp.area || '',
          tipo: emp.tipo || 'Coach',
          status: emp.status || (emp.activo === false ? 'inactive' : 'active'),
          activo: emp.activo !== false && emp.status !== 'inactive',
          horarioConfigurado: configured,
          horarioLaboral: emp.horarioLaboral ? normalizeCoachSchedule(emp.horarioLaboral) : null,
          horarioMeta: emp.horarioMeta || null,
        };
      });

    return {
      props: {
        title: 'Horarios de Coaches - Elíseos Box & Fitness',
        breadcrumbs: [
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Coaches/Staff', href: '/directorio' },
          { label: 'Horarios de Coaches', href: '/directorio/horarios', isLast: true },
        ],
        showBreadcrumbs: true,
        requireAuth: true,
        requiredPermission: 'directorio.schedules.view',
        initialCoaches,
      },
    };
  } catch (error) {
    console.error('Error in getServerSideProps for /directorio/horarios:', error);
    return {
      props: {
        title: 'Horarios de Coaches - Elíseos Box & Fitness',
        breadcrumbs: [
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Coaches/Staff', href: '/directorio' },
          { label: 'Horarios de Coaches', href: '/directorio/horarios', isLast: true },
        ],
        showBreadcrumbs: true,
        requireAuth: true,
        requiredPermission: 'directorio.schedules.view',
        initialCoaches: [],
      },
    };
  }
}
