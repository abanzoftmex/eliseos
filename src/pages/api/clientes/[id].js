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
  PORTAL_COLLECTIONS,
  normalizeEmail,
  findAllPortalUsersByEmail,
  getPortalCredentials,
  revokeAllPortalSessionsForUser,
  logMemberAccessAudit,
} from '../../../../lib/portalAuth.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createClienteByIdHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const { id } = req.query || {};
    const cleanId = String(id || '').trim();

    if (!cleanId) {
      return res.status(400).json({
        success: false,
        error: 'ID del cliente es requerido',
      });
    }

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

        // Excluir campos sensibles que nunca deben venir en PUT de perfil
        const {
          password: _pw,
          confirmPassword: _cpw,
          passwordHash: _ph,
          salt: _s,
          ...safeBody
        } = body;

        const updateData = {
          ...safeBody,
          updatedAt: nowIso,
        };

        let emailChanged = false;
        let nextNormalizedEmail = normalizeEmail(existing.email);

        if (body.email !== undefined) {
          nextNormalizedEmail = normalizeEmail(body.email);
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
          body.status !== undefined
            ? String(body.status)
            : body.activo === false
            ? 'inactive'
            : existing.status || 'active';
        const nextActive = nextStatus !== 'inactive' && body.activo !== false;
        updateData.status = nextStatus;
        updateData.activo = nextActive;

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
