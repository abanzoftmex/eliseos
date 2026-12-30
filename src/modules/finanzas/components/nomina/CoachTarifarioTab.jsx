import React, { useState, useEffect, useCallback } from 'react';
import {
  CurrencyDollarIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  UserGroupIcon,
  PencilSquareIcon,
  CheckCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import CoachScheduleSummary from '@/components/directorio/CoachScheduleSummary';
import { formatCurrencyMXN, formatHours } from '@/lib/payroll/coachPayroll';

const getTodayIso = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export default function CoachTarifarioTab({
  canEditRate = false,
  onSummaryChange,
  toast,
}) {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({
    totalCoachesActivos: 0,
    withRateCount: 0,
    pendingRateCount: 0,
    withoutScheduleCount: 0,
    invalidScheduleCount: 0,
    totalWeeklyHours: 0,
    totalEstimatedWeeklyPayroll: 0,
    hasPendingData: false,
  });
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  // Modal de configurar / editar tarifa
  const [editingCoach, setEditingCoach] = useState(null);
  const [rateInput, setRateInput] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(getTodayIso());
  const [motivo, setMotivo] = useState('');
  const [savingRate, setSavingRate] = useState(false);

  // Modal de historial de tarifas
  const [historyCoach, setHistoryCoach] = useState(null);
  const [historyItems, setHistoryItems] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const loadTarifario = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/finanzas/nomina-coaches/tarifas');
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo cargar el tarifario de coaches.');
      }
      setRows(json.data || []);
      setSummary(json.summary || {});
      onSummaryChange?.(json.summary || {});
    } catch (err) {
      toast?.error?.(err.message || 'Error al cargar el tarifario.');
    } finally {
      setLoading(false);
    }
  }, [onSummaryChange, toast]);

  useEffect(() => {
    loadTarifario();
  }, [loadTarifario]);

  const openRateModal = (coachRow) => {
    setEditingCoach(coachRow);
    setRateInput(
      coachRow.tarifaConfigurada && coachRow.tarifaPorHora !== null
        ? String(coachRow.tarifaPorHora)
        : ''
    );
    setEffectiveDate(getTodayIso());
    setMotivo('');
  };

  const handleSaveRate = async (e) => {
    e.preventDefault();
    if (!editingCoach) return;

    const trimmed = String(rateInput).trim();
    const numeric = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(numeric)) {
      toast?.error?.('Ingresa una tarifa por hora numérica válida.');
      return;
    }
    if (numeric < 0) {
      toast?.error?.('La tarifa por hora no puede ser negativa.');
      return;
    }
    if (!effectiveDate) {
      toast?.error?.('Selecciona la fecha desde la que aplica esta tarifa.');
      return;
    }

    try {
      setSavingRate(true);
      const res = await fetch('/api/finanzas/nomina-coaches/tarifas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          directorioId: editingCoach.directorioId,
          tarifaPorHora: numeric,
          fechaInicioVigencia: effectiveDate,
          moneda: 'MXN',
          motivo: motivo.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo guardar la tarifa.');
      }

      toast?.success?.(json.message || 'Tarifa guardada correctamente.');
      setEditingCoach(null);
      await loadTarifario();
    } catch (err) {
      toast?.error?.(err.message || 'Error al guardar la tarifa.');
    } finally {
      setSavingRate(false);
    }
  };

  const openHistoryModal = async (coachRow) => {
    setHistoryCoach(coachRow);
    setHistoryItems([]);
    setHistoryLoading(true);
    try {
      const res = await fetch(
        `/api/finanzas/nomina-coaches/tarifas/${coachRow.directorioId}/historial`
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo cargar el historial de tarifas.');
      }
      setHistoryItems(json.data?.historial || []);
    } catch (err) {
      toast?.error?.(err.message || 'Error al cargar historial.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const filteredRows = rows.filter((r) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      r.nombreCompleto.toLowerCase().includes(q) ||
      (r.especialidad || '').toLowerCase().includes(q) ||
      (r.puesto || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-gray-500 uppercase">Coaches activos</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{summary.totalCoachesActivos || 0}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-emerald-700 uppercase">Con tarifa</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">{summary.withRateCount || 0}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-amber-700 uppercase">Sin tarifa</p>
          <p className="text-2xl font-bold text-amber-700 mt-1">{summary.pendingRateCount || 0}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-orange-700 uppercase">Sin horario</p>
          <p className="text-2xl font-bold text-orange-700 mt-1">
            {(summary.withoutScheduleCount || 0) + (summary.invalidScheduleCount || 0)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-[#1c4040] uppercase">Horas semanales</p>
          <p className="text-2xl font-bold text-[#1c4040] mt-1">
            {formatHours(summary.totalWeeklyHours || 0)} h
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-[#1c4040] uppercase">
            Estimado semanal
          </p>
          <p className="text-xl font-bold text-[#1c4040] mt-1 truncate">
            {formatCurrencyMXN(summary.totalEstimatedWeeklyPayroll || 0)}
          </p>
          {summary.hasPendingData && (
            <p className="text-[11px] text-amber-700 font-medium mt-0.5">
              Parcial (hay datos pendientes)
            </p>
          )}
        </div>
      </div>

      {/* Aviso si existen datos pendientes */}
      {summary.hasPendingData && summary.totalCoachesActivos > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
          <ExclamationTriangleIcon className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-900">
            <p className="font-semibold">Configuración incompleta en uno o más coaches</p>
            <p className="text-xs mt-0.5 text-amber-800">
              El importe estimado semanal incluye únicamente a los coaches con horario laboral válido y tarifa por hora configurada. No se utilizan tarifas ni horas predeterminadas.
            </p>
          </div>
        </div>
      )}

      {/* Buscador y barra de recarga */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Buscar coach por nombre, puesto o especialidad..."
          className="w-full sm:max-w-md px-3.5 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
        />
        <button
          type="button"
          onClick={loadTarifario}
          disabled={loading}
          className="px-4 py-2 text-sm font-medium text-[#1c4040] bg-[#f4f8f8] hover:bg-[#e4eeee] border border-[#c6dfdf] rounded-lg transition-colors disabled:opacity-50"
        >
          {loading ? 'Actualizando...' : 'Actualizar tarifario'}
        </button>
      </div>

      {/* Contenido */}
      {loading ? (
        <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-sm text-gray-500">
          Cargando tarifario y horarios desde Directorio...
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <UserGroupIcon className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-base font-semibold text-gray-700">
            {rows.length === 0
              ? 'No hay coaches activos registrados en Directorio.'
              : 'No hay coaches que coincidan con tu búsqueda.'}
          </p>
          <p className="text-xs text-gray-500 mt-1">
            Esta sección obtiene exclusivamente empleados activos cuyo puesto actual es Coach.
          </p>
        </div>
      ) : (
        <>
          {/* Tabla Desktop */}
          <div className="hidden lg:block bg-white rounded-xl border border-gray-200 overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-[#f4f8f8]">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-[#1c4040] uppercase tracking-wider">
                    Coach
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-[#1c4040] uppercase tracking-wider">
                    Horario laboral
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold text-[#1c4040] uppercase tracking-wider">
                    Hrs / semana
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold text-[#1c4040] uppercase tracking-wider">
                    Tarifa / hora (MXN)
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold text-[#1c4040] uppercase tracking-wider">
                    Importe semanal
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-semibold text-[#1c4040] uppercase tracking-wider">
                    Estado
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold text-[#1c4040] uppercase tracking-wider">
                    Acciones
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredRows.map((row) => (
                  <tr key={row.directorioId} className="hover:bg-gray-50/70">
                    <td className="px-4 py-3.5">
                      <p className="text-sm font-bold text-gray-900">{row.nombreCompleto}</p>
                      <p className="text-xs text-gray-500">
                        {row.puesto}
                        {row.especialidad ? ` · ${row.especialidad}` : ''}
                      </p>
                      <span className="inline-flex items-center mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700">
                        Activo
                      </span>
                    </td>
                    <td className="px-4 py-3.5 max-w-xs">
                      {row.horarioStatus === 'ok' ? (
                        <CoachScheduleSummary schedule={row.horarioLaboral} compact />
                      ) : row.horarioStatus === 'invalid_schedule' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                          Horario incompleto / inválido
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                          Sin horario configurado
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      {row.horasSemanales !== null ? (
                        <span className="text-sm font-bold text-gray-900">
                          {formatHours(row.horasSemanales)} h
                        </span>
                      ) : (
                        <span className="text-xs text-gray-400">Pendiente</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      {row.tarifaConfigurada ? (
                        <div>
                          <p className="text-sm font-bold text-[#1c4040]">
                            {formatCurrencyMXN(row.tarifaPorHora)}
                          </p>
                          {row.fechaInicioVigencia && (
                            <p className="text-[11px] text-gray-400">
                              Desde {row.fechaInicioVigencia}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                          Pendiente de configurar
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      {row.importeSemanalEstimado !== null ? (
                        <span className="text-sm font-bold text-gray-900">
                          {formatCurrencyMXN(row.importeSemanalEstimado)}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-center whitespace-nowrap">
                      {row.tarifaConfigurada && row.horarioStatus === 'ok' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold">
                          <CheckCircleIcon className="h-3.5 w-3.5" />
                          Listo
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 text-xs font-semibold">
                          Pendiente
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap space-x-2">
                      {canEditRate && (
                        <button
                          type="button"
                          onClick={() => openRateModal(row)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1c4040] hover:bg-[#143030] text-white text-xs font-semibold transition-colors"
                        >
                          <PencilSquareIcon className="h-3.5 w-3.5 text-[#c2ef03]" />
                          {row.tarifaConfigurada ? 'Editar tarifa' : 'Configurar tarifa'}
                        </button>
                      )}
                      {row.historialCount > 0 && (
                        <button
                          type="button"
                          onClick={() => openHistoryModal(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold"
                        >
                          <ClockIcon className="h-3.5 w-3.5" />
                          Historial
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Tarjetas Móvil / Tablet */}
          <div className="lg:hidden space-y-3">
            {filteredRows.map((row) => (
              <div
                key={row.directorioId}
                className="bg-white rounded-xl border border-gray-200 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-bold text-gray-900">{row.nombreCompleto}</p>
                    <p className="text-xs text-gray-500">
                      {row.puesto}
                      {row.especialidad ? ` · ${row.especialidad}` : ''}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      row.tarifaConfigurada && row.horarioStatus === 'ok'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {row.tarifaConfigurada && row.horarioStatus === 'ok' ? 'Listo' : 'Pendiente'}
                  </span>
                </div>

                <div>
                  {row.horarioStatus === 'ok' ? (
                    <CoachScheduleSummary schedule={row.horarioLaboral} compact />
                  ) : (
                    <p className="text-xs text-amber-700 font-semibold">
                      {row.horarioStatus === 'invalid_schedule'
                        ? 'Horario incompleto o inválido'
                        : 'Sin horario laboral configurado'}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-gray-100 text-xs">
                  <div>
                    <p className="text-gray-400 font-medium">Horas/sem</p>
                    <p className="font-bold text-gray-900 mt-0.5">
                      {row.horasSemanales !== null ? `${formatHours(row.horasSemanales)} h` : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-400 font-medium">Tarifa/hr</p>
                    <p className="font-bold text-[#1c4040] mt-0.5">
                      {row.tarifaConfigurada ? formatCurrencyMXN(row.tarifaPorHora) : 'Pendiente'}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-400 font-medium">Semanal</p>
                    <p className="font-bold text-gray-900 mt-0.5">
                      {row.importeSemanalEstimado !== null
                        ? formatCurrencyMXN(row.importeSemanalEstimado)
                        : '—'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {canEditRate && (
                    <button
                      type="button"
                      onClick={() => openRateModal(row)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#1c4040] text-white text-xs font-semibold"
                    >
                      <PencilSquareIcon className="h-3.5 w-3.5 text-[#c2ef03]" />
                      {row.tarifaConfigurada ? 'Editar tarifa' : 'Configurar tarifa'}
                    </button>
                  )}
                  {row.historialCount > 0 && (
                    <button
                      type="button"
                      onClick={() => openHistoryModal(row)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-gray-700 text-xs font-semibold"
                    >
                      <ClockIcon className="h-3.5 w-3.5" />
                      Historial ({row.historialCount})
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Modal: Configurar / Editar tarifa */}
      {editingCoach && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 bg-[#f4f8f8] border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-[#1c4040] flex items-center gap-2">
                  <CurrencyDollarIcon className="h-5 w-5" />
                  {editingCoach.tarifaConfigurada ? 'Modificar tarifa por hora' : 'Configurar tarifa por hora'}
                </h3>
                <p className="text-xs text-gray-600">{editingCoach.nombreCompleto}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCoach(null)}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200"
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRate} className="p-6 space-y-4">
              {editingCoach.tarifaConfigurada && (
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-700">
                  Tarifa vigente actual:{' '}
                  <strong className="text-[#1c4040]">
                    {formatCurrencyMXN(editingCoach.tarifaPorHora)} MXN/h
                  </strong>
                  {editingCoach.fechaInicioVigencia
                    ? ` (desde ${editingCoach.fechaInicioVigencia})`
                    : ''}
                  . Los cambios no alteran nóminas históricas generadas o cerradas.
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">
                  Tarifa por hora (MXN) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                  placeholder="Ej: 120.00"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">
                  Fecha efectiva de aplicación *
                </label>
                <input
                  type="date"
                  required
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">
                  Motivo / observaciones (opcional)
                </label>
                <input
                  type="text"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Ej: Ajuste semestral, tarifa inicial..."
                  maxLength={300}
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingCoach(null)}
                  disabled={savingRate}
                  className="px-4 py-2 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingRate}
                  className="px-5 py-2 rounded-xl bg-[#1c4040] hover:bg-[#143030] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {savingRate ? 'Guardando...' : 'Guardar tarifa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Historial de tarifas */}
      {historyCoach && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-[#f4f8f8] border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-[#1c4040]">Historial de tarifas</h3>
                <p className="text-xs text-gray-600">{historyCoach.nombreCompleto}</p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryCoach(null)}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200"
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              {historyLoading ? (
                <p className="text-sm text-gray-500 text-center py-6">Cargando historial...</p>
              ) : historyItems.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-6">
                  Aún no hay cambios registrados para este coach.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {historyItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#1c4040] text-sm">
                          {item.tarifaAnterior !== null && item.tarifaAnterior !== undefined
                            ? `${formatCurrencyMXN(item.tarifaAnterior)} → ${formatCurrencyMXN(item.tarifaPorHora)}`
                            : `${formatCurrencyMXN(item.tarifaPorHora)} (Inicial)`}{' '}
                          {item.moneda || 'MXN'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-gray-200 font-semibold text-gray-700">
                          Aplica desde {item.fechaInicioVigencia}
                        </span>
                      </div>
                      {item.motivo && (
                        <p className="text-gray-700">Motivo: {item.motivo}</p>
                      )}
                      <p className="text-gray-500">
                        Modificado por{' '}
                        <span className="font-semibold text-gray-700">
                          {item.updatedByName || item.updatedByEmail || item.updatedBy}
                        </span>{' '}
                        el{' '}
                        {item.createdAt
                          ? new Date(item.createdAt).toLocaleString('es-MX', {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })
                          : '—'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="px-6 py-3 bg-gray-50 border-t border-gray-200 flex justify-end">
              <button
                type="button"
                onClick={() => setHistoryCoach(null)}
                className="px-4 py-2 rounded-xl border border-gray-300 bg-white text-sm font-semibold text-gray-700"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
