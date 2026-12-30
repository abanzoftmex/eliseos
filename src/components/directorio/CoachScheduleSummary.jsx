'use client';

import React, { useMemo } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faClock, faMoon, faExclamationCircle } from '@fortawesome/free-solid-svg-icons';
import { formatScheduleSummary } from '../../../lib/schedules/coachSchedule';

/**
 * Presentación legible del horario laboral habitual de un Coach.
 * Agrupa días consecutivos únicamente cuando comparten exactamente el mismo intervalo.
 */
export default function CoachScheduleSummary({ schedule, compact = false }) {
  const summary = useMemo(() => formatScheduleSummary(schedule), [schedule]);

  if (!summary.configured) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
        <FontAwesomeIcon icon={faExclamationCircle} className="w-3.5 h-3.5 shrink-0" />
        <span>Pendiente de configurar</span>
      </div>
    );
  }

  const totalHours = (summary.totalWeeklyMinutes / 60).toFixed(
    summary.totalWeeklyMinutes % 60 === 0 ? 0 : 1
  );

  if (compact) {
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-1.5">
          {summary.activeGroups.map((group, idx) => (
            <span
              key={`${group.label}-${idx}`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#f4f8f8] border border-[#d6e6e6] text-xs"
            >
              <span className="font-semibold text-[#1c4040]">{group.label}:</span>
              <span className="text-gray-700 font-medium">{group.rangeText}</span>
            </span>
          ))}
        </div>
        {summary.restDays.length > 0 && (
          <p className="text-xs text-gray-500 flex items-center gap-1.5">
            <FontAwesomeIcon icon={faMoon} className="w-3 h-3 text-gray-400" />
            <span>Descanso: {summary.restDays.join(', ')}</span>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {summary.activeGroups.map((group, idx) => (
          <div
            key={`${group.label}-${idx}`}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-3.5 py-2.5 rounded-xl bg-[#f4f8f8] border border-[#d6e6e6]"
          >
            <span className="text-sm font-semibold text-[#1c4040]">{group.label}</span>
            <span className="text-sm font-bold text-gray-900 inline-flex items-center gap-1.5">
              <FontAwesomeIcon icon={faClock} className="w-3.5 h-3.5 text-[#1c4040]" />
              {group.rangeText}
            </span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-gray-500">
        <span className="inline-flex items-center gap-1.5">
          <FontAwesomeIcon icon={faMoon} className="w-3 h-3 text-gray-400" />
          {summary.restDays.length > 0
            ? `Descanso: ${summary.restDays.join(', ')}`
            : 'Sin días de descanso'}
        </span>
        <span className="font-semibold text-gray-600">
          {summary.activeDaysCount} día{summary.activeDaysCount === 1 ? '' : 's'} · {totalHours} h/semana
        </span>
      </div>
    </div>
  );
}
