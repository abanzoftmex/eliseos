import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../core/firebase/admin.js';
import { sendPlanExpirationEmail } from '../../../../lib/email.js';
import { requireCronAuth } from '../../../../lib/server/cronAuth.js';
import { applyNoStoreHeaders } from '../../../../lib/server/memberLookupAdmin.js';
import {
  resolveValidityDays,
  isPaqueteExpirado,
  calcularFechaExpiracion,
} from '../../../utils/packageUtils.js';

/**
 * Resuelve la vigencia efectiva de un paquete asignado respetando la política de Elíseos:
 * - Si `paqueteData.validityDays` está definido explícitamente (incluyendo null), se usa ese valor.
 * - Si es `undefined` y existe `idPaquete`, se consulta el catálogo `packages/{idPaquete}` con caché.
 * - Si no existe vigencia configurada (null/undefined/<=0), retorna `null` ("Sin vencimiento")
 *   y NUNCA inventa 30 días.
 */
export async function resolveEffectiveValidityDays(
  paqueteData,
  { getCatalogPackage, catalogCache = new Map() } = {}
) {
  if (!paqueteData || typeof paqueteData !== 'object') return null;

  if (paqueteData.validityDays !== undefined) {
    return resolveValidityDays(paqueteData.validityDays);
  }

  const packageId = paqueteData.idPaquete ? String(paqueteData.idPaquete) : '';
  if (!packageId || typeof getCatalogPackage !== 'function') {
    return null;
  }

  if (catalogCache.has(packageId)) {
    return catalogCache.get(packageId);
  }

  try {
    const catalogPkg = await getCatalogPackage(packageId);
    const resolved = resolveValidityDays(catalogPkg?.validityDays);
    catalogCache.set(packageId, resolved);
    return resolved;
  } catch {
    catalogCache.set(packageId, null);
    return null;
  }
}

/**
 * Evalúa si un paquete asignado debe marcarse como expirado en `now`.
 * Respeta vigencias de 30, 90, 120, 365 días y nunca expira paquetes sin vigencia configurada.
 */
export function evaluatePackageExpiration(
  paqueteData,
  effectiveValidityDays,
  now = new Date()
) {
  if (!paqueteData?.fechaAsignacion) {
    return { expired: false, reason: 'missing_fecha_asignacion', fechaExpiracion: null };
  }

  const normalizedDays = resolveValidityDays(effectiveValidityDays);
  if (normalizedDays === null) {
    return { expired: false, reason: 'no_validity_configured', fechaExpiracion: null };
  }

  const expired = isPaqueteExpirado(
    paqueteData.fechaAsignacion,
    normalizedDays,
    paqueteData.status ?? null,
    paqueteData.activo ?? null,
    now
  );

  const fechaExpiracion = calcularFechaExpiracion(
    paqueteData.fechaAsignacion,
    normalizedDays
  );

  return {
    expired,
    reason: expired ? 'expired' : 'active',
    validityDays: normalizedDays,
    fechaExpiracion,
  };
}

/**
 * Construye los datos de destinatario con apellidos completos (`apellidoPaterno` + `apellidoMaterno`).
 */
export function buildClientDisplayData(userData = {}) {
  const apellidoPaterno = String(userData.apellidoPaterno || '').trim();
  const apellidoMaterno = String(userData.apellidoMaterno || '').trim();
  const apellido =
    [apellidoPaterno, apellidoMaterno].filter(Boolean).join(' ') ||
    String(userData.apellido || '').trim();

  return {
    nombre: String(userData.nombre || '').trim(),
    apellidoPaterno,
    apellidoMaterno,
    apellido,
    email: userData.email || '',
  };
}

/**
 * API cron protegida sobre Firebase Admin SDK para verificar y expirar paquetes.
 * - Exige POST + Authorization: Bearer <CRON_SECRET> (fail-closed).
 * - Transición atómica por paquete en `runTransaction` para evitar dobles expiraciones y correos duplicados.
 */
