/**
 * Utilidades para manejo de vigencias de paquetes en Elíseos.
 *
 * Reglas:
 * - Utiliza siempre el campo comercial real `validityDays` del paquete.
 * - Si un paquete no tiene vigencia configurada (`validityDays` nulo/undefined/<=0),
 *   se trata como "Sin vencimiento" (`diasRestantes: null`, `fechaExpiracion: null`)
 *   en lugar de asumir 30 días universales.
 * - Normaliza fechas al calendario en zona horaria `America/Mexico_City` para
 *   evitar diferencias de ±1 día provocadas por desplazamientos UTC.
 */

const MEXICO_TZ = 'America/Mexico_City';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Extrae `{ year, month, day }` (1-indexed month) en zona horaria America/Mexico_City.
 */
function extractMexicoDateParts(input) {
  if (!input) return null;

  // String YYYY-MM-DD puro: interpretar directamente como fecha calendario sin corrimiento UTC
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      return {
        year: Number(dateOnlyMatch[1]),
        month: Number(dateOnlyMatch[2]),
        day: Number(dateOnlyMatch[3]),
      };
    }
  }

  let dateObj;
  if (typeof input?.toDate === 'function') {
    dateObj = input.toDate();
  } else if (input instanceof Date) {
    dateObj = input;
  } else if (typeof input === 'string' || typeof input === 'number') {
    dateObj = new Date(input);
  } else if (typeof input === 'object' && typeof input._seconds === 'number') {
    dateObj = new Date(input._seconds * 1000);
  } else if (typeof input === 'object' && typeof input.seconds === 'number') {
    dateObj = new Date(input.seconds * 1000);
  } else {
    return null;
  }

  if (Number.isNaN(dateObj.getTime())) return null;

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: MEXICO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const formatted = formatter.format(dateObj); // YYYY-MM-DD
  const [year, month, day] = formatted.split('-').map(Number);
  return { year, month, day };
}

function partsToUtcDayMs(parts) {
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

/**
 * Normaliza `validityDays`: número entero positivo o `null` si no tiene vigencia configurada.
 */
export function resolveValidityDays(validityDays) {
  if (validityDays === null || validityDays === undefined || validityDays === '') {
    return null;
  }
  const num = Number(validityDays);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.floor(num);
}

/**
 * Calcula la fecha de expiración exacta de un paquete según `validityDays`.
 * Retorna `null` si el paquete no tiene vigencia configurada o fecha inválida.
 */
export const calcularFechaExpiracion = (fechaAsignacion, validityDays = null) => {
  const days = resolveValidityDays(validityDays);
  if (days === null) return null;

  const parts = extractMexicoDateParts(fechaAsignacion);
  if (!parts) return null;

  // Construir al mediodía UTC del día calendario resultante para que nunca cambie de día al formatear en MX
  const expUtcMidday = Date.UTC(parts.year, parts.month - 1, parts.day + days, 18, 0, 0);
  return new Date(expUtcMidday);
};

/**
 * Calcula los días restantes calendario de un paquete en zona horaria America/Mexico_City.
 * Retorna `null` si el paquete no tiene vigencia configurada (`validityDays` ausente/nulo).
 */
export const calcularDiasRestantes = (fechaAsignacion, validityDays = null, now = new Date()) => {
  const days = resolveValidityDays(validityDays);
  if (days === null) return null;

  const startParts = extractMexicoDateParts(fechaAsignacion);
  if (!startParts) return 0;

  const nowParts = extractMexicoDateParts(now);
  if (!nowParts) return 0;

  const startDayMs = partsToUtcDayMs(startParts);
  const nowDayMs = partsToUtcDayMs(nowParts);
  const diasTranscurridos = Math.round((nowDayMs - startDayMs) / MS_PER_DAY);

  return days - diasTranscurridos;
};

/**
 * Determina si un paquete está expirado considerando estado explícito y vigencia real.
 */
export const isPaqueteExpirado = (
  fechaAsignacion,
  validityDays = null,
  status = null,
  activo = null,
  now = new Date()
) => {
  if (status === 'expired' || status === 'cancelled' || activo === false) {
    return true;
  }
  const dias = calcularDiasRestantes(fechaAsignacion, validityDays, now);
  if (dias === null) return false;
  return dias <= 0;
};

/**
 * Determina si un paquete está activo de forma unificada en Dashboard, Perfil,
 * Productos y Estado de Cuenta.
 */
export const isPaqueteActivo = (pkg, now = new Date()) => {
  if (!pkg) return false;
  return !isPaqueteExpirado(
    pkg.fechaAsignacion,
    pkg.validityDays ?? null,
    pkg.status ?? null,
    pkg.activo ?? null,
    now
  );
};

/**
 * Formatea los días restantes para mostrar en UI.
 */
export const formatearDiasRestantes = (diasRestantes) => {
  if (diasRestantes === null || diasRestantes === undefined) {
    return {
      texto: 'Sin vencimiento',
      clase: 'text-emerald-600 bg-emerald-50 border-emerald-200',
      icono: '✓',
    };
  }
  if (diasRestantes <= 0) {
    return {
      texto: 'Expirado',
      clase: 'text-red-600 bg-red-50 border-red-200',
      icono: '⚠️',
    };
  }
  if (diasRestantes <= 7) {
    return {
      texto: `${diasRestantes} ${diasRestantes === 1 ? 'día' : 'días'}`,
      clase: 'text-orange-600 bg-orange-50 border-orange-200',
      icono: '⏰',
    };
  }
  return {
    texto: `${diasRestantes} días`,
    clase: 'text-emerald-600 bg-emerald-50 border-emerald-200',
    icono: '✓',
  };
};
