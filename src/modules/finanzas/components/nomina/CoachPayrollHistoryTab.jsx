import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowDownTrayIcon,
  LockClosedIcon,
  EyeIcon,
  ArrowPathIcon,
  XMarkIcon,
  DocumentDuplicateIcon,
} from '@heroicons/react/24/outline';
import { formatCurrencyMXN, formatHours, WEEK_DAYS } from '@/lib/payroll/coachPayroll';
import { confirmDialog, inputDialog } from '@/utils/dialogs';

const ESTADO_BADGES = {
  borrador: 'bg-gray-100 text-gray-700 border-gray-300',
  generada: 'bg-blue-50 text-blue-700 border-blue-200',
  cerrada: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

const ESTADO_LABELS = {
  borrador: 'Borrador',
  generada: 'Generada',
  cerrada: 'Cerrada',
};

export default function CoachPayrollHistoryTab({
  canCreatePayroll = false,
  canClosePayroll = false,
  canExportPayroll = false,
  refreshTrigger = 0,
  toast,
}) {
  const [nominas, setNominas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedNomina, setSelectedNomina] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const loadNominas = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/finanzas/nomina-coaches');
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo cargar el historial de nóminas.');
      }
      setNominas(json.data || []);
    } catch (err) {
      toast?.error?.(err.message || 'Error al cargar historial.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadNominas();
  }, [loadNominas, refreshTrigger]);

  const openDetailModal = async (nomina) => {
    setSelectedNomina(nomina);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/finanzas/nomina-coaches/${nomina.id}`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setSelectedNomina(json.data);
      }
    } catch (_) {
      // Conservar snapshot local si falla la carga de auditoría
    } finally {
      setDetailLoading(false);
    }
  };

  const handleExport = async (nomina, format) => {
    try {
      setActionLoadingId(`${nomina.id}-${format}`);
      const res = await fetch(
        `/api/finanzas/nomina-coaches/${nomina.id}/export?format=${format}`
      );
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `No se pudo exportar en formato ${format.toUpperCase()}.`);
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `nomina-coaches-${nomina.periodoInicio}_${nomina.periodoFin}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast?.success?.(`Exportación ${format.toUpperCase()} descargada.`);
    } catch (err) {
      toast?.error?.(err.message || 'Error al exportar.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleUpdateNomina = async (nomina, payload, confirmMessage) => {
    if (confirmMessage) {
      const confirmed = await confirmDialog({
        title: '¿Actualizar nómina?',
        description: confirmMessage,
        confirmText: 'Confirmar',
        variant: 'default',
      });
      if (!confirmed) return;
    }
    try {
      setActionLoadingId(nomina.id);
      const res = await fetch(`/api/finanzas/nomina-coaches/${nomina.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo actualizar la nómina.');
      }
      toast?.success?.(json.message || 'Nómina actualizada.');
      await loadNominas();
      if (selectedNomina?.id === nomina.id) {
        openDetailModal(json.data);
      }
    } catch (err) {
      toast?.error?.(err.message);
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleCloseNomina = async (nomina) => {
    const confirmed = await confirmDialog({
      title: '¿Cerrar nómina?',
      description: `¿Confirmas CERRAR la nómina de ${nomina.periodoLabel} (${formatCurrencyMXN(
        nomina.totalNomina
      )} MXN)?\n\nUna vez cerrada, sus valores históricos quedarán protegidos y no podrán modificarse.`,
      confirmText: 'Cerrar nómina',
      variant: 'warning',
    });
    if (!confirmed) {
      return;
    }

    try {
      setActionLoadingId(nomina.id);
      const res = await fetch(`/api/finanzas/nomina-coaches/${nomina.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo cerrar la nómina.');
      }
      toast?.success?.(json.message || 'Nómina cerrada.');
      await loadNominas();
      if (selectedNomina?.id === nomina.id) {
        openDetailModal(json.data);
      }
    } catch (err) {
      toast?.error?.(err.message);
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleCreateCorrection = async (nomina) => {
    const motivo = await inputDialog({
      title: 'Crear versión de corrección',
      description: `Se creará una nueva versión en borrador basada en la nómina cerrada ${nomina.periodoLabel} sin modificar el registro original.`,
      label: 'Motivo de la corrección',
      placeholder: 'Describe el motivo de la corrección (mínimo 5 caracteres)...',
      required: true,
      minLength: 5,
      multiline: true,
      confirmText: 'Crear corrección',
      variant: 'warning',
    });
    if (!motivo || !motivo.trim()) return;

    try {
      setActionLoadingId(nomina.id);
      const res = await fetch(`/api/finanzas/nomina-coaches/${nomina.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_correction', motivo: motivo.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'No se pudo crear la corrección.');
      }
      toast?.success?.(json.message || 'Corrección creada en estado borrador.');
      await loadNominas();
      setSelectedNomina(null);
    } catch (err) {
      toast?.error?.(err.message);
    } finally {
      setActionLoadingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-gray-600">
          {loading
            ? 'Cargando historial...'
            : `${nominas.length} nómina${nominas.length === 1 ? '' : 's'} registrada${nominas.length === 1 ? '' : 's'}`}
        </p>
        <button
          type="button"
          onClick={loadNominas}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700"
        >
          <ArrowPathIcon className="h-3.5 w-3.5" />
          Actualizar
        </button>
      </div>

      {loading ? (
        <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-sm text-gray-500">
          Cargando historial de nóminas...
        </div>
      ) : nominas.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <p className="text-base font-semibold text-gray-700">
            Aún no se han generado nóminas de coaches.
          </p>
          <p className="text-xs text-gray-500 mt-1">
            Ve a la pestaña <strong>Nómina semanal</strong> para calcular y generar el primer periodo.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {nominas.map((nomina) => {
            const badgeClass =
              ESTADO_BADGES[nomina.estado] || ESTADO_BADGES.borrador;
            return (
              <div
                key={nomina.id}
                className="bg-white rounded-xl border border-gray-200 p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-bold text-[#1c4040]">
                      {nomina.periodoLabel}
                    </h4>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeClass}`}
                    >
                      {ESTADO_LABELS[nomina.estado] || nomina.estado}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600">
                      v{nomina.version || 1}
                    </span>
                    {nomina.supersedesNominaId && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        Corrección auditable
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500">
                    {nomina.periodoInicio} al {nomina.periodoFin} · Creada por{' '}
                    {nomina.createdByName || nomina.createdByEmail || 'Administrador'} el{' '}
                    {nomina.createdAt
                      ? new Date(nomina.createdAt).toLocaleString('es-MX', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })
                      : '—'}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-4 text-xs sm:text-sm shrink-0">
                  <div>
                    <p className="text-gray-400 text-[11px] font-semibold">Coaches</p>
                    <p className="font-bold text-gray-900">{nomina.coachesIncluidos || 0}</p>
                  </div>
                  <div>
                    <p className="text-gray-400 text-[11px] font-semibold">Horas</p>
                    <p className="font-bold text-gray-900">
                      {formatHours(nomina.totalHoras || 0)} h
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-400 text-[11px] font-semibold">Total MXN</p>
                    <p className="font-bold text-[#1c4040]">
                      {formatCurrencyMXN(nomina.totalNomina || 0)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openDetailModal(nomina)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700"
                  >
                    <EyeIcon className="h-3.5 w-3.5" />
                    Detalle
                  </button>

                  {canExportPayroll && (
                    <>
                      <button
                        type="button"
                        disabled={actionLoadingId === `${nomina.id}-pdf`}
                        onClick={() => handleExport(nomina, 'pdf')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700 disabled:opacity-50"
                      >
                        <ArrowDownTrayIcon className="h-3.5 w-3.5" />
                        PDF
                      </button>
                      <button
                        type="button"
                        disabled={actionLoadingId === `${nomina.id}-xlsx`}
                        onClick={() => handleExport(nomina, 'xlsx')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 disabled:opacity-50"
                      >
                        <ArrowDownTrayIcon className="h-3.5 w-3.5" />
                        Excel
                      </button>
                    </>
                  )}

                  {nomina.estado !== 'cerrada' && canClosePayroll && (
                    <button
                      type="button"
                      disabled={actionLoadingId === nomina.id}
                      onClick={() => handleCloseNomina(nomina)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1c4040] hover:bg-[#143030] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <LockClosedIcon className="h-3.5 w-3.5 text-[#c2ef03]" />
                      Cerrar
                    </button>
                  )}

                  {nomina.estado === 'cerrada' && canClosePayroll && (
                    <button
                      type="button"
                      disabled={actionLoadingId === nomina.id}
                      onClick={() => handleCreateCorrection(nomina)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold disabled:opacity-50"
                    >
                      <DocumentDuplicateIcon className="h-3.5 w-3.5" />
                      Corrección
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Detalle de snapshots y auditoría */}
      {selectedNomina && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-[#f4f8f8] border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-[#1c4040]">
                  Nómina: {selectedNomina.periodoLabel} (v{selectedNomina.version || 1})
                </h3>
                <p className="text-xs text-gray-600">
                  Estado: {ESTADO_LABELS[selectedNomina.estado] || selectedNomina.estado} ·
                  Snapshot histórico protegido contra cambios posteriores de tarifas u horarios.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNomina(null)}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200"
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-5">
              <div className="overflow-x-auto border border-gray-200 rounded-xl">
                <table className="min-w-full divide-y divide-gray-200 text-xs sm:text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold text-gray-600">Coach</th>
                      {WEEK_DAYS.map((d) => (
                        <th key={d.key} className="px-2 py-2.5 text-center font-semibold text-gray-600">
                          {d.shortLabel}
                        </th>
                      ))}
                      <th className="px-3 py-2.5 text-right font-semibold text-gray-600">Hrs</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-gray-600">Tarifa</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-gray-600">Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(selectedNomina.detalles || []).map((det) => (
                      <tr key={det.directorioId}>
                        <td className="px-3 py-2.5 font-semibold text-gray-900">
                          {det.nombreCoachSnapshot}
                        </td>
                        {WEEK_DAYS.map((d) => (
                          <td key={d.key} className="px-2 py-2.5 text-center text-gray-600">
                            {(det.horasPorDia?.[d.key] || 0) > 0
                              ? formatHours(det.horasPorDia[d.key])
                              : '—'}
                          </td>
                        ))}
                        <td className="px-3 py-2.5 text-right font-bold">
                          {formatHours(det.totalHoras)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {formatCurrencyMXN(det.tarifaPorHoraSnapshot)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-[#1c4040]">
                          {formatCurrencyMXN(det.importeSnapshot)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#f4f8f8] font-bold text-[#1c4040]">
                    <tr>
                      <td className="px-3 py-2.5" colSpan={8}>
                        TOTAL GENERAL ({selectedNomina.coachesIncluidos} coach{selectedNomina.coachesIncluidos === 1 ? '' : 'es'})
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {formatHours(selectedNomina.totalHoras)}
                      </td>
                      <td />
                      <td className="px-3 py-2.5 text-right">
                        {formatCurrencyMXN(selectedNomina.totalNomina)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {selectedNomina.notas && (
                <p className="text-xs text-gray-700 bg-gray-50 p-3 rounded-xl border border-gray-200">
                  <strong>Notas:</strong> {selectedNomina.notas}
                </p>
              )}

              {/* Auditoría */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-gray-600 uppercase tracking-wider">
                  Auditoría de cambios y exportaciones
                </h4>
                {detailLoading ? (
                  <p className="text-xs text-gray-400">Cargando auditoría...</p>
                ) : (selectedNomina.auditoria || []).length === 0 ? (
                  <p className="text-xs text-gray-400">Sin eventos adicionales registrados.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {selectedNomina.auditoria.map((ev) => (
                      <li
                        key={ev.id}
                        className="text-xs bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 flex flex-wrap justify-between gap-2"
                      >
                        <span className="font-medium text-gray-800">
                          {ev.action} — {ev.actorName || ev.actorEmail || ev.actorUid}
                          {ev.motivo ? ` (${ev.motivo})` : ''}
                        </span>
                        <span className="text-gray-400">
                          {ev.timestamp
                            ? new Date(ev.timestamp).toLocaleString('es-MX', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })
                            : '—'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="px-6 py-4 bg-gray-50 border-t border-gray-200 flex flex-wrap justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {selectedNomina.estado === 'borrador' && canCreatePayroll && (
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateNomina(
                        selectedNomina,
                        { estado: 'generada' },
                        '¿Pasar este borrador a estado Generada?'
                      )
                    }
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                  >
                    Marcar como Generada
                  </button>
                )}
                {selectedNomina.estado !== 'cerrada' && canCreatePayroll && (
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateNomina(
                        selectedNomina,
                        { recalcular: true },
                        'Se recalculará esta nómina abierta con los horarios y tarifas vigentes del periodo. ¿Continuar?'
                      )
                    }
                    className="px-3.5 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-100 text-gray-700 text-xs font-semibold"
                  >
                    Recalcular periodo
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedNomina(null)}
                className="px-4 py-2 rounded-xl bg-[#1c4040] text-white text-xs font-semibold"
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
