'use client';

import React, { useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faClock,
  faCopy,
  faRotateLeft,
  faCheck,
  faExclamationTriangle,
  faMoon,
} from '@fortawesome/free-solid-svg-icons';
import {
  WEEK_DAYS,
  normalizeCoachSchedule,
  validateCoachSchedule,
  copyDaySchedule,
  resetDaySchedule,
  generateTimeOptions,
} from '../../../lib/schedules/coachSchedule';

const BASE_TIME_OPTIONS = generateTimeOptions(15);

/**
 * Editor semanal de horario laboral habitual (7 días, formato 24h).
 * No establece horarios predeterminados; el administrador configura cada día explícitamente.
 */
export default function CoachScheduleEditor({
  value,
  onChange,
  disabled = false,
  showValidationErrors = false,
  externalDayErrors = {},
}) {
  const schedule = useMemo(() => normalizeCoachSchedule(value), [value]);
  const [copySourceDay, setCopySourceDay] = useState(null);
  const [copyTargetDays, setCopyTargetDays] = useState([]);

  const validation = useMemo(() => validateCoachSchedule(schedule), [schedule]);

  const activeDays = useMemo(
    () => WEEK_DAYS.filter((d) => schedule[d.key]?.activo),
    [schedule]
  );

  const handleToggleDay = (dayKey) => {
    if (disabled) return;
    const current = schedule[dayKey];
    const nextActivo = !current.activo;
    const next = {
      ...schedule,
      [dayKey]: {
        activo: nextActivo,
        horaInicio: nextActivo ? current.horaInicio : '',
        horaFin: nextActivo ? current.horaFin : '',
      },
    };
    if (copySourceDay === dayKey && !nextActivo) {
      setCopySourceDay(null);
      setCopyTargetDays([]);
    }
    onChange(next);
  };

  const handleTimeChange = (dayKey, field, timeVal) => {
    if (disabled) return;
    const next = {
      ...schedule,
      [dayKey]: {
        ...schedule[dayKey],
        activo: true,
        [field]: timeVal,
      },
    };
    onChange(next);
  };

  const handleResetDay = (dayKey) => {
    if (disabled) return;
    if (copySourceDay === dayKey) {
      setCopySourceDay(null);
      setCopyTargetDays([]);
    }
    onChange(resetDaySchedule(schedule, dayKey));
  };

  const openCopyPanel = (dayKey) => {
    if (disabled) return;
    if (copySourceDay === dayKey) {
      setCopySourceDay(null);
      setCopyTargetDays([]);
      return;
    }
    setCopySourceDay(dayKey);
    setCopyTargetDays([]);
  };

  const toggleCopyTarget = (dayKey) => {
    setCopyTargetDays((prev) =>
      prev.includes(dayKey) ? prev.filter((k) => k !== dayKey) : [...prev, dayKey]
    );
  };

  const handleApplyCopyToSelected = () => {
    if (!copySourceDay || copyTargetDays.length === 0) return;
    onChange(copyDaySchedule(schedule, copySourceDay, copyTargetDays));
    setCopySourceDay(null);
    setCopyTargetDays([]);
  };

  const handleCopyToAllActive = (sourceKey) => {
    if (disabled) return;
    const otherActiveKeys = activeDays
      .map((d) => d.key)
      .filter((k) => k !== sourceKey);
    if (otherActiveKeys.length === 0) return;
    onChange(copyDaySchedule(schedule, sourceKey, otherActiveKeys));
    setCopySourceDay(null);
    setCopyTargetDays([]);
  };

  const getOptionsWithCurrent = (currentVal) => {
    if (!currentVal || BASE_TIME_OPTIONS.includes(currentVal)) {
      return BASE_TIME_OPTIONS;
    }
    return [...BASE_TIME_OPTIONS, currentVal].sort();
  };

  return (
    <div className="space-y-4">
      {/* Barra de resumen superior */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f4f8f8] border border-[#d6e6e6] rounded-xl px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-[#1c4040] font-semibold">
          <FontAwesomeIcon icon={faClock} className="w-3.5 h-3.5" />
          <span>
            {activeDays.length === 0
              ? 'Sin días laborales activos todavía'
              : `${activeDays.length} día${activeDays.length === 1 ? '' : 's'} laboral${activeDays.length === 1 ? '' : 'es'} · ${7 - activeDays.length} de descanso`}
          </span>
        </div>
        <span className="text-gray-500">Formato 24 horas (mismo día)</span>
      </div>

      {/* Filas por día */}
      <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden bg-white">
        {WEEK_DAYS.map((day) => {
          const entry = schedule[day.key];
          const dayError =
            externalDayErrors?.[day.key] ||
            (showValidationErrors ? validation.dayErrors[day.key] : null);
          const isCopyingThis = copySourceDay === day.key;
          const canCopy =
            entry.activo &&
            Boolean(entry.horaInicio) &&
            Boolean(entry.horaFin) &&
            !validation.dayErrors[day.key];

          return (
            <div
              key={day.key}
              className={`px-4 py-3.5 transition-colors ${
                entry.activo ? 'bg-white' : 'bg-gray-50/70'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                {/* Día y switch Activo / Descanso */}
                <div className="flex items-center justify-between sm:justify-start gap-3 sm:w-48 shrink-0">
                  <label className="inline-flex items-center gap-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={entry.activo}
                      onChange={() => handleToggleDay(day.key)}
                      disabled={disabled}
                      className="sr-only peer"
                      aria-label={`Activar horario de ${day.label}`}
                    />
                    <div className="relative w-10 h-5 bg-gray-300 rounded-full peer peer-checked:bg-[#1c4040] transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5 peer-disabled:opacity-50" />
                    <span
                      className={`text-sm font-semibold ${
                        entry.activo ? 'text-gray-900' : 'text-gray-500'
                      }`}
                    >
                      {day.label}
                    </span>
                  </label>

                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      entry.activo
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-gray-200/70 text-gray-600'
                    }`}
                  >
                    {entry.activo ? 'Activo' : 'Descanso'}
                  </span>
                </div>

                {/* Controles de hora o indicador de descanso */}
                {entry.activo ? (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 justify-end">
                    <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center">
                      <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                        <label
                          htmlFor={`schedule-start-${day.key}`}
                          className="text-xs font-medium text-gray-500"
                        >
                          Entrada
                        </label>
                        <select
                          id={`schedule-start-${day.key}`}
                          value={entry.horaInicio}
                          onChange={(e) => handleTimeChange(day.key, 'horaInicio', e.target.value)}
                          disabled={disabled}
                          className={`px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040] disabled:bg-gray-100 ${
                            dayError ? 'border-red-400' : 'border-gray-300'
                          }`}
                        >
                          <option value="">--:--</option>
                          {getOptionsWithCurrent(entry.horaInicio).map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                        <label
                          htmlFor={`schedule-end-${day.key}`}
                          className="text-xs font-medium text-gray-500"
                        >
                          Salida
                        </label>
                        <select
                          id={`schedule-end-${day.key}`}
                          value={entry.horaFin}
                          onChange={(e) => handleTimeChange(day.key, 'horaFin', e.target.value)}
                          disabled={disabled}
                          className={`px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040] disabled:bg-gray-100 ${
                            dayError ? 'border-red-400' : 'border-gray-300'
                          }`}
                        >
                          <option value="">--:--</option>
                          {getOptionsWithCurrent(entry.horaFin).map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Acciones rápidas del día */}
                    {!disabled && (
                      <div className="flex items-center gap-1.5 justify-end pt-1 sm:pt-0">
                        <button
                          type="button"
                          onClick={() => openCopyPanel(day.key)}
                          disabled={!canCopy}
                          title={
                            canCopy
                              ? `Copiar horario de ${day.label} a otros días`
                              : 'Completa una entrada y salida válidas para copiar'
                          }
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                            isCopyingThis
                              ? 'bg-[#1c4040] text-white border-[#1c4040]'
                              : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                          }`}
                        >
                          <FontAwesomeIcon icon={faCopy} className="w-3 h-3" />
                          Copiar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetDay(day.key)}
                          title={`Restablecer ${day.label} a descanso`}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          aria-label={`Limpiar ${day.label}`}
                        >
                          <FontAwesomeIcon icon={faRotateLeft} className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-gray-400 sm:justify-end flex-1">
                    <FontAwesomeIcon icon={faMoon} className="w-3 h-3" />
                    <span>Día de descanso</span>
                  </div>
                )}
              </div>

              {/* Error de validación del día */}
              {dayError && (
                <p className="mt-2 text-xs text-red-600 font-medium flex items-center gap-1.5">
                  <FontAwesomeIcon icon={faExclamationTriangle} className="w-3 h-3 shrink-0" />
                  <span>{dayError}</span>
                </p>
              )}

              {/* Panel desplegable de copia */}
              {isCopyingThis && !disabled && (
                <div className="mt-3 p-3 rounded-xl bg-[#f4f8f8] border border-[#c6dfdf] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#1c4040]">
                      Copiar {entry.horaInicio} – {entry.horaFin} ({day.label}) a:
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeDays.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleCopyToAllActive(day.key)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-[#1c4040]/30 text-[#1c4040] text-xs font-semibold hover:bg-[#e8f2f2]"
                        >
                          Todos los días activos ({activeDays.length - 1})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setCopyTargetDays(
                            ['lunes', 'martes', 'miercoles', 'jueves', 'viernes'].filter(
                              (k) => k !== day.key
                            )
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-white border border-gray-300 text-gray-700 text-xs font-medium hover:bg-gray-50"
                      >
                        Lun–Vie
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {WEEK_DAYS.filter((d) => d.key !== day.key).map((target) => {
                      const selected = copyTargetDays.includes(target.key);
                      return (
                        <button
                          key={target.key}
                          type="button"
                          onClick={() => toggleCopyTarget(target.key)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1 ${
                            selected
                              ? 'bg-[#1c4040] text-white border-[#1c4040]'
                              : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                          }`}
                        >
                          {selected && <FontAwesomeIcon icon={faCheck} className="w-2.5 h-2.5 text-[#c2ef03]" />}
                          {target.shortLabel}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setCopySourceDay(null);
                        setCopyTargetDays([]);
                      }}
                      className="px-3 py-1 rounded-lg text-xs font-semibold text-gray-600 hover:bg-gray-200/70"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={copyTargetDays.length === 0}
                      onClick={handleApplyCopyToSelected}
                      className="px-3 py-1 rounded-lg text-xs font-semibold bg-[#1c4040] text-white hover:bg-[#143030] disabled:opacity-40"
                    >
                      Aplicar a seleccionados ({copyTargetDays.length})
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
