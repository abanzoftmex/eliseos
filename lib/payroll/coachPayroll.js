/**
 * Lógica de dominio y cálculo de Tarifario y Nómina de Coaches.
 * Módulo puro compartido entre frontend y backend (sin Firebase ni DOM).
 * Reutiliza la definición y validación de horarios laborales de `coachSchedule.js`.
 */

import {
  WEEK_DAYS,
  WEEK_DAY_KEYS,
  isCoachEmployee,
  validateCoachSchedule,
  hasConfiguredSchedule,
  normalizeCoachSchedule,
  timeToMinutes,
} from '../schedules/coachSchedule.js';

export { WEEK_DAYS, WEEK_DAY_KEYS, isCoachEmployee };

const DATE_ISO_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONTH_NAMES_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/**
 * Redondeo monetario seguro a 2 decimales.
 */
export function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * Redondeo de horas a 2 decimales.
 */
export function roundHours(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * Formatea un importe en moneda MXN.
 */
export function formatCurrencyMXN(value) {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

/**
 * Formatea horas evitando decimales innecesarios cuando es entero (ej. 40 o 37.5).
 */
export function formatHours(value) {
  const num = roundHours(value);
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Valida y descompone una cadena YYYY-MM-DD usando UTC para evitar desfases de zona horaria.
 */
function parseIsoDateUTC(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  const match = DATE_ISO_REGEX.exec(trimmed);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt;
}

function formatUtcToIsoDate(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidIsoDate(dateStr) {
  return parseIsoDateUTC(dateStr) !== null;
}

/**
 * Extrae YYYY-MM-DD de un timestamp ISO o cadena de fecha.
 */
function extractIsoDate(value) {
  if (!value) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (DATE_ISO_REGEX.test(trimmed)) return trimmed;
    const prefix = trimmed.slice(0, 10);
    if (DATE_ISO_REGEX.test(prefix) && isValidIsoDate(prefix)) return prefix;
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return formatUtcToIsoDate(parsed);
    }
    return '';
  }
  if (typeof value?.toDate === 'function') {
    const parsed = value.toDate();
    if (!Number.isNaN(parsed.getTime())) {
      return formatUtcToIsoDate(parsed);
    }
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatUtcToIsoDate(value);
  }
  return '';
}

/**
 * Retorna un objeto `horasPorDia` inicializado en 0 para los 7 días.
 */
export function createEmptyHoursByDay() {
  const map = {};
  for (const key of WEEK_DAY_KEYS) {
    map[key] = 0;
  }
  return map;
}

/**
 * Etiqueta legible del periodo semanal (ej. "21 al 27 de diciembre de 2026").
 */
export function formatPeriodLabel(periodoInicio, periodoFin) {
  const startDt = parseIsoDateUTC(periodoInicio);
  const endDt = parseIsoDateUTC(periodoFin);
  if (!startDt || !endDt) return `${periodoInicio || ''} – ${periodoFin || ''}`;

  const sDay = startDt.getUTCDate();
  const sMonth = MONTH_NAMES_ES[startDt.getUTCMonth()];
  const sYear = startDt.getUTCFullYear();
  const eDay = endDt.getUTCDate();
  const eMonth = MONTH_NAMES_ES[endDt.getUTCMonth()];
  const eYear = endDt.getUTCFullYear();

  if (sYear === eYear && startDt.getUTCMonth() === endDt.getUTCMonth()) {
    return `${sDay} al ${eDay} de ${eMonth} de ${eYear}`;
  }
  if (sYear === eYear) {
    return `${sDay} de ${sMonth} al ${eDay} de ${eMonth} de ${eYear}`;
  }
  return `${sDay} de ${sMonth} de ${sYear} al ${eDay} de ${eMonth} de ${eYear}`;
}

/**
 * Calcula el rango semanal Lunes–Domingo que contiene a `dateInput`.
 */
export function getWeekRangeFromDate(dateInput) {
  let dt = null;
  if (typeof dateInput === 'string' && DATE_ISO_REGEX.test(dateInput.trim())) {
    dt = parseIsoDateUTC(dateInput.trim());
  } else if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    dt = new Date(
      Date.UTC(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate())
    );
  } else {
    const now = new Date();
    dt = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }

  if (!dt) {
    const now = new Date();
    dt = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }

  // getUTCDay(): 0=Domingo, 1=Lunes ... 6=Sábado
  const dow = dt.getUTCDay();
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(dt.getTime());
  monday.setUTCDate(monday.getUTCDate() + diffToMonday);

  const days = WEEK_DAYS.map((dayInfo, idx) => {
    const dayDt = new Date(monday.getTime());
    dayDt.setUTCDate(monday.getUTCDate() + idx);
    return {
      ...dayInfo,
      date: formatUtcToIsoDate(dayDt),
    };
  });

  const periodoInicio = days[0].date;
  const periodoFin = days[6].date;

  return {
    periodoInicio,
    periodoFin,
    days,
    periodoLabel: formatPeriodLabel(periodoInicio, periodoFin),
  };
}

/**
 * Desplaza una fecha ISO por N días (negativo o positivo).
 */
export function shiftIsoDate(dateStr, offsetDays) {
  const dt = parseIsoDateUTC(dateStr);
  if (!dt) return '';
  dt.setUTCDate(dt.getUTCDate() + Number(offsetDays || 0));
  return formatUtcToIsoDate(dt);
}

/**
 * Valida que [periodoInicio, periodoFin] sea una semana exacta Lunes a Domingo (7 días).
 */
export function isValidWeeklyRange(periodoInicio, periodoFin) {
  const startDt = parseIsoDateUTC(periodoInicio);
  const endDt = parseIsoDateUTC(periodoFin);
  if (!startDt || !endDt) {
    return { valid: false, error: 'Las fechas del periodo deben tener formato YYYY-MM-DD.' };
  }
  const diffMs = endDt.getTime() - startDt.getTime();
  const diffDays = Math.round(diffMs / (24 * 60 * 60 * 1000));
  if (diffDays !== 6) {
    return { valid: false, error: 'El periodo de nómina debe cubrir exactamente 7 días (Lunes a Domingo).' };
  }
  if (startDt.getUTCDay() !== 1) {
    return { valid: false, error: 'El periodo semanal debe iniciar en lunes.' };
  }
  return { valid: true, error: null };
}

/**
 * Calcula las horas por día y el total semanal a partir de un horario habitual de 7 días.
 * Nunca inventa horas si falta horario o si está incompleto/inválido.
 */
export function calculateScheduleHours(schedule) {
  const emptyHours = createEmptyHoursByDay();

  if (!schedule || typeof schedule !== 'object') {
    return {
      status: 'pending_schedule',
      horasPorDia: emptyHours,
      totalHoras: 0,
      errors: ['El coach no tiene horario laboral configurado.'],
    };
  }

  const validation = validateCoachSchedule(schedule);
  if (!validation.valid) {
    return {
      status: 'invalid_schedule',
      horasPorDia: emptyHours,
      totalHoras: 0,
      errors: validation.errors,
      dayErrors: validation.dayErrors,
    };
  }

  if (!hasConfiguredSchedule(validation.normalized)) {
    return {
      status: 'pending_schedule',
      horasPorDia: emptyHours,
      totalHoras: 0,
      errors: ['El coach no tiene días laborales activos configurados.'],
    };
  }

  const horasPorDia = {};
  let totalMinutes = 0;

  for (const key of WEEK_DAY_KEYS) {
    const day = validation.normalized[key];
    if (!day.activo) {
      horasPorDia[key] = 0;
      continue;
    }
    const startMin = timeToMinutes(day.horaInicio);
    const endMin = timeToMinutes(day.horaFin);
    const durationMin = Math.max(0, endMin - startMin);
    horasPorDia[key] = roundHours(durationMin / 60);
    totalMinutes += durationMin;
  }

  return {
    status: 'ok',
    horasPorDia,
    totalHoras: roundHours(totalMinutes / 60),
    horarioNormalizado: validation.normalized,
    errors: [],
  };
}

/**
 * Valida la entrada para crear o modificar la tarifa por hora de un coach.
 */
export function validateCoachRateInput({ tarifaPorHora, fechaInicioVigencia, moneda = 'MXN', motivo = '' } = {}) {
  const errors = [];

  if (tarifaPorHora === '' || tarifaPorHora === null || tarifaPorHora === undefined) {
    errors.push('La tarifa por hora es requerida.');
  } else if (typeof tarifaPorHora === 'boolean') {
    errors.push('La tarifa por hora debe ser un número válido.');
  } else {
    const numeric = Number(tarifaPorHora);
    if (!Number.isFinite(numeric)) {
      errors.push('La tarifa por hora debe ser un número válido.');
    } else if (numeric < 0) {
      errors.push('La tarifa por hora no puede ser negativa.');
    }
  }

  const cleanDate = String(fechaInicioVigencia || '').trim();
  if (!cleanDate || !isValidIsoDate(cleanDate)) {
    errors.push('La fecha de inicio de vigencia es requerida y debe tener formato YYYY-MM-DD.');
  }

  const cleanCurrency = String(moneda || 'MXN').trim().toUpperCase();
  if (cleanCurrency !== 'MXN') {
    errors.push('Solo se admite la moneda MXN en esta versión.');
  }

  if (errors.length > 0) {
    return { valid: false, errors, normalized: null };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      tarifaPorHora: roundMoney(Number(tarifaPorHora)),
      fechaInicioVigencia: cleanDate,
      moneda: 'MXN',
      motivo: String(motivo || '').trim().slice(0, 300),
    },
  };
}

