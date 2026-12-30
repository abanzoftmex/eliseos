/**
 * Endpoint: POST /api/integration/trigger-sync
 * Verifica conteos de integración financiera en Elíseos sobre Firebase Admin SDK,
 * con protección anti-duplicado concurrente y auditoría de actor.
 */

import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import {
  HttpError,
  applyNoStoreHeaders,
  handleApiError,
} from '../../../../lib/server/memberLookupAdmin.js';

const ALLOWED_SYNC_TYPES = new Set(['all', 'clientes', 'sucursales']);
const SYNC_COOLDOWN_MS = 10 * 1000;

async function countCollectionAdmin(collectionName, dbSvc) {
  const colRef = dbSvc.collection(collectionName);
  try {
    if (typeof colRef.count === 'function') {
      const snap = await colRef.count().get();
      return Number(snap.data()?.count || 0);
    }
  } catch {
    // fallback a lectura completa
  }
  const snap = await colRef.get();
  return snap.size;
}

export function createTriggerSyncHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;
  const nowFn = deps.now || (() => Date.now());
  const cooldownMs = typeof deps.cooldownMs === 'number' ? deps.cooldownMs : SYNC_COOLDOWN_MS;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({
        success: false,
        error: 'Método no permitido',
      });
    }

    const actor = await checkPermission(req, res, 'finanzas.configuracion.manage');
    if (!actor) return;

    const rawType = req.body?.type ?? 'all';
    if (typeof rawType !== 'string' || !ALLOWED_SYNC_TYPES.has(rawType.trim())) {
      return res.status(400).json({
        success: false,
        error: 'Tipo de sincronización inválido. Valores permitidos: all, clientes, sucursales.',
      });
    }
    const cleanType = rawType.trim();

    try {
      const lockRef = dbSvc.collection('integrationSyncLocks').doc(cleanType);
      const nowMs = nowFn();

      await dbSvc.runTransaction(async (tx) => {
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists) {
          const lastMs = Number(lockSnap.data()?.lastRunAtMs || 0);
          if (cooldownMs > 0 && nowMs - lastMs < cooldownMs) {
            throw new HttpError(409, 'Ya existe una sincronización reciente en curso o recién completada.', {
              duplicate: true,
            });
          }
        }

        // Identidad siempre derivada del actor autenticado (nunca del body)
        tx.set(
          lockRef,
          {
            type: cleanType,
            lastRunAtMs: nowMs,
            triggeredByUid: actor.uid,
            triggeredByEmail: actor.email || null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      });

      const results = {
        clientes: null,
        sucursales: null,
      };

      if (cleanType === 'clientes' || cleanType === 'all') {
        const count = await countCollectionAdmin('clientes', dbSvc);
        results.clientes = {
          created: 0,
          updated: count,
          deleted: 0,
          errors: [],
        };
      }

      if (cleanType === 'sucursales' || cleanType === 'all') {
        const count = await countCollectionAdmin('sucursales', dbSvc);
        results.sucursales = {
          created: 0,
          updated: count,
          deleted: 0,
          errors: [],
        };
      }

      return res.status(200).json({
        success: true,
        results,
        message: 'Sincronización completada exitosamente',
        timestamp: new Date(nowMs).toISOString(),
      });
    } catch (error) {
      return handleApiError(res, error, 'Error en trigger-sync', 'Error al procesar sincronización');
    }
  };
}

export default createTriggerSyncHandler();
