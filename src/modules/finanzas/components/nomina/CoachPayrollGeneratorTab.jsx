import React, { useState, useEffect, useCallback } from 'react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ExclamationTriangleIcon,
  DocumentCheckIcon,
  EyeIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import {
  getWeekRangeFromDate,
  shiftIsoDate,
  formatCurrencyMXN,
  formatHours,
} from '@/lib/payroll/coachPayroll';
import { confirmDialog } from '@/utils/dialogs';

export default function CoachPayrollGeneratorTab({
  canCreatePayroll = false,
  onPayrollCreated,
  toast,
}) {
  const [week, setWeek] = useState(() => getWeekRangeFromDate(new Date()));
  const [calculation, setCalculation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notas, setNotas] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Modal de desglose individual
  const [selectedCoachDetail, setSelectedCoachDetail] = useState(null);

  const loadCalculation = useCallback(async (targetWeek) => {
    try {
      setLoading(true);
      const url = `/api/finanzas/nomina-coaches/calcular?periodoInicio=${encodeURIComponent(
        targetWeek.periodoInicio
      )}&periodoFin=${encodeURIComponent(targetWeek.periodoFin)}`;
      const res = await fetch(url);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo calcular la nómina para esta semana.');
      }
      setCalculation(json.data);
    } catch (err) {
      setCalculation(null);
      toast?.error?.(err.message || 'Error al calcular la nómina semanal.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadCalculation(week);
  }, [week, loadCalculation]);

  const handleShiftWeek = (deltaDays) => {
    const nextMonday = shiftIsoDate(week.periodoInicio, deltaDays);
    setWeek(getWeekRangeFromDate(nextMonday));
  };

  const handleDatePickerChange = (e) => {
    const val = e.target.value;
    if (!val) return;
    setWeek(getWeekRangeFromDate(val));
  };

  const handleSavePayroll = async (estado) => {
    if (!calculation || calculation.detalles.length === 0) {
      toast?.error?.('No hay coaches calculables para generar esta nómina.');
      return;
    }

    const label = estado === 'borrador' ? 'guardar el borrador' : 'generar la nómina';
    const warning = calculation.hasPendingCoaches
      ? `\n\nNota: ${calculation.coachesPendientes} coach(es) tienen datos pendientes y no se incluirán en este cálculo.`
      : '';
    const confirmed = await confirmDialog({
      title: estado === 'borrador' ? '¿Guardar borrador de nómina?' : '¿Generar nómina de coaches?',
      description: `¿Confirmas ${label} del periodo ${week.periodoLabel} por ${formatCurrencyMXN(
        calculation.totalNomina
      )} MXN?${warning}\n\nEsta operación NO genera egresos automáticos en Transacciones.`,
      confirmText: estado === 'borrador' ? 'Guardar borrador' : 'Generar nómina',
      variant: 'default',
    });
    if (!confirmed) {
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/finanzas/nomina-coaches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodoInicio: week.periodoInicio,
          periodoFin: week.periodoFin,
          estado,
          notas: notas.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo guardar la nómina.');
      }

      toast?.success?.(json.message || 'Nómina guardada exitosamente.');
      setNotas('');
      await loadCalculation(week);
      onPayrollCreated?.(json.data);
    } catch (err) {
      toast?.error?.(err.message || 'Error al guardar la nómina.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Selector de periodo semanal */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
            Periodo semanal (Lunes a Domingo)
          </p>
          <h3 className="text-lg sm:text-xl font-bold text-[#1c4040] mt-0.5">
            {week.periodoLabel}
          </h3>
          <p className="text-xs text-gray-500">
            {week.periodoInicio} al {week.periodoFin}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleShiftWeek(-7)}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700"
          >
            <ChevronLeftIcon className="h-4 w-4" />
            Anterior
          </button>
          <input
            type="date"
            value={week.periodoInicio}
            onChange={handleDatePickerChange}
            aria-label="Seleccionar fecha de la semana"
            className="px-3 py-2 text-xs font-medium border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
          />
          <button
            type="button"
            onClick={() => handleShiftWeek(7)}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700"
          >
            Siguiente
            <ChevronRightIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setWeek(getWeekRangeFromDate(new Date()))}
            className="px-3 py-2 rounded-lg bg-[#f4f8f8] hover:bg-[#e4eeee] text-[#1c4040] border border-[#c6dfdf] text-xs font-semibold"
          >
            Semana actual
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-sm text-gray-500">
          Calculando nómina semanal en servidor...
        </div>
      ) : !calculation ? (
        <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-sm text-red-600">
          No se pudo obtener el cálculo de esta semana.
        </div>
      ) : (
        <>
          {/* Resumen KPI del periodo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <p className="text-xs font-semibold text-gray-500 uppercase">Coaches calculados</p>
              <p className="text-2xl font-bold text-[#1c4040] mt-1">
                {calculation.coachesIncluidos}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <p className="text-xs font-semibold text-amber-700 uppercase">Coaches pendientes</p>
              <p className="text-2xl font-bold text-amber-700 mt-1">
                {calculation.coachesPendientes}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <p className="text-xs font-semibold text-[#1c4040] uppercase">Total de horas</p>
              <p className="text-2xl font-bold text-[#1c4040] mt-1">
                {formatHours(calculation.totalHoras)} h
              </p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <p className="text-xs font-semibold text-[#1c4040] uppercase">
                Total nómina (MXN)
              </p>
              <p className="text-2xl font-bold text-[#1c4040] mt-1">
                {formatCurrencyMXN(calculation.totalNomina)}
              </p>
              {calculation.hasPendingCoaches && (
                <p className="text-[11px] text-amber-700 font-medium mt-0.5">
                  Cálculo parcial (revisa pendientes)
                </p>
              )}
            </div>
          </div>

          {/* Aviso de nóminas previas guardadas para esta semana */}
          {calculation.existingNominas?.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 text-xs text-blue-900">
              Ya existen <strong>{calculation.existingNominas.length}</strong> registro(s) de nómina guardados para esta semana (
              {calculation.existingNominas
                .map((n) => `v${n.version} · ${n.estado}`)
                .join(', ')}
              ). Consúltalos en la pestaña <strong>Historial de nóminas</strong> para exportar o cerrar.
            </div>
          )}

          {/* Aviso de coaches pendientes / sin historial suficiente */}
          {calculation.pendientes?.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
                <ExclamationTriangleIcon className="h-5 w-5 text-amber-600 shrink-0" />
                <span>
                  {calculation.pendientes.length} coach(es) no incluidos en el importe por datos pendientes o historial insuficiente
                </span>
              </div>
              <ul className="space-y-1 text-xs text-amber-800 pl-7 list-disc">
                {calculation.pendientes.map((p) => (
                  <li key={p.directorioId}>
                    <strong>{p.nombreCoachSnapshot}:</strong> {p.motivo}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Tabla de resultados calculados */}
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-gray-200 bg-[#f4f8f8] flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-[#1c4040]">
                Cálculo semanal — {week.periodoLabel}
              </h4>
              <span className="text-xs text-gray-600">
                Horas programadas habituales × tarifa vigente del periodo (no genera egresos automáticos)
              </span>
            </div>

            {calculation.detalles.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-500">
                No existen coaches con horario laboral y tarifa válidos para calcular esta semana.
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-gray-200">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-5 py-3 text-left text-xs font-semibold text-gray-600 uppercase">
                          Coach
                        </th>
                        <th className="px-5 py-3 text-right text-xs font-semibold text-gray-600 uppercase">
                          Horas
                        </th>
                        <th className="px-5 py-3 text-right text-xs font-semibold text-gray-600 uppercase">
                          Tarifa / hora
                        </th>
                        <th className="px-5 py-3 text-right text-xs font-semibold text-gray-600 uppercase">
                          Importe (MXN)
                        </th>
                        <th className="px-5 py-3 text-right text-xs font-semibold text-gray-600 uppercase">
                          Desglose
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {calculation.detalles.map((det) => (
                        <tr key={det.directorioId} className="hover:bg-gray-50">
                          <td className="px-5 py-3.5">
                            <p className="text-sm font-bold text-gray-900">
                              {det.nombreCoachSnapshot}
                            </p>
                            <p className="text-xs text-gray-500">{det.puestoSnapshot}</p>
                          </td>
                          <td className="px-5 py-3.5 text-right text-sm font-semibold text-gray-900">
                            {formatHours(det.totalHoras)} h
                          </td>
                          <td className="px-5 py-3.5 text-right text-sm font-medium text-[#1c4040]">
                            {formatCurrencyMXN(det.tarifaPorHoraSnapshot)}
                            {det.tarifaMixta && (
                              <span
                                title="Hubo cambio de tarifa dentro de la semana; se muestra promedio ponderado."
                                className="ml-1 text-xs text-amber-600 font-bold"
                              >
                                *
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right text-sm font-bold text-gray-900">
                            {formatCurrencyMXN(det.importeSnapshot)}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedCoachDetail(det)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-[#f4f8f8] text-xs font-semibold text-[#1c4040]"
                            >
                              <EyeIcon className="h-3.5 w-3.5" />
                              Ver desglose
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-[#f4f8f8] border-t-2 border-[#1c4040]/20">
                      <tr>
                        <td className="px-5 py-3.5 text-sm font-bold text-[#1c4040]">
                          TOTAL ({calculation.coachesIncluidos} coach{calculation.coachesIncluidos === 1 ? '' : 'es'})
                        </td>
                        <td className="px-5 py-3.5 text-right text-sm font-bold text-[#1c4040]">
                          {formatHours(calculation.totalHoras)} h
                        </td>
                        <td className="px-5 py-3.5 text-right text-xs text-gray-500">—</td>
                        <td className="px-5 py-3.5 text-right text-base font-bold text-[#1c4040]">
                          {formatCurrencyMXN(calculation.totalNomina)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Acciones para persistir la nómina */}
                {canCreatePayroll && (
                  <div className="px-5 py-4 bg-gray-50 border-t border-gray-200 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                    <div className="flex-1">
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        Notas internas de esta nómina (opcional)
                      </label>
                      <input
                        type="text"
                        value={notas}
                        onChange={(e) => setNotas(e.target.value)}
                        maxLength={500}
                        placeholder="Ej: Nómina correspondiente a la semana regular..."
                        className="w-full px-3.5 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleSavePayroll('borrador')}
                        className="px-4 py-2.5 rounded-xl border border-gray-300 bg-white hover:bg-gray-100 text-sm font-semibold text-gray-700 disabled:opacity-50"
                      >
                        Guardar como borrador
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleSavePayroll('generada')}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1c4040] hover:bg-[#143030] text-white text-sm font-semibold shadow-sm disabled:opacity-50"
                      >
                        <DocumentCheckIcon className="h-4 w-4 text-[#c2ef03]" />
                        {submitting ? 'Guardando...' : 'Generar nómina'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {/* Modal: Desglose individual por día */}
      {selectedCoachDetail && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-[#f4f8f8] border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-[#1c4040]">
                  Desglose individual — {selectedCoachDetail.nombreCoachSnapshot}
                </h3>
                <p className="text-xs text-gray-600">
                  Periodo: {week.periodoLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCoachDetail(null)}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200"
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1 space-y-4">
              <div className="overflow-x-auto border border-gray-200 rounded-xl">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3.5 py-2.5 text-left text-xs font-semibold text-gray-600">Día</th>
                      <th className="px-3.5 py-2.5 text-left text-xs font-semibold text-gray-600">Horario</th>
                      <th className="px-3.5 py-2.5 text-right text-xs font-semibold text-gray-600">Horas</th>
                      <th className="px-3.5 py-2.5 text-right text-xs font-semibold text-gray-600">Tarifa/hr</th>
                      <th className="px-3.5 py-2.5 text-right text-xs font-semibold text-gray-600">Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(selectedCoachDetail.desgloseDiario || []).map((d) => (
                      <tr key={d.dayKey} className={d.activo ? '' : 'bg-gray-50/70 text-gray-400'}>
                        <td className="px-3.5 py-2.5 font-semibold">
                          {d.label}{' '}
                          <span className="text-[11px] font-normal text-gray-400">
                            ({d.date})
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5">
                          {d.activo ? `${d.horaInicio}–${d.horaFin}` : 'Descanso'}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-semibold">
                          {formatHours(d.horas)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          {d.activo && d.tarifaPorHora !== null
                            ? formatCurrencyMXN(d.tarifaPorHora)
                            : '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-semibold">
                          {d.activo ? formatCurrencyMXN(d.importe) : '$0.00'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#f4f8f8] font-bold text-[#1c4040]">
                    <tr>
                      <td className="px-3.5 py-2.5" colSpan={2}>
                        Total semanal
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {formatHours(selectedCoachDetail.totalHoras)} h
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {formatCurrencyMXN(selectedCoachDetail.tarifaPorHoraSnapshot)}
                        {selectedCoachDetail.tarifaMixta ? '*' : ''}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {formatCurrencyMXN(selectedCoachDetail.importeSnapshot)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {selectedCoachDetail.tarifaMixta && (
                <p className="text-xs text-amber-700">
                  * Se aplicaron tarifas distintas durante esta semana debido a un cambio de vigencia; la tarifa mostrada en el total corresponde al promedio ponderado.
                </p>
              )}
            </div>
            <div className="px-6 py-3 bg-gray-50 border-t border-gray-200 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedCoachDetail(null)}
                className="px-4 py-2 rounded-xl bg-[#1c4040] text-white text-sm font-semibold"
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