/**
 * Normaliza y ordena el historial de tarifas ascendentemente por (fechaInicioVigencia, createdAt).
 */
export function normalizeRateTimeline(rateHistory = [], currentRateDoc = null) {
  const entries = [];

  if (Array.isArray(rateHistory)) {
    for (const item of rateHistory) {
      if (!item || typeof item !== 'object') continue;
      const numericRate = Number(item.tarifaPorHora);
      const effDate = extractIsoDate(item.fechaInicioVigencia);
      if (!Number.isFinite(numericRate) || numericRate < 0 || !effDate) continue;
      entries.push({
        tarifaPorHora: roundMoney(numericRate),
        moneda: String(item.moneda || 'MXN').toUpperCase(),
        fechaInicioVigencia: effDate,
        createdAt: String(item.createdAt || ''),
        updatedBy: item.updatedBy || '',
        updatedByName: item.updatedByName || item.updatedByEmail || '',
      });
    }
  }

  if (entries.length === 0 && currentRateDoc && typeof currentRateDoc === 'object') {
    const numericRate = Number(currentRateDoc.tarifaPorHora);
    const effDate = extractIsoDate(currentRateDoc.fechaInicioVigencia);
    if (Number.isFinite(numericRate) && numericRate >= 0 && effDate) {
      entries.push({
        tarifaPorHora: roundMoney(numericRate),
        moneda: String(currentRateDoc.moneda || 'MXN').toUpperCase(),
        fechaInicioVigencia: effDate,
        createdAt: String(currentRateDoc.updatedAt || currentRateDoc.createdAt || ''),
        updatedBy: currentRateDoc.updatedBy || '',
        updatedByName: currentRateDoc.updatedByName || currentRateDoc.updatedByEmail || '',
      });
    }
  }

  entries.sort((a, b) => {
    const dateCmp = a.fechaInicioVigencia.localeCompare(b.fechaInicioVigencia);
    if (dateCmp !== 0) return dateCmp;
    return a.createdAt.localeCompare(b.createdAt);
  });

  return entries;
}

