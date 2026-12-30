/**
 * Lógica de dominio y validación de horarios laborales habituales para Coaches.
 * Módulo puro compartido entre frontend y backend (sin dependencias de Firebase ni DOM).
 */

export const WEEK_DAYS = [
  { key: 'lunes', label: 'Lunes', shortLabel: 'Lun', index: 0 },
  { key: 'martes', label: 'Martes', shortLabel: 'Mar', index: 1 },
  { key: 'miercoles', label: 'Miércoles', shortLabel: 'Mié', index: 2 },
  { key: 'jueves', label: 'Jueves', shortLabel: 'Jue', index: 3 },
  { key: 'viernes', label: 'Viernes', shortLabel: 'Vie', index: 4 },
  { key: 'sabado', label: 'Sábado', shortLabel: 'Sáb', index: 5 },
  { key: 'domingo', label: 'Domingo', shortLabel: 'Dom', index: 6 },
];

export const WEEK_DAY_KEYS = WEEK_DAYS.map((d) => d.key);

export const WEEK_DAYS_BY_KEY = WEEK_DAYS.reduce((acc, d) => {
  acc[d.key] = d;
  return acc;
}, {});

const TIME_24H_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Determina de forma consistente si un registro de directorio corresponde a un Coach.
 * Usa `tipo === 'Coach'` (case-insensitive) como discriminador canónico del puesto.
 */
export function isCoachEmployee(employee) {
  if (!employee || typeof employee !== 'object') return false;
  return String(employee.tipo || '').trim().toLowerCase() === 'coach';
}

/**
 * Crea un horario semanal vacío (los 7 días en descanso, sin horas por defecto).
 */
export function createEmptySchedule() {
  const schedule = {};
  for (const key of WEEK_DAY_KEYS) {
    schedule[key] = {
      activo: false,
      horaInicio: '',
      horaFin: '',
    };
  }
  return schedule;
}

/**
 * Convierte HH:mm (24h) a minutos desde medianoche. Retorna null si es inválido.
 */
export function timeToMinutes(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const trimmed = timeStr.trim();
  const match = TIME_24H_REGEX.exec(trimmed);
  if (!match) return null;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

/**
 * Normaliza un objeto de horario recibido de UI o Firestore asegurando la estructura
 * de los 7 días, sin asumir nunca que días faltantes sean laborales.
 */
export function normalizeCoachSchedule(rawSchedule) {
  const base = createEmptySchedule();
  if (!rawSchedule || typeof rawSchedule !== 'object') {
    return base;
  }

  for (const key of WEEK_DAY_KEYS) {
    const day = rawSchedule[key];
    if (!day || typeof day !== 'object') continue;
    const activo = day.activo === true;
    base[key] = {
      activo,
      horaInicio: activo ? String(day.horaInicio || '').trim() : '',
      horaFin: activo ? String(day.horaFin || '').trim() : '',
    };
  }

  return base;
}

/**
 * Indica si el horario tiene una estructura válida de 7 días guardada y al menos un día configurado
 * (o explícitamente configurado con 7 días).
 * Un coach sin `horarioLaboral` o sin días activos se considera "Pendiente de configurar".
 */
export function hasConfiguredSchedule(schedule) {
  if (!schedule || typeof schedule !== 'object') return false;
  const hasAllKeys = WEEK_DAY_KEYS.every(
    (k) => schedule[k] && typeof schedule[k] === 'object' && typeof schedule[k].activo === 'boolean'
  );
  if (!hasAllKeys) return false;
  return WEEK_DAY_KEYS.some(
    (k) =>
      schedule[k].activo === true &&
      TIME_24H_REGEX.test(String(schedule[k].horaInicio || '').trim()) &&
      TIME_24H_REGEX.test(String(schedule[k].horaFin || '').trim())
  );
}

/**
 * Valida un horario semanal completo de 7 días.
 * Reglas:
 * - Deben estar representados los 7 días exactos.
 * - Cada día debe tener `activo` booleano.
 * - Si `activo === true`: `horaInicio` y `horaFin` son obligatorias, formato 24h HH:mm,
 *   y `horaInicio < horaFin` (mismo día, sin cruzar medianoche).
 * - Si `activo === false`: no se permiten horas parciales residuales (se limpian al normalizar).
 * - Opcionalmente `requireAtLeastOneActiveDay` (false por defecto para permitir guardar todo descanso si se requiere,
 *   o true si se desea exigir al menos 1 día activo).
 */
export function validateCoachSchedule(schedule, options = {}) {
  const { requireAtLeastOneActiveDay = false } = options;
  const errors = [];
  const dayErrors = {};

  if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) {
    return {
      valid: false,
      errors: ['El horario laboral debe ser un objeto con los 7 días de la semana.'],
      dayErrors: {},
      normalized: null,
    };
  }

  const normalized = {};
  let activeDaysCount = 0;

  for (const dayInfo of WEEK_DAYS) {
    const key = dayInfo.key;
    const rawDay = schedule[key];

    if (!rawDay || typeof rawDay !== 'object') {
      const msg = `Falta la configuración del día ${dayInfo.label}.`;
      errors.push(msg);
      dayErrors[key] = msg;
      continue;
    }

    if (typeof rawDay.activo !== 'boolean') {
      const msg = `El estado activo/descanso de ${dayInfo.label} debe ser booleano.`;
      errors.push(msg);
      dayErrors[key] = msg;
      continue;
    }

    if (!rawDay.activo) {
      normalized[key] = {
        activo: false,
        horaInicio: '',
        horaFin: '',
      };
      continue;
    }

    activeDaysCount += 1;
    const startStr = String(rawDay.horaInicio || '').trim();
    const endStr = String(rawDay.horaFin || '').trim();

    if (!startStr || !endStr) {
      const msg = `${dayInfo.label}: debes capturar tanto la hora de entrada como la de salida.`;
      errors.push(msg);
      dayErrors[key] = msg;
      continue;
    }

    const startMin = timeToMinutes(startStr);
    const endMin = timeToMinutes(endStr);

    if (startMin === null || endMin === null) {
      const msg = `${dayInfo.label}: las horas deben estar en formato de 24 horas (HH:mm).`;
      errors.push(msg);
      dayErrors[key] = msg;
      continue;
    }

    if (startMin >= endMin) {
      const msg = `${dayInfo.label}: la hora de entrada (${startStr}) debe ser anterior a la hora de salida (${endStr}) dentro del mismo día.`;
      errors.push(msg);
      dayErrors[key] = msg;
      continue;
    }

    normalized[key] = {
      activo: true,
      horaInicio: startStr,
      horaFin: endStr,
    };
  }

  if (requireAtLeastOneActiveDay && activeDaysCount === 0 && errors.length === 0) {
    errors.push('Debes activar al menos un día laboral para el horario del coach.');
  }

  return {
    valid: errors.length === 0,
    errors,
    dayErrors,
    activeDaysCount,
    normalized: errors.length === 0 ? normalized : null,
  };
}

