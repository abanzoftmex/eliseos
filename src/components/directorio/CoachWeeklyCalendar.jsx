'use client';

import React, { useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faClock, faUser, faEdit, faExternalLinkAlt } from '@fortawesome/free-solid-svg-icons';
import { WEEK_DAYS, timeToMinutes } from '../../../lib/schedules/coachSchedule';

const COACH_PALETTE = [
  { bg: 'bg-[#e8f2f2]', border: 'border-[#1c4040]/30', text: 'text-[#1c4040]', accent: 'bg-[#1c4040]' },
  { bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-900', accent: 'bg-emerald-600' },
  { bg: 'bg-sky-50', border: 'border-sky-200', text: 'text-sky-900', accent: 'bg-sky-600' },
  { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-900', accent: 'bg-amber-600' },
  { bg: 'bg-violet-50', border: 'border-violet-200', text: 'text-violet-900', accent: 'bg-violet-600' },
  { bg: 'bg-rose-50', border: 'border-rose-200', text: 'text-rose-900', accent: 'bg-rose-600' },
];

/**
 * Calendario semanal habitual de disponibilidad de Coaches (Lunes a Domingo).
 * Desktop: 7 columnas semanales ordenadas por hora de entrada.
 * Móvil: selector de día de la semana con bloques detallados del día elegido.
 */
export default function CoachWeeklyCalendar({
  coaches = [],
  selectedDayFilter = '',
  canEditSchedule = false,
  onViewCoach,
  onEditCoach,
}) {
  const [mobileSelectedDay, setMobileSelectedDay] = useState(
    selectedDayFilter || 'lunes'
  );

  // Si llega un filtro externo de día, sincronizar el selector móvil
  const activeMobileDay = selectedDayFilter || mobileSelectedDay;

  const colorMap = useMemo(() => {
    const map = {};
    coaches.forEach((coach, idx) => {
      map[coach.id] = COACH_PALETTE[idx % COACH_PALETTE.length];
    });
    return map;
  }, [coaches]);

  const blocksByDay = useMemo(() => {
    const map = {};
    for (const day of WEEK_DAYS) {
      const items = [];
      for (const coach of coaches) {
        if (!coach.horarioConfigurado || !coach.horarioLaboral) continue;
        const entry = coach.horarioLaboral[day.key];
        if (!entry?.activo || !entry.horaInicio || !entry.horaFin) continue;
        items.push({
          coach,
          horaInicio: entry.horaInicio,
          horaFin: entry.horaFin,
          startMin: timeToMinutes(entry.horaInicio) ?? 0,
          endMin: timeToMinutes(entry.horaFin) ?? 0,
        });
      }
      items.sort((a, b) => a.startMin - b.startMin || a.coach.nombreCompleto.localeCompare(b.coach.nombreCompleto));
      map[day.key] = items;
    }
    return map;
  }, [coaches]);

  const visibleDesktopDays = selectedDayFilter
    ? WEEK_DAYS.filter((d) => d.key === selectedDayFilter)
    : WEEK_DAYS;

  return (
    <div className="space-y-4">
      {/* VISTA MÓVIL: Selector de día + bloques del día */}
      <div className="md:hidden space-y-4">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {WEEK_DAYS.map((day) => {
            const count = blocksByDay[day.key]?.length || 0;
            const isSelected = activeMobileDay === day.key;
            return (
              <button
                key={day.key}
                type="button"
                onClick={() => setMobileSelectedDay(day.key)}
                className={`shrink-0 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors flex flex-col items-center min-w-[54px] ${
                  isSelected
                    ? 'bg-[#1c4040] text-white border-[#1c4040] shadow-sm'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                }`}
              >
                <span>{day.shortLabel}</span>
                <span
                  className={`mt-0.5 text-[10px] ${
                    isSelected ? 'text-[#c2ef03]' : 'text-gray-400'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-gray-100 pb-2.5">
            <h3 className="text-base font-bold text-gray-900">
              {WEEK_DAYS.find((d) => d.key === activeMobileDay)?.label}
            </h3>
            <span className="text-xs font-semibold text-gray-500">
              {blocksByDay[activeMobileDay]?.length || 0} coach
              {(blocksByDay[activeMobileDay]?.length || 0) === 1 ? '' : 'es'} disponible
              {(blocksByDay[activeMobileDay]?.length || 0) === 1 ? '' : 's'}
            </span>
          </div>

          {(blocksByDay[activeMobileDay]?.length || 0) === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">
              Ningún coach tiene horario laboral configurado para este día.
            </p>
          ) : (
            <div className="space-y-2.5">
              {blocksByDay[activeMobileDay].map((item) => {
                const palette = colorMap[item.coach.id] || COACH_PALETTE[0];
                return (
                  <div
                    key={`${activeMobileDay}-${item.coach.id}`}
                    className={`rounded-xl border p-3 ${palette.bg} ${palette.border} flex items-center justify-between gap-3`}
                  >
                    <div
                      className="flex items-center gap-3 min-w-0 cursor-pointer flex-1"
                      onClick={() => onViewCoach?.(item.coach)}
                    >
                      {item.coach.foto ? (
                        <img
                          src={item.coach.foto}
                          alt={item.coach.nombreCompleto}
                          className="w-9 h-9 rounded-lg object-cover shrink-0"
                        />
                      ) : (
                        <div className={`w-9 h-9 rounded-lg ${palette.accent} text-white flex items-center justify-center shrink-0`}>
                          <FontAwesomeIcon icon={faUser} className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className={`text-sm font-bold truncate ${palette.text}`}>
                          {item.coach.nombreCompleto}
                        </p>
                        <p className="text-xs font-semibold text-gray-700 inline-flex items-center gap-1 mt-0.5">
                          <FontAwesomeIcon icon={faClock} className="w-3 h-3 opacity-70" />
                          {item.horaInicio} – {item.horaFin}
                        </p>
                      </div>
                    </div>

                    {canEditSchedule && (
                      <button
                        type="button"
                        onClick={() => onEditCoach?.(item.coach)}
                        className="p-2 rounded-lg bg-white/80 hover:bg-white text-gray-700 border border-gray-200/80 shrink-0"
                        title="Editar horario"
                      >
                        <FontAwesomeIcon icon={faEdit} className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* VISTA DESKTOP: 7 columnas semanales habituales */}
      <div className="hidden md:block overflow-x-auto">
        <div
          className={`grid gap-3 ${
            visibleDesktopDays.length === 1
              ? 'grid-cols-1 max-w-xl'
              : 'grid-cols-7 min-w-[920px]'
          }`}
        >
          {visibleDesktopDays.map((day) => {
            const dayBlocks = blocksByDay[day.key] || [];
            return (
              <div
                key={day.key}
                className="bg-white rounded-2xl border border-gray-200 flex flex-col min-h-[340px] overflow-hidden"
              >
                <div className="px-3 py-3 bg-[#f4f8f8] border-b border-gray-200 flex items-center justify-between">
                  <span className="text-sm font-bold text-[#1c4040]">{day.label}</span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white text-[#1c4040] border border-[#c6dfdf]">
                    {dayBlocks.length}
                  </span>
                </div>

                <div className="p-2.5 space-y-2 flex-1">
                  {dayBlocks.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-center px-2 py-10">
                      <p className="text-xs text-gray-400">Sin coaches programados</p>
                    </div>
                  ) : (
                    dayBlocks.map((item) => {
                      const palette = colorMap[item.coach.id] || COACH_PALETTE[0];
                      return (
                        <div
                          key={`${day.key}-${item.coach.id}`}
                          onClick={() => onViewCoach?.(item.coach)}
                          className={`group rounded-xl border p-2.5 cursor-pointer transition-all hover:shadow-sm ${palette.bg} ${palette.border}`}
                        >
                          <div className="flex items-start justify-between gap-1">
                            <p className={`text-xs font-bold leading-snug line-clamp-2 ${palette.text}`}>
                              {item.coach.nombreCompleto}
                            </p>
                            {!item.coach.activo && (
                              <span className="shrink-0 w-2 h-2 rounded-full bg-gray-400 mt-1" title="Inactivo" />
                            )}
                          </div>

                          <div className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-gray-700">
                            <FontAwesomeIcon icon={faClock} className="w-2.5 h-2.5 opacity-70" />
                            <span>
                              {item.horaInicio} – {item.horaFin}
                            </span>
                          </div>

                          <div className="mt-2 pt-1.5 border-t border-black/5 flex items-center justify-between opacity-0 group-hover:opacity-100 transition-opacity">
                            <span className="text-[10px] font-semibold text-gray-600 inline-flex items-center gap-1">
                              <FontAwesomeIcon icon={faExternalLinkAlt} className="w-2.5 h-2.5" />
                              Ver ficha
                            </span>
                            {canEditSchedule && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEditCoach?.(item.coach);
                                }}
                                className="text-[10px] font-bold text-[#1c4040] hover:underline"
                              >
                                Editar
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