/**
 * Resuelve la tarifa vigente para una fecha específica YYYY-MM-DD.
 * Nunca aplica una tarifa futura a una fecha anterior.
 */
export function resolveEffectiveRateForDate(rateHistory = [], currentRateDoc = null, dateStr) {
  const timeline = normalizeRateTimeline(rateHistory, currentRateDoc);

  if (timeline.length === 0) {
    return {
      status: 'pending_rate',
      rate: null,
      earliestDate: null,
    };
  }

  let effective = null;
  for (const entry of timeline) {
    if (entry.fechaInicioVigencia <= dateStr) {
      effective = entry;
    }
  }

  if (!effective) {
    return {
      status: 'no_historical_rate',
      rate: null,
      earliestDate: timeline[0].fechaInicioVigencia,
    };
  }

  return {
    status: 'ok',
    rate: effective,
    earliestDate: timeline[0].fechaInicioVigencia,
  };
}

/**
 * Resuelve el horario laboral vigente para cada día de una semana [periodoInicio, periodoFin].
 * Respeta `horarioHistorial` para no recalcular periodos históricos con cambios posteriores.
 */
export function resolveEffectiveScheduleForPeriod(
  scheduleHistory = [],
  currentSchedule = null,
  horarioMeta = null,
  periodoInicio,
  periodoFin
) {
  const entries = [];

  if (Array.isArray(scheduleHistory)) {
    for (const item of scheduleHistory) {
      if (!item || typeof item !== 'object' || !item.newSchedule) continue;
      const entryDate = extractIsoDate(item.timestamp);
      entries.push({
        timestamp: String(item.timestamp || ''),
        entryDate,
        schedule: item.newSchedule,
      });
    }
  }

  if (entries.length === 0 && currentSchedule && typeof currentSchedule === 'object') {
    const fallbackDate =
      extractIsoDate(horarioMeta?.createdAt) || extractIsoDate(horarioMeta?.updatedAt) || '';
    entries.push({
      timestamp: String(horarioMeta?.createdAt || horarioMeta?.updatedAt || ''),
      entryDate: fallbackDate,
      schedule: currentSchedule,
    });
  }

  if (entries.length === 0) {
    return {
      status: 'pending_schedule',
      scheduleByDayDate: {},
      snapshotSchedule: null,
      earliestDate: null,
      errors: ['El coach no tiene horario laboral configurado.'],
    };
  }

  entries.sort((a, b) => {
    const dateCmp = (a.entryDate || '').localeCompare(b.entryDate || '');
    if (dateCmp !== 0) return dateCmp;
    return a.timestamp.localeCompare(b.timestamp);
  });

  const datedEntries = entries.filter((e) => Boolean(e.entryDate));
  const earliestDate = datedEntries.length > 0 ? datedEntries[0].entryDate : null;

  // Si todos los registros de horario son posteriores al cierre de la semana solicitada,
  // no hay historial suficiente para reconstruir esa semana pasada sin inventar datos.
  if (earliestDate && periodoFin < earliestDate) {
    return {
      status: 'no_historical_schedule',
      scheduleByDayDate: {},
      snapshotSchedule: null,
      earliestDate,
      errors: [
        `No existe historial de horario anterior al ${earliestDate} para calcular este periodo con precisión.`,
      ],
    };
  }

  const week = getWeekRangeFromDate(periodoInicio);
  const scheduleByDay = {};
  const snapshotSchedule = {};

  for (const day of week.days) {
    let chosen = null;
    for (const entry of entries) {
      if (!entry.entryDate || entry.entryDate <= day.date) {
        chosen = entry;
      }
    }

    // Si la primera configuración se creó dentro de la misma semana consultada,
    // se permite aplicar esa configuración inicial a los días previos de esa semana vigente.
    if (!chosen && earliestDate && periodoInicio <= earliestDate && earliestDate <= periodoFin) {
      chosen = entries[0];
    }

    if (!chosen || !chosen.schedule) {
      return {
        status: 'no_historical_schedule',
        scheduleByDayDate: {},
        snapshotSchedule: null,
        earliestDate,
        errors: [
          `No existe historial de horario suficiente para el día ${day.label} (${day.date}).`,
        ],
      };
    }

    const validation = validateCoachSchedule(chosen.schedule);
    if (!validation.valid) {
      return {
        status: 'invalid_schedule',
        scheduleByDayDate: {},
        snapshotSchedule: null,
        earliestDate,
        errors: validation.errors,
        dayErrors: validation.dayErrors,
      };
    }

    const dayConfig = validation.normalized[day.key];
    scheduleByDay[day.key] = {
      ...dayConfig,
      date: day.date,
    };
    snapshotSchedule[day.key] = dayConfig;
  }

  if (!hasConfiguredSchedule(snapshotSchedule)) {
    return {
      status: 'pending_schedule',
      scheduleByDayDate: {},
      snapshotSchedule: null,
      earliestDate,
      errors: ['El coach no tiene días laborales activos configurados para este periodo.'],
    };
  }

  return {
    status: 'ok',
    scheduleByDay,
    snapshotSchedule,
    earliestDate,
    errors: [],
  };
}