/**
 * Compara dos horarios normalizados para detectar cambios reales.
 */
export function hasScheduleChanged(prevSchedule, nextSchedule) {
  const a = normalizeCoachSchedule(prevSchedule);
  const b = normalizeCoachSchedule(nextSchedule);
  for (const key of WEEK_DAY_KEYS) {
    if (
      a[key].activo !== b[key].activo ||
      a[key].horaInicio !== b[key].horaInicio ||
      a[key].horaFin !== b[key].horaFin
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Copia el horario de un día origen a una lista de días destino.
 */
export function copyDaySchedule(schedule, sourceDayKey, targetDayKeys = []) {
  const next = normalizeCoachSchedule(schedule);
  const source = next[sourceDayKey];
  if (!source) return next;

  for (const targetKey of targetDayKeys) {
    if (!WEEK_DAYS_BY_KEY[targetKey] || targetKey === sourceDayKey) continue;
    next[targetKey] = {
      activo: source.activo,
      horaInicio: source.activo ? source.horaInicio : '',
      horaFin: source.activo ? source.horaFin : '',
    };
  }
  return next;
}

/**
 * Limpia / restablece un día dejándolo en descanso.
 */
export function resetDaySchedule(schedule, dayKey) {
  const next = normalizeCoachSchedule(schedule);
  if (!WEEK_DAYS_BY_KEY[dayKey]) return next;
  next[dayKey] = {
    activo: false,
    horaInicio: '',
    horaFin: '',
  };
  return next;
}

/**
 * Agrupa días consecutivos ÚNICAMENTE cuando comparten exactamente el mismo intervalo
 * (horaInicio y horaFin idénticos) y lista los días de descanso por separado.
 */
export function formatScheduleSummary(schedule) {
  if (!hasConfiguredSchedule(schedule)) {
    return {
      configured: false,
      activeGroups: [],
      restDays: WEEK_DAYS.map((d) => d.label),
      activeDaysCount: 0,
      totalWeeklyMinutes: 0,
    };
  }

  const normalized = normalizeCoachSchedule(schedule);
  const activeGroups = [];
  const restDays = [];
  let activeDaysCount = 0;
  let totalWeeklyMinutes = 0;

  let currentGroup = null;

  for (const day of WEEK_DAYS) {
    const entry = normalized[day.key];
    if (!entry.activo) {
      restDays.push(day.label);
      if (currentGroup) {
        activeGroups.push(currentGroup);
        currentGroup = null;
      }
      continue;
    }

    activeDaysCount += 1;
    const startMin = timeToMinutes(entry.horaInicio) || 0;
    const endMin = timeToMinutes(entry.horaFin) || 0;
    totalWeeklyMinutes += Math.max(0, endMin - startMin);

    if (
      currentGroup &&
      currentGroup.horaInicio === entry.horaInicio &&
      currentGroup.horaFin === entry.horaFin
    ) {
      currentGroup.endDay = day;
      currentGroup.days.push(day);
    } else {
      if (currentGroup) {
        activeGroups.push(currentGroup);
      }
      currentGroup = {
        startDay: day,
        endDay: day,
        days: [day],
        horaInicio: entry.horaInicio,
        horaFin: entry.horaFin,
      };
    }
  }

  if (currentGroup) {
    activeGroups.push(currentGroup);
  }

  const formattedGroups = activeGroups.map((group) => {
    const dayRangeLabel =
      group.days.length === 1
        ? group.startDay.label
        : group.days.length === 2
        ? `${group.startDay.label} y ${group.endDay.label}`
        : `${group.startDay.label} a ${group.endDay.label}`;

    return {
      label: dayRangeLabel,
      horaInicio: group.horaInicio,
      horaFin: group.horaFin,
      rangeText: `${group.horaInicio} – ${group.horaFin}`,
      days: group.days.map((d) => d.key),
    };
  });

  return {
    configured: true,
    activeGroups: formattedGroups,
    restDays,
    activeDaysCount,
    totalWeeklyMinutes,
  };
}

/**
 * Genera opciones de hora en formato 24h (cada 30 minutos por defecto, de 05:00 a 23:30 + 00:00..04:30)
 * para uso opcional en selectores rápidos.
 */
export function generateTimeOptions(stepMinutes = 30) {
  const options = [];
  for (let mins = 0; mins < 24 * 60; mins += stepMinutes) {
    const h = String(Math.floor(mins / 60)).padStart(2, '0');
    const m = String(mins % 60).padStart(2, '0');
    options.push(`${h}:${m}`);
  }
  return options;
}
