/**
 * Helpers server-only (Firebase Admin SDK) compartidos por las APIs administrativas de Ola 2B.
 * Nunca debe importarse desde componentes del navegador.
 */

import { isSafeDocId } from './inputValidation.js';

export const ALLOWED_USER_TYPES = new Set(['cliente', 'atleta']);
export const ALLOWED_MEMBER_COLLECTIONS = new Set(['clientes', 'atletas']);

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.extra = extra;
  }
}

/**
 * Convierte recursivamente Timestamps de Firestore, Dates y objetos anidados
 * en valores serializables para respuestas JSON.
 */
export function serializeFirestoreValue(val) {
  if (val === null || val === undefined) return val;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object' && typeof val._seconds === 'number' && Object.keys(val).length <= 2) {
    return new Date(val._seconds * 1000).toISOString();
  }
  if (Array.isArray(val)) return val.map(serializeFirestoreValue);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

/**
 * Resuelve un miembro en `clientes/{userId}` o `atletas/{userId}` mediante Admin SDK.
 */
export async function resolveMemberAdmin(userId, dbSvc) {
  if (!isSafeDocId(userId)) return null;
  const cleanId = userId.trim();

  const clienteRef = dbSvc.collection('clientes').doc(cleanId);
  const clienteSnap = await clienteRef.get();
  if (clienteSnap.exists) {
    return {
      userId: cleanId,
      userType: 'cliente',
      collectionName: 'clientes',
      data: clienteSnap.data() || {},
      ref: clienteRef,
    };
  }

  const atletaRef = dbSvc.collection('atletas').doc(cleanId);
  const atletaSnap = await atletaRef.get();
  if (atletaSnap.exists) {
    return {
      userId: cleanId,
      userType: 'atleta',
      collectionName: 'atletas',
      data: atletaSnap.data() || {},
      ref: atletaRef,
    };
  }

  return null;
}

/**
 * Resuelve un miembro por `qrToken` en `clientes` o `atletas` mediante Admin SDK.
 */
export async function resolveMemberByQrTokenAdmin(token, dbSvc) {
  if (typeof token !== 'string') return null;
  const cleanToken = token.trim();
  if (!cleanToken || cleanToken.length > 128 || /[\s/\\]/.test(cleanToken)) {
    return null;
  }

  const [clientesSnap, atletasSnap] = await Promise.all([
    dbSvc.collection('clientes').where('qrToken', '==', cleanToken).limit(1).get(),
    dbSvc.collection('atletas').where('qrToken', '==', cleanToken).limit(1).get(),
  ]);

  if (!clientesSnap.empty) {
    const d = clientesSnap.docs[0];
    const ud = d.data() || {};
    return {
      userId: d.id,
      userType: 'cliente',
      collectionName: 'clientes',
      userName: `${ud.nombre || ''} ${ud.apellidoPaterno || ''} ${ud.apellidoMaterno || ''}`.trim() || ud.nombre || 'Miembro',
      foto: ud.foto || null,
      data: ud,
      ref: d.ref,
    };
  }

  if (!atletasSnap.empty) {
    const d = atletasSnap.docs[0];
    const ud = d.data() || {};
    return {
      userId: d.id,
      userType: 'atleta',
      collectionName: 'atletas',
      userName: `${ud.nombre || ''} ${ud.apellidoPaterno || ''} ${ud.apellidoMaterno || ''}`.trim() || ud.nombre || 'Miembro',
      foto: ud.foto || null,
      data: ud,
      ref: d.ref,
    };
  }

  return null;
}

export function applyNoStoreHeaders(res) {
  if (!res || typeof res.setHeader !== 'function') return;
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

export function isValidHttpUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function clampPositiveInt(value, defaultValue, min = 1, max = 100) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n) || Number.isNaN(n)) return defaultValue;
  return Math.min(max, Math.max(min, n));
}

export function handleApiError(res, error, logPrefix, defaultMessage = 'Error interno del servidor') {
  if (error instanceof HttpError) {
    return res.status(error.status).json({
      success: false,
      error: error.message,
      ...(error.extra || {}),
    });
  }
  console.error(`${logPrefix}:`, error?.message || error);
  return res.status(500).json({
    success: false,
    error: defaultMessage,
  });
}
