/**
 * Endpoint: GET / PUT / DELETE /api/clientes/[id]
 * - Protegido por sesión administrativa (`eliseos_session`) y permisos `clientes.*`.
 * - Opera vía Firebase Admin SDK (`adminDb`).
 * - En PUT: valida unicidad de correo, sincroniza `portalUserCredentials.email` sin alterar contraseña,
 *   revoca sesiones si cambia el correo o si se desactiva el miembro, y audita cambios.
 * - En DELETE: conserva históricos comerciales/clínicos/financieros; revoca sesiones y elimina credenciales
 *   de acceso junto con la ficha del miembro.
 */

import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import {
  isSafeDocId,
  pickAllowedFields,
  sanitizeString,
} from '../../../../lib/server/inputValidation.js';
import {
  PORTAL_COLLECTIONS,
  normalizeEmail,
  findAllPortalUsersByEmail,
  getPortalCredentials,
  revokeAllPortalSessionsForUser,
  logMemberAccessAudit,
} from '../../../../lib/portalAuth.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ALLOWED_CLIENT_UPDATE_FIELDS = [
  'foto',
  'nombre',
  'apellidoPaterno',
  'apellidoMaterno',
  'edad',
  'fechaNacimiento',
  'ocupacion',
  'genero',
  'ladoDominante',
  'telefono',
  'telefonoContacto',
  'telefonoEmergencia',
  'nombreContactoEmergencia',
  'contactoEmergencia',
  'email',
  'plataformaFitness',
  'responsable',
  'responsableId',
  'esAtleta',
  'deporte',
  'numeroExpediente',
  'notas',
  'observaciones',
  'status',
  'activo',
];

const ALLOWED_CLIENT_STATUSES = new Set(['active', 'inactive']);

