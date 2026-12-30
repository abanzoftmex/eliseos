import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { isSafeDocId } from '../../../../../lib/server/inputValidation.js';
import {
  PORTAL_COLLECTIONS,
  normalizeEmail,
  getMemberById,
  findAllPortalUsersByEmail,
  getPortalCredentials,
  revokeAllPortalSessionsForUser,
  logMemberAccessAudit,
} from '../../../../../lib/portalAuth.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_STATUSES = new Set(['active', 'inactive']);

export function createClientePerfilHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const { id } = req.query || {};

    if (!isSafeDocId(id)) {
      return res.status(400).json({
        success: false,
        error: 'ID de usuario inválido o requerido',
      });
    }
    const cleanId = id.trim();

    const requiredPerm = req.method === 'GET' ? 'clientes.view' : 'clientes.edit';
    const actor = await checkPermission(req, res, requiredPerm);
    if (!actor) return;

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicio de base de datos no disponible.',
      });
    }

    try {
      const member = await getMemberById(cleanId, dbSvc);
      if (!member) {
        return res.status(404).json({
          success: false,
          error: 'Usuario no encontrado',
        });
      }

      if (req.method === 'GET') {
        return res.status(200).json({
          success: true,
          user: {
            id: cleanId,
            type: member.userType,
            ...member.data,
          },
        });
      }

      if (req.method === 'PUT') {
        const {
          nombre,
          apellidoPaterno,
          apellidoMaterno,
          email,
          telefono,
          telefonoContacto,
          telefonoEmergencia,
          fechaNacimiento,
          genero,
          ladoDominante,
          ocupacion,
          status,
          foto,
        } = req.body || {};

        if (!nombre || !apellidoPaterno) {
          return res.status(400).json({
            success: false,
            error: 'Nombre y apellido paterno son requeridos',
          });
        }

        const prevEmail = normalizeEmail(member.data.email);
        const nextEmail = email !== undefined ? normalizeEmail(email) : prevEmail;

        if (nextEmail && !EMAIL_REGEX.test(nextEmail)) {
          return res.status(400).json({
            success: false,
            error: 'Email no válido',
          });
        }

        const emailChanged = Boolean(nextEmail) && nextEmail !== prevEmail;
        if (emailChanged) {
          const matches = await findAllPortalUsersByEmail(nextEmail, dbSvc);
          if (matches.some((m) => m.userId !== cleanId)) {
            return res.status(409).json({
              success: false,
              error: 'Ya existe otro miembro registrado con este correo electrónico.',
            });
          }
        }

        const prevActive =
          member.data.status !== 'inactive' &&
          member.data.activo !== false &&
          member.data.portalAccessEnabled !== false;

        let nextStatus = member.data.status || 'active';
        if (status !== undefined) {
          const normalizedStatus = String(status).trim().toLowerCase();
          if (!ALLOWED_STATUSES.has(normalizedStatus)) {
            return res.status(400).json({
              success: false,
              error: 'Estado no válido. Utiliza "active" o "inactive".',
            });
          }
          nextStatus = normalizedStatus;
        }
        const nextActive = nextStatus !== 'inactive';
        const accessStateChanged = prevActive !== nextActive;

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

        const nowIso = new Date().toISOString();

        const updateData = {
          nombre: String(nombre).trim(),
          apellidoPaterno: String(apellidoPaterno).trim(),
          apellidoMaterno: String(apellidoMaterno || '').trim(),
          email: nextEmail,
          emailLower: nextEmail,
          telefono: String(telefono || '').trim(),
          telefonoContacto: String(telefonoContacto || '').trim(),
          telefonoEmergencia: String(telefonoEmergencia || '').trim(),
          fechaNacimiento: fechaNacimiento || '',
          genero: genero || '',
          ladoDominante: ladoDominante || '',
          ocupacion: String(ocupacion || '').trim(),
          status: nextStatus,
          activo: nextActive,
          ...(accessStateChanged ? { portalAccessEnabled: nextActive } : {}),
          foto: foto || '',
          updatedAt: nowIso,
        };

        await dbSvc.collection(member.collectionName).doc(cleanId).update(updateData);

        const existingCred = await getPortalCredentials(cleanId, dbSvc);

        if (emailChanged) {
          if (existingCred) {
            await dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId).update({
              email: nextEmail,
              updatedAt: nowIso,
            });
          }
          const revoked = await revokeAllPortalSessionsForUser(cleanId, 'email_changed', dbSvc);
          await logMemberAccessAudit(
            {
              action: 'member_email_changed',
              clienteId: cleanId,
              actor,
              details: { previousEmail: prevEmail, newEmail: nextEmail, revokedSessions: revoked },
            },
            dbSvc
          );
        }

        // ADM-02: al desactivar perfil, apagar credenciales y revocar todas las sesiones del portal
        if (prevActive && !nextActive) {
          if (existingCred) {
            await dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId).update({
              active: false,
              updatedAt: nowIso,
            });
          }
          const revoked = await revokeAllPortalSessionsForUser(
            cleanId,
            'member_deactivated',
            dbSvc
          );
          await logMemberAccessAudit(
            {
              action: 'member_access_suspended',
              clienteId: cleanId,
              actor,
              details: { revokedSessions: revoked, source: 'perfil_update' },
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
              details: { source: 'perfil_update' },
            },
            dbSvc
          );
        }

        return res.status(200).json({
          success: true,
          message: 'Perfil actualizado exitosamente',
          user: {
            id: cleanId,
            type: member.userType,
            ...updateData,
          },
        });
      }

      res.setHeader('Allow', ['GET', 'PUT']);
      return res.status(405).json({
        success: false,
        error: `Método ${req.method} no permitido`,
      });
    } catch (error) {
      console.error('[api/clientes/id/perfil] Error:', error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno del servidor',
      });
    }
  };
}

export default createClientePerfilHandler();
