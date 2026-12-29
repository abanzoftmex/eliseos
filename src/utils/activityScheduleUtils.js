/**
 * Utilidades compartidas de fechas, horarios y estados de actividades
 * para el Portal de Atletas de Elíseos (zona horaria America/Mexico_City).
 */

const MEXICO_TZ = 'America/Mexico_City';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Devuelve la fecha calendario actual YYYY-MM-DD en America/Mexico_City.
 */
export function getMexicoTodayStr(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: MEXICO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Devuelve la hora actual HH:MM (24h) en America/Mexico_City.
 */
export function getMexicoNowTimeStr(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: MEXICO_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hour = parts.find((p) => p.type === 'hour')?.value || '00';
  const minute = parts.find((p) => p.type === 'minute')?.value || '00';
  return `${hour === '24' ? '00' : hour}:${minute}`;
}

/**
 * Valida que una cadena sea una fecha calendario real YYYY-MM-DD.
 */
export function isValidDateStr(dateStr) {
  if (typeof dateStr !== 'string' || !ISO_DATE_RE.test(dateStr.trim())) {
    return false;
  }
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Convierte cualquier valor de fecha (Timestamp, Date, ISO o YYYY-MM-DD)
 * a cadena YYYY-MM-DD en zona horaria America/Mexico_City.
 */
export function toMexicoDateStr(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (ISO_DATE_RE.test(trimmed)) return trimmed;
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return getMexicoTodayStr(d);
    return null;
  }
  if (typeof val?.toDate === 'function') {
    const d = val.toDate();
    return Number.isNaN(d.getTime()) ? null : getMexicoTodayStr(d);
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : getMexicoTodayStr(val);
  }
  return null;
}

/**
 * Obtiene la fecha calendario real de la sesión (YYYY-MM-DD).
 * Prioriza la fecha programada de la sesión sobre la fecha de creación/reserva.
 */
export function getActivityDateStr(activity) {
  if (!activity) return null;
  const cd = activity.classData;
  const candidates = [
    activity.fechaAsignacionString,
    activity.fechaEvaluacion,
    cd?.fechaEspecifica,
    activity.fechaAsignacion,
  ];
  for (const c of candidates) {
    const parsed = toMexicoDateStr(c);
    if (parsed) return parsed;
  }
  return null;
}

/**
 * Obtiene la hora real HH:MM de la sesión (buscando por fecha exacta en clases específicas).
 */
export function getActivityTime(activity) {
  if (!activity) return null;
  const cd = activity.classData;
  if (!cd) return activity.hora || null;

  const dateStr = getActivityDateStr(activity);

  if (cd.modoProgramacion === 'especifica' || Array.isArray(cd.fechasEspecificas)) {
    if (Array.isArray(cd.fechasEspecificas) && cd.fechasEspecificas.length > 0) {
      if (dateStr) {
        const match = cd.fechasEspecificas.find((f) => f?.fecha === dateStr);
        if (match?.hora) return match.hora;
      }
      if (cd.horaEspecifica) return cd.horaEspecifica;
      if (cd.fechasEspecificas[0]?.hora) return cd.fechasEspecificas[0].hora;
    }
    return cd.horaEspecifica || cd.horaInicio || null;
  }

  return cd.horaInicio || cd.horaEspecifica || null;
}

/**
 * Formatea una fecha YYYY-MM-DD de forma segura sin corrimiento UTC.
 */
export function formatActivityDate(dateStr, options = { year: 'numeric', month: 'long', day: 'numeric' }) {
  if (!dateStr) return 'Fecha no disponible';
  const normalized = toMexicoDateStr(dateStr);
  if (!normalized) return 'Fecha no disponible';
  const dt = new Date(`${normalized}T12:00:00-06:00`);
  if (Number.isNaN(dt.getTime())) return 'Fecha no disponible';
  return dt.toLocaleDateString('es-MX', options);
}

/**
 * Determina si una fecha YYYY-MM-DD es anterior al día actual en México.
 */
export function isPastDateStr(dateStr, now = new Date()) {
  if (!isValidDateStr(dateStr)) return false;
  return dateStr.trim() < getMexicoTodayStr(now);
}

/**
 * Determina si una clase específica en una fecha dada ya comenzó/pasó.
 */
export function isClassSlotInPast(dateStr, horaStr = null, now = new Date()) {
  if (!isValidDateStr(dateStr)) return false;
  const todayStr = getMexicoTodayStr(now);
  if (dateStr < todayStr) return true;
  if (dateStr > todayStr) return false;
  if (!horaStr || !/^\d{1,2}:\d{2}$/.test(String(horaStr).trim())) return false;
  const [h, m] = String(horaStr).trim().split(':').map(Number);
  const slotStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return getMexicoNowTimeStr(now) >= slotStr;
}

/**
 * Determina si una sesión asignada ya concluyó (fecha pasada o misma fecha tras hora fin).
 */
export function isActivitySessionPast(activity, now = new Date()) {
  const dateStr = getActivityDateStr(activity);
  if (!dateStr) return false;
  const todayStr = getMexicoTodayStr(now);
  if (dateStr < todayStr) return true;
  if (dateStr > todayStr) return false;

  const hora = getActivityTime(activity);
  if (!hora || !/^\d{1,2}:\d{2}$/.test(String(hora).trim())) return false;
  const duracion = Number(activity?.classData?.duracion || 60);
  const [h, m] = String(hora).trim().split(':').map(Number);
  const endMin = h * 60 + m + duracion;
  const endH = Math.floor(endMin / 60);
  const endM = endMin % 60;
  const endStr = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
  return getMexicoNowTimeStr(now) >= endStr;
}

/**
 * Semántica unificada de estados de actividades existentes en Firestore
 * (`activa`, `asistida`, `completada`, `cancelada`, `no_asistio`).
 */
export function getActivityDisplayStatus(activity, now = new Date()) {
  const estado = String(activity?.estado || 'activa').toLowerCase();

  if (estado === 'asistida' || estado === 'completada') {
    return { key: 'completada', label: 'Asistida', tone: 'success' };
  }
  if (estado === 'cancelada') {
    return { key: 'cancelada', label: 'Cancelada', tone: 'danger' };
  }
  if (estado === 'no_asistio') {
    return { key: 'no_asistio', label: 'No asistida', tone: 'danger' };
  }

  // estado === 'activa' (o legado sin estado explícito)
  if (isActivitySessionPast(activity, now)) {
    return { key: 'finalizada', label: 'Finalizada', tone: 'neutral' };
  }
  return { key: 'programada', label: 'Programada', tone: 'primary' };
}

/**
 * Determina si una actividad está vigente para aparecer en "Próximas Sesiones".
 */
export function isActivityUpcomingActive(activity, now = new Date()) {
  const estado = String(activity?.estado || 'activa').toLowerCase();
  if (estado !== 'activa') return false;
  const dateStr = getActivityDateStr(activity);
  if (!dateStr) return false;
  return !isActivitySessionPast(activity, now);
}

const activityScheduleUtils = {
  getMexicoTodayStr,
  getMexicoNowTimeStr,
  isValidDateStr,
  toMexicoDateStr,
  getActivityDateStr,
  getActivityTime,
  formatActivityDate,
  isPastDateStr,
  isClassSlotInPast,
  isActivitySessionPast,
  getActivityDisplayStatus,
  isActivityUpcomingActive,
};

export default activityScheduleUtils;
