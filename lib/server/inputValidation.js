/**
 * Helpers compartidos de validación de entrada, sanitización y allowlists
 * para prevenir IDOR, Path Injection y Mass Assignment en APIs de Elíseos.
 * Módulo ESM puro sin dependencias de Firebase.
 */

const CONTROL_CHARS_REGEX = /[\u0000-\u001f\u007f]/;

/**
 * Valida que un identificador de documento Firestore sea seguro:
 * - string no vacío (1..128 chars)
 * - sin separadores de ruta (`/`, `\`), traversal (`..`) ni caracteres de control.
 */
export function isSafeDocId(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 128) return false;
  if (trimmed === '.' || trimmed === '..') return false;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) {
    return false;
  }
  if (CONTROL_CHARS_REGEX.test(trimmed)) return false;
  return true;
}

/**
 * Construye un nuevo objeto copiando exclusivamente las llaves permitidas
 * presentes en `source` (cuyo valor no sea `undefined`).
 */
export function pickAllowedFields(source, allowedKeys = []) {
  const result = {};
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return result;
  }
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result;
}

/**
 * Devuelve la lista de llaves prohibidas presentes en `source`.
 */
export function findForbiddenFields(source, forbiddenKeys = []) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return [];
  }
  const found = [];
  for (const key of forbiddenKeys) {
    if (Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined) {
      found.push(key);
    }
  }
  return found;
}

/**
 * Sanitiza un valor a string recortado con longitud máxima acotada.
 */
export function sanitizeString(value, maxLength = 500) {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, maxLength);
}