/**
 * Calcula la nómina individual de un coach para un periodo semanal [periodoInicio, periodoFin].
 */
export function calculateCoachPayrollForPeriod({
  coach,
  rateDoc = null,
  rateHistory = [],
  scheduleHistory = [],
  periodoInicio,
  periodoFin,
}) {
  const nombreCoachSnapshot = [
    coach?.nombre,
    coach?.apellidoPaterno,
    coach?.apellidoMaterno,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const baseInfo = {
    directorioId: coach?.id || '',
    nombreCoachSnapshot: nombreCoachSnapshot || coach?.email || 'Coach',
    puestoSnapshot: coach?.puesto || coach?.ocupacion || 'Coach',
    especialidadSnapshot: coach?.especialidad || '',
    foto: coach?.foto || '',
  };

  const rangeCheck = isValidWeeklyRange(periodoInicio, periodoFin);
  if (!rangeCheck.valid) {
    return {
      ...baseInfo,
      calculable: false,
      codigoMotivo: 'invalid_period',
      motivo: rangeCheck.error,
    };
  }

  // 1. Resolver horario laboral histórico/vigente para la semana
  const resolvedSchedule = resolveEffectiveScheduleForPeriod(
    scheduleHistory,
    coach?.horarioLaboral || null,
    coach?.horarioMeta || null,
    periodoInicio,
    periodoFin
  );

  if (resolvedSchedule.status !== 'ok') {
    return {
      ...baseInfo,
      calculable: false,
      codigoMotivo: resolvedSchedule.status,
      motivo: resolvedSchedule.errors[0] || 'Horario no disponible para calcular este periodo.',
      earliestDate: resolvedSchedule.earliestDate || null,
    };
  }

  // 2. Calcular horas e importe día por día usando la tarifa vigente de cada día
  const week = getWeekRangeFromDate(periodoInicio);
  const horasPorDia = {};
  const tarifasPorDia = {};
  const importesPorDia = {};
  const desgloseDiario = [];
  const distinctRates = new Set();

  let totalMinutes = 0;
  let totalImporte = 0;

  for (const day of week.days) {
    const dayCfg = resolvedSchedule.scheduleByDay[day.key];
    if (!dayCfg || !dayCfg.activo) {
      horasPorDia[day.key] = 0;
      tarifasPorDia[day.key] = null;
      importesPorDia[day.key] = 0;
      desgloseDiario.push({
        dayKey: day.key,
        label: day.label,
        date: day.date,
        activo: false,
        horaInicio: '',
        horaFin: '',
        horas: 0,
        tarifaPorHora: null,
        importe: 0,
      });
      continue;
    }

    const startMin = timeToMinutes(dayCfg.horaInicio);
    const endMin = timeToMinutes(dayCfg.horaFin);
    const durationMin = Math.max(0, endMin - startMin);
    const dayHours = roundHours(durationMin / 60);

    const rateRes = resolveEffectiveRateForDate(rateHistory, rateDoc, day.date);
    if (rateRes.status !== 'ok') {
      const msg =
        rateRes.status === 'no_historical_rate'
          ? `No existe tarifa vigente al ${day.date} (tarifa más antigua inicia el ${rateRes.earliestDate}).`
          : 'El coach aún no tiene tarifa por hora configurada.';
      return {
        ...baseInfo,
        calculable: false,
        codigoMotivo: rateRes.status,
        motivo: msg,
        earliestDate: rateRes.earliestDate || null,
        horasPorDia: calculateScheduleHours(resolvedSchedule.snapshotSchedule).horasPorDia,
        totalHorasEstimadas: calculateScheduleHours(resolvedSchedule.snapshotSchedule).totalHoras,
      };
    }

    const dayRate = rateRes.rate.tarifaPorHora;
    const dayAmount = roundMoney(dayHours * dayRate);

    distinctRates.add(dayRate);
    horasPorDia[day.key] = dayHours;
    tarifasPorDia[day.key] = dayRate;
    importesPorDia[day.key] = dayAmount;
    totalMinutes += durationMin;
    totalImporte += dayAmount;

    desgloseDiario.push({
      dayKey: day.key,
      label: day.label,
      date: day.date,
      activo: true,
      horaInicio: dayCfg.horaInicio,
      horaFin: dayCfg.horaFin,
      horas: dayHours,
      tarifaPorHora: dayRate,
      importe: dayAmount,
    });
  }

  const totalHoras = roundHours(totalMinutes / 60);
  const importeSnapshot = roundMoney(totalImporte);
  const tarifaMixta = distinctRates.size > 1;
  const tarifaPorHoraSnapshot =
    distinctRates.size === 1
      ? Array.from(distinctRates)[0]
      : totalHoras > 0
      ? roundMoney(importeSnapshot / totalHoras)
      : 0;

  return {
    ...baseInfo,
    calculable: true,
    estadoCoach: 'calculado',
    horarioSnapshot: normalizeCoachSchedule(resolvedSchedule.snapshotSchedule),
    horasPorDia,
    tarifasPorDia,
    importesPorDia,
    desgloseDiario,
    totalHoras,
    tarifaPorHoraSnapshot,
    tarifaMixta,
    importeSnapshot,
    moneda: 'MXN',
  };
}

/**
 * Calcula la nómina semanal completa de todos los coaches activos proporcionados.
 */
export function calculateWeeklyPayroll({ coachesData = [], periodoInicio, periodoFin }) {
  const rangeCheck = isValidWeeklyRange(periodoInicio, periodoFin);
  if (!rangeCheck.valid) {
    return {
      valid: false,
      error: rangeCheck.error,
      periodoInicio,
      periodoFin,
      periodoLabel: formatPeriodLabel(periodoInicio, periodoFin),
      detalles: [],
      pendientes: [],
      totalHoras: 0,
      totalNomina: 0,
      coachesIncluidos: 0,
      coachesPendientes: 0,
      hasPendingCoaches: false,
      moneda: 'MXN',
    };
  }

  const detalles = [];
  const pendientes = [];
  let sumHoras = 0;
  let sumImporte = 0;

  for (const item of coachesData) {
    const coach = item.coach || item;
    const result = calculateCoachPayrollForPeriod({
      coach,
      rateDoc: item.rateDoc || null,
      rateHistory: item.rateHistory || [],
      scheduleHistory: item.scheduleHistory || [],
      periodoInicio,
      periodoFin,
    });

    if (result.calculable) {
      detalles.push(result);
      sumHoras += result.totalHoras;
      sumImporte += result.importeSnapshot;
    } else {
      pendientes.push(result);
    }
  }

  detalles.sort((a, b) => a.nombreCoachSnapshot.localeCompare(b.nombreCoachSnapshot));
  pendientes.sort((a, b) => a.nombreCoachSnapshot.localeCompare(b.nombreCoachSnapshot));

  return {
    valid: true,
    error: null,
    periodoInicio,
    periodoFin,
    periodoLabel: formatPeriodLabel(periodoInicio, periodoFin),
    detalles,
    pendientes,
    totalHoras: roundHours(sumHoras),
    totalNomina: roundMoney(sumImporte),
    coachesIncluidos: detalles.length,
    coachesPendientes: pendientes.length,
    hasPendingCoaches: pendientes.length > 0,
    moneda: 'MXN',
  };
}