export function createVerificarExpiracionHandler(deps = {}) {
  const checkCronAuth = deps.requireCronAuth || requireCronAuth;
  const dbSvc = deps.adminDb || adminDb;
  const sendEmailFn = deps.sendPlanExpirationEmail || sendPlanExpirationEmail;
  const nowFn = deps.now || (() => new Date());

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (!checkCronAuth(req, res)) {
      return;
    }

    try {
      const now = nowFn();
      const catalogCache = new Map();
      const getCatalogPackage = async (packageId) => {
        const snap = await dbSvc.collection('packages').doc(packageId).get();
        return snap.exists ? snap.data() : null;
      };

      let paquetesActualizados = 0;
      let paquetesVerificados = 0;
      let paquetesSinVencimiento = 0;
      let emailsEnviados = 0;
      const errores = [];

      const collectionsToProcess = [
        { name: 'clientes', idField: 'clienteId' },
        { name: 'atletas', idField: 'atletaId' },
      ];

      for (const { name: collectionName, idField } of collectionsToProcess) {
        const usersSnapshot = await dbSvc.collection(collectionName).get();

        for (const userDoc of usersSnapshot.docs) {
          const userId = userDoc.id;
          const userData = userDoc.data() || {};

          const paquetesSnapshot = await dbSvc
            .collection(collectionName)
            .doc(userId)
            .collection('paquetesAsignados')
            .where('status', '==', 'active')
            .get();

          for (const paqueteDoc of paquetesSnapshot.docs) {
            paquetesVerificados += 1;
            const paqueteData = paqueteDoc.data() || {};

            if (!paqueteData.fechaAsignacion) {
              continue;
            }

            const effectiveValidityDays = await resolveEffectiveValidityDays(
              paqueteData,
              { getCatalogPackage, catalogCache }
            );

            const preEval = evaluatePackageExpiration(paqueteData, effectiveValidityDays, now);
            if (preEval.reason === 'no_validity_configured') {
              paquetesSinVencimiento += 1;
              continue;
            }
            if (!preEval.expired) {
              continue;
            }

            try {
              const paqueteRef = dbSvc
                .collection(collectionName)
                .doc(userId)
                .collection('paquetesAsignados')
                .doc(paqueteDoc.id);

              // Transición atómica: solo una ejecución concurrente transiciona active -> expired
              const txResult = await dbSvc.runTransaction(async (tx) => {
                const freshSnap = await tx.get(paqueteRef);
                if (!freshSnap.exists) return { transitioned: false };
                const freshData = freshSnap.data() || {};
                if (freshData.status !== 'active' || freshData.activo === false) {
                  return { transitioned: false };
                }

                const evalTx = evaluatePackageExpiration(freshData, effectiveValidityDays, now);
                if (!evalTx.expired) {
                  return { transitioned: false };
                }

                const fechaExpiracion = evalTx.fechaExpiracion || now;
                tx.update(paqueteRef, {
                  status: 'expired',
                  fechaExpiracion,
                  activo: false,
                  expiredAt: FieldValue.serverTimestamp(),
                  expiredBy: 'system-cron',
                  updatedAt: FieldValue.serverTimestamp(),
                });

                return {
                  transitioned: true,
                  fechaExpiracion,
                  planName: freshData.nombre || freshData.planNombre || 'Tu plan',
                };
              });

              if (!txResult.transitioned) {
                continue;
              }

              paquetesActualizados += 1;

              const clientInfo = buildClientDisplayData(userData);
              if (clientInfo.email) {
                try {
                  const emailResult = await sendEmailFn(clientInfo, {
                    nombre: txResult.planName,
                    fechaExpiracion: txResult.fechaExpiracion,
                    diasRestantes: 0,
                  });
                  if (emailResult?.success) {
                    emailsEnviados += 1;
                  }
                } catch (emailErr) {
                  console.warn(
                    `[verificar-expiracion] Error enviando email para ${collectionName}/${userId}:`,
                    emailErr?.message || emailErr
                  );
                }
              }
            } catch {
              errores.push({
                paqueteId: paqueteDoc.id,
                [idField]: userId,
                error: 'Error al actualizar paquete',
              });
            }
          }
        }
      }

      return res.status(200).json({
        success: true,
        mensaje: 'Verificación de expiración completada',
        paquetesVerificados,
        paquetesActualizados,
        paquetesSinVencimiento,
        emailsEnviados,
        errores: errores.length > 0 ? errores : undefined,
        timestamp: now.toISOString(),
      });
    } catch (error) {
      console.error('[verificar-expiracion] Error en verificación:', error?.message || error);
      return res.status(500).json({
        success: false,
        error: 'Error al verificar expiración de paquetes',
      });
    }
  };
}

export default createVerificarExpiracionHandler();
