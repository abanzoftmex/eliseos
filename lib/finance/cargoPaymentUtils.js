/**
 * Utilidades puras de precisión monetaria, cálculo de saldos y validación
 * para cargos y abonos del portal de atletas de Elíseos.
 */

export const MAX_REPORTABLE_AMOUNT = 1000000;

const STRICT_NUMBER_REGEX = /^-?\d+(\.\d+)?$/;

/**
 * Redondea un monto monetario en centavos evitando errores de punto flotante.
 */
export function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * Convierte un monto a centavos enteros para sumas exactas.
 */
function toCents(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

/**
 * Calcula los totales financieros reales de un cargo.
 * - Los abonos con estado === 'validado' se descuentan de saldoPendiente.
 * - Los abonos con estado === 'pendiente' (en validación) NO se descuentan de
 *   saldoPendiente todavía, pero SÍ se reservan en saldoReportable para impedir
 *   sobre-reportes concurrentes o duplicados.
 */
export function computeCargoFinancials(cargo = {}) {
  const montoOriginalCents = Math.max(0, toCents(cargo?.monto || 0));
  const abonos = Array.isArray(cargo?.abonosReportados) ? cargo.abonosReportados : [];

  let validadoCents = 0;
  let pendienteValidacionCents = 0;

  if (abonos.length > 0) {
    for (const abono of abonos) {
      const amtCents = Math.max(0, toCents(abono?.monto || 0));
      if (abono?.estado === 'validado') {
        validadoCents += amtCents;
      } else if (abono?.estado === 'pendiente') {
        pendienteValidacionCents += amtCents;
      }
    }
  } else {
    validadoCents = Math.max(0, toCents(cargo?.totalValidado ?? cargo?.montoPagado ?? 0));
  }

  const isClosed = Boolean(
    cargo?.isPaid || cargo?.estatus === 'pagado' || cargo?.estatus === 'cancelado'
  );

  const saldoPendienteCents = isClosed
    ? 0
    : Math.max(0, montoOriginalCents - validadoCents);

  const saldoReportableCents = isClosed
    ? 0
    : Math.max(0, montoOriginalCents - validadoCents - pendienteValidacionCents);

  return {
    montoOriginal: montoOriginalCents / 100,
    totalValidado: validadoCents / 100,
    totalPendienteValidacion: pendienteValidacionCents / 100,
    saldoPendiente: saldoPendienteCents / 100,
    saldoReportable: saldoReportableCents / 100,
  };
}

/**
 * Calcula los totales financieros reales de una actividad / clase asignada.
 */
export function computeActivityFinancials(activity = {}) {
  const montoOriginalCents = Math.max(0, toCents(activity?.price ?? activity?.precio ?? 0));
  const abonos = Array.isArray(activity?.abonosReportados) ? activity.abonosReportados : [];

  let validadoCents = 0;
  let pendienteValidacionCents = 0;

  if (abonos.length > 0) {
    for (const abono of abonos) {
      const amtCents = Math.max(0, toCents(abono?.monto ?? abono?.amount ?? 0));
      if (abono?.estado === 'validado') {
        validadoCents += amtCents;
      } else if (abono?.estado === 'pendiente') {
        pendienteValidacionCents += amtCents;
      }
    }
  } else {
    validadoCents = Math.max(0, toCents(activity?.totalValidado || 0));
  }

  const isClosed = Boolean(activity?.isPaid);
  const saldoPendienteCents = isClosed
    ? 0
    : Math.max(0, montoOriginalCents - validadoCents);

  const saldoReportableCents = isClosed
    ? 0
    : Math.max(0, montoOriginalCents - validadoCents - pendienteValidacionCents);

  return {
    montoOriginal: montoOriginalCents / 100,
    totalValidado: validadoCents / 100,
    totalPendienteValidacion: pendienteValidacionCents / 100,
    saldoPendiente: saldoPendienteCents / 100,
    saldoReportable: saldoReportableCents / 100,
  };
}

/**
 * Valida estrictamente el importe enviado para reportar un abono.
 * Nunca muta ni redondea silenciosamente el valor enviado por el cliente.
 */
export function validateReportAmount(rawMonto, saldoReportable = null) {
  if (
    rawMonto === null ||
    rawMonto === undefined ||
    rawMonto === '' ||
    typeof rawMonto === 'boolean' ||
    typeof rawMonto === 'object'
  ) {
    return { valid: false, error: 'El monto debe ser un número válido mayor a cero.' };
  }

  let num;
  if (typeof rawMonto === 'string') {
    const trimmed = rawMonto.trim();
    if (!STRICT_NUMBER_REGEX.test(trimmed)) {
      return { valid: false, error: 'El monto debe ser un valor numérico válido.' };
    }
    num = Number(trimmed);
  } else if (typeof rawMonto === 'number') {
    num = rawMonto;
  } else {
    return { valid: false, error: 'El monto debe ser un valor numérico válido.' };
  }

  if (!Number.isFinite(num) || Number.isNaN(num)) {
    return { valid: false, error: 'El monto ingresado no es un número finito válido.' };
  }

  if (num <= 0) {
    return { valid: false, error: 'El monto debe ser mayor a $0.00.' };
  }

  if (num > MAX_REPORTABLE_AMOUNT) {
    return {
      valid: false,
      error: `El monto excede el límite permitido de $${MAX_REPORTABLE_AMOUNT.toLocaleString('es-MX')}.`,
    };
  }

  // Rechazar más de 2 decimales sin alterar silenciosamente el monto del cliente
  if (Math.abs(num * 100 - Math.round(num * 100)) > 1e-6) {
    return { valid: false, error: 'El monto solo puede incluir hasta 2 decimales.' };
  }

  const exactAmount = roundMoney(num);

  if (saldoReportable !== null && saldoReportable !== undefined) {
    const maxReportable = roundMoney(saldoReportable);
    if (maxReportable <= 0) {
      return {
        valid: false,
        error: 'Este cargo no tiene saldo disponible para reportar.',
      };
    }
    if (exactAmount > maxReportable + 0.0001) {
      return {
        valid: false,
        error: `El monto ($${exactAmount.toFixed(2)}) supera el saldo pendiente reportable ($${maxReportable.toFixed(2)}).`,
      };
    }
  }

  return { valid: true, amount: exactAmount };
}

/**
 * Valida que la URL de evidencia sea una URL http/https válida.
 */
export function isValidEvidenceUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const cargoPaymentUtils = {
  MAX_REPORTABLE_AMOUNT,
  roundMoney,
  computeCargoFinancials,
  computeActivityFinancials,
  validateReportAmount,
  isValidEvidenceUrl,
};

export default cargoPaymentUtils;
