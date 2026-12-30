/**
 * Validación compartida de contraseñas personalizadas para alta de personal.
 * Nunca almacena ni registra el valor de la contraseña.
 */

export const PASSWORD_MIN_LENGTH = 8;

export function getPasswordRequirements(password = '', confirmPassword = null, email = '') {
  const value = String(password || '');
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const hasMinLength = value.length >= PASSWORD_MIN_LENGTH;
  const hasUppercase = /[A-Z]/.test(value);
  const hasLowercase = /[a-z]/.test(value);
  const hasNumber = /[0-9]/.test(value);
  const noEdgeSpaces = value.length === 0 || value === value.trim();
  const notEqualEmail =
    !normalizedEmail || value.trim().toLowerCase() !== normalizedEmail;
  const matchesConfirm =
    confirmPassword === null ? true : value.length > 0 && value === String(confirmPassword || '');

  return {
    hasMinLength,
    hasUppercase,
    hasLowercase,
    hasNumber,
    noEdgeSpaces,
    notEqualEmail,
    matchesConfirm,
  };
}

export function validateCustomPassword(password, confirmPassword = null, email = '') {
  const reqs = getPasswordRequirements(password, confirmPassword, email);
  const errors = [];

  if (!reqs.hasMinLength) {
    errors.push(`La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`);
  }
  if (!reqs.hasUppercase) {
    errors.push('La contraseña debe incluir al menos una letra mayúscula.');
  }
  if (!reqs.hasLowercase) {
    errors.push('La contraseña debe incluir al menos una letra minúscula.');
  }
  if (!reqs.hasNumber) {
    errors.push('La contraseña debe incluir al menos un número.');
  }
  if (!reqs.noEdgeSpaces) {
    errors.push('La contraseña no debe comenzar ni terminar con espacios.');
  }
  if (!reqs.notEqualEmail) {
    errors.push('La contraseña no puede ser igual al correo electrónico.');
  }
  if (confirmPassword !== null && !reqs.matchesConfirm) {
    errors.push('La confirmación de contraseña no coincide.');
  }

  return {
    valid: errors.length === 0,
    errors,
    requirements: reqs,
  };
}