export function createClienteByIdHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const { id } = req.query || {};

    if (!isSafeDocId(id)) {
      return res.status(400).json({
        success: false,
        error: 'ID del cliente inválido o requerido',
      });
    }
    const cleanId = id.trim();

    const requiredPerm =
      req.method === 'DELETE'
        ? 'clientes.delete'
        : req.method === 'PUT' || req.method === 'PATCH'
        ? 'clientes.edit'
        : 'clientes.view';

    const actor = await checkPermission(req, res, requiredPerm);
    if (!actor) return;

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicio de base de datos no disponible.',
      });
    }

    const clienteRef = dbSvc.collection(PORTAL_COLLECTIONS.CLIENTES).doc(cleanId);

    try {
      if (req.method === 'GET') {
        const clienteDoc = await clienteRef.get();
        if (!clienteDoc.exists) {
          return res.status(404).json({
            success: false,
            error: 'Cliente no encontrado',
          });
        }

        return res.status(200).json({
          success: true,
          data: {
            id: clienteDoc.id,
            ...clienteDoc.data(),
          },
        });
      }

      if (req.method === 'PUT' || req.method === 'PATCH') {
        const clienteDoc = await clienteRef.get();
        if (!clienteDoc.exists) {
          return res.status(404).json({
            success: false,
            error: 'Cliente no encontrado',
          });
        }

        const existing = clienteDoc.data() || {};
        const body = req.body || {};
        const nowIso = new Date().toISOString();

        // SEC-13: whitelist estricta de campos editables (bloquea Mass Assignment de portalAccessEnabled, qrToken, createdBy, createdAt, creationOperationId, tipo, isMaster, rol, permissions, etc.)
        const picked = pickAllowedFields(body, ALLOWED_CLIENT_UPDATE_FIELDS);
        if (Object.keys(picked).length === 0) {
          return res.status(400).json({
            success: false,
            error: 'No se proporcionaron campos permitidos para actualizar.',
          });
        }

        if (picked.status !== undefined) {
          const cleanStatus = String(picked.status).trim().toLowerCase();
          if (!ALLOWED_CLIENT_STATUSES.has(cleanStatus)) {
            return res.status(400).json({
              success: false,
              error: 'Estado de cliente no válido. Utiliza "active" o "inactive".',
            });
          }
          picked.status = cleanStatus;
        }

        const updateData = {
          updatedAt: nowIso,
        };

        for (const [key, val] of Object.entries(picked)) {
          if (key === 'email' || key === 'status' || key === 'activo') continue;
          if (key === 'edad') {
            updateData.edad = Number.isFinite(Number(val)) ? parseInt(val, 10) || 0 : 0;
          } else if (key === 'esAtleta') {
            updateData.esAtleta = Boolean(val);
          } else if (typeof val === 'string') {
            updateData[key] = sanitizeString(val, key === 'notas' || key === 'observaciones' ? 2000 : 500);
          } else {
            updateData[key] = val;
          }
        }

        let emailChanged = false;
        let nextNormalizedEmail = normalizeEmail(existing.email);

        if (picked.email !== undefined) {
          nextNormalizedEmail = normalizeEmail(picked.email);
          if (!nextNormalizedEmail || !EMAIL_REGEX.test(nextNormalizedEmail)) {
            return res.status(400).json({
              success: false,
              error: 'Ingresa un correo electrónico válido.',
            });
          }

          const prevEmail = normalizeEmail(existing.email);
          emailChanged = nextNormalizedEmail !== prevEmail;

          if (emailChanged) {
            const matches = await findAllPortalUsersByEmail(nextNormalizedEmail, dbSvc);
            const conflict = matches.some((m) => m.userId !== cleanId);
            if (conflict) {
              return res.status(409).json({
                success: false,
                error: 'Ya existe otro miembro registrado con este correo electrónico.',
              });
            }
          }

          updateData.email = nextNormalizedEmail;
          updateData.emailLower = nextNormalizedEmail;
        }

        const prevActive = existing.status !== 'inactive' && existing.activo !== false;
        const nextStatus =
          picked.status !== undefined
            ? picked.status
            : picked.activo === false
            ? 'inactive'
            : picked.activo === true
            ? 'active'
            : existing.status || 'active';
        const nextActive = nextStatus !== 'inactive' && picked.activo !== false;
        const accessStateChanged = prevActive !== nextActive;

        // Evitar bypass de `clientes.access.manage` al suspender/reactivar desde PUT /api/clientes/[id]
        if (accessStateChanged) {
          const canManageAccess =
            actor.isMaster === true || actor.permissions?.['clientes.access.manage'] === true;
          if (!canManageAccess) {
            return res.status(403).json({
              success: false,
              error: 'No tienes permiso para suspender o reactivar el acceso del miembro.',
              requiredPermission: 'clientes.access.manage',
            });
          }
        }

        if (picked.status !== undefined || picked.activo !== undefined) {
          updateData.status = nextStatus;
          updateData.activo = nextActive;
        }

        await clienteRef.update(updateData);

        // Sincronizar credenciales y sesiones según cambios de correo o estado
        const existingCred = await getPortalCredentials(cleanId, dbSvc);
        if (emailChanged) {
          if (existingCred) {
            await dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId).update({
              email: nextNormalizedEmail,
              updatedAt: nowIso,
            });
          }
          const revoked = await revokeAllPortalSessionsForUser(cleanId, 'email_changed', dbSvc);
          await logMemberAccessAudit(
            {
              action: 'member_email_changed',
              clienteId: cleanId,
              actor,
              details: {
                previousEmail: normalizeEmail(existing.email),
                newEmail: nextNormalizedEmail,
                revokedSessions: revoked,
              },
            },
            dbSvc
          );
        }

        if (prevActive && !nextActive) {
          if (existingCred) {
            await dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId).update({
              active: false,
              updatedAt: nowIso,
            });
          }
          const revoked = await revokeAllPortalSessionsForUser(cleanId, 'member_deactivated', dbSvc);
          await logMemberAccessAudit(
            {
              action: 'member_access_suspended',
              clienteId: cleanId,
              actor,
              details: { revokedSessions: revoked },
            },
            dbSvc
          );
        } else if (!prevActive && nextActive) {
          if (existingCred) {
            await dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId).update({
              active: true,
              failedAttempts: 0,
              lockedUntil: null,
              updatedAt: nowIso,
            });
          }
          await logMemberAccessAudit(
            {
              action: 'member_access_enabled',
              clienteId: cleanId,
              actor,
              details: {},
            },
            dbSvc
          );
        }

        return res.status(200).json({
          success: true,
          message: 'Cliente actualizado exitosamente',
          data: {
            id: cleanId,
            ...existing,
            ...updateData,
          },
        });
      }

      if (req.method === 'DELETE') {
        const clienteDoc = await clienteRef.get();
        if (!clienteDoc.exists) {
          return res.status(404).json({
            success: false,
            error: 'Cliente no encontrado',
          });
        }

        const existing = clienteDoc.data() || {};

        // Revocar todas las sesiones del portal y eliminar credenciales sin borrar históricos comerciales/clínicos
        const revokedCount = await revokeAllPortalSessionsForUser(
          cleanId,
          'member_deleted',
          dbSvc
        );

        try {
          const credRef = dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId);
          const credSnap = await credRef.get();
          if (credSnap.exists) {
            await credRef.delete();
          }
        } catch (_) {
          // Continuar si no existían credenciales
        }

        await clienteRef.delete();

        await logMemberAccessAudit(
          {
            action: 'member_deleted',
            clienteId: cleanId,
            actor,
            details: {
              email: normalizeEmail(existing.email),
              revokedSessions: revokedCount,
              historicalRecordsPreserved: true,
            },
          },
          dbSvc
        );

        return res.status(200).json({
          success: true,
          message:
            'Miembro eliminado y acceso revocado exitosamente. Los registros históricos comerciales y clínicos se conservaron.',
          revokedSessions: revokedCount,
        });
      }

      return res.status(405).json({
        success: false,
        error: 'Método no permitido',
      });
    } catch (error) {
      console.error(`[api/clientes/${cleanId}] Error ${req.method}:`, error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno del servidor',
      });
    }
  };
}

export default createClienteByIdHandler();
