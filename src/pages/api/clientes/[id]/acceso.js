/**
 * Endpoint: GET / POST /api/clientes/[id]/acceso
 * Administración del acceso independiente al portal de un miembro.
 *
 * - GET (`clientes.view`): retorna estado real de credenciales, último acceso y sesiones activas
 *   (NUNCA expone hashes, salts, tokens ni contraseñas).
 * - POST (`clientes.access.manage`):
 *     - action: 'set_password'     -> configura o restablece contraseña (scrypt + nuevo salt) y revoca sesiones
 *     - action: 'suspend'          -> suspende acceso y revoca sesiones activas
 *     - action: 'enable'           -> reactiva acceso (sin reactivar sesiones previas ni cambiar contraseña)
 *     - action: 'revoke_sessions'  -> cierra todas las sesiones activas del miembro
 */

import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { validateCustomPassword } from '../../../../../lib/permissions/passwordValidation.js';
import {
  PORTAL_COLLECTIONS,
  normalizeEmail,
  getMemberById,
  getPortalCredentials,
  upsertPortalCredentials,
  revokeAllPortalSessionsForUser,
  logMemberAccessAudit,
  isMemberRecordActive,
} from '../../../../../lib/portalAuth.js';

export function createClienteAccesoHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const { id } = req.query || {};
    const cleanId = String(id || '').trim();
    if (!cleanId) {
      return res.status(400).json({ success: false, error: 'ID del miembro requerido.' });
    }

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({ success: false, error: 'Base de datos no disponible.' });
    }

    try {
      if (req.method === 'GET') {
        const actor = await checkPermission(req, res, 'clientes.view');
        if (!actor) return;

        const member = await getMemberById(cleanId, dbSvc);
        if (!member) {
          return res.status(404).json({ success: false, error: 'Miembro no encontrado.' });
        }

        const credentials = await getPortalCredentials(cleanId, dbSvc);
        const hasCredentials = Boolean(credentials?.passwordHash && credentials?.salt);
        const memberActive = isMemberRecordActive(member.data);
        const credentialsActive = hasCredentials && credentials.active !== false;

        let activeSessionsCount = 0;
        let latestSessionSeenAt = null;
        try {
          const sessSnap = await dbSvc
            .collection(PORTAL_COLLECTIONS.SESSIONS)
            .where('userId', '==', cleanId)
            .get();
          const now = new Date();
          for (const d of sessSnap.docs || []) {
            const s = d.data() || {};
            const exp = s.expiresAt?.toDate ? s.expiresAt.toDate() : s.expiresAt ? new Date(s.expiresAt) : null;
            if (s.active === true && exp && exp > now) {
              activeSessionsCount += 1;
            }
            const seen = s.lastSeenAt?.toDate ? s.lastSeenAt.toDate().toISOString() : s.lastSeenAt || null;
            if (seen && (!latestSessionSeenAt || seen > latestSessionSeenAt)) {
              latestSessionSeenAt = seen;
            }
          }
        } catch (_) {
          activeSessionsCount = 0;
        }

        const accessStatus = !hasCredentials
          ? 'no_credentials'
          : memberActive && credentialsActive
          ? 'enabled'
          : 'disabled';

        return res.status(200).json({
          success: true,
          data: {
            clienteId: cleanId,
            email: normalizeEmail(member.data.email || credentials?.email || ''),
            hasCredentials,
            accessStatus,
            memberStatus: member.data.status || 'active',
            portalAccessEnabled: member.data.portalAccessEnabled !== false,
            createdAt: credentials?.createdAt || null,
            passwordUpdatedAt: credentials?.passwordUpdatedAt || credentials?.updatedAt || null,
            lastLoginAt: credentials?.lastLoginAt || latestSessionSeenAt || null,
            activeSessionsCount,
          },
        });
      }

      if (req.method === 'POST') {
        const actor = await checkPermission(req, res, 'clientes.access.manage');
        if (!actor) return;

        const member = await getMemberById(cleanId, dbSvc);
        if (!member) {
          return res.status(404).json({ success: false, error: 'Miembro no encontrado.' });
        }

        const { action = '', password, confirmPassword = null } = req.body || {};
        const memberRef = dbSvc.collection(member.collectionName).doc(cleanId);
        const nowIso = new Date().toISOString();

        if (action === 'set_password') {
          const memberEmail = normalizeEmail(member.data.email);
          if (!memberEmail) {
            return res.status(400).json({
              success: false,
              error: 'El miembro debe tener un correo electrónico configurado antes de asignar una contraseña.',
            });
          }

          const pwCheck = validateCustomPassword(password, confirmPassword, memberEmail);
          if (!pwCheck.valid) {
            return res.status(400).json({
              success: false,
              error: pwCheck.errors[0],
              details: pwCheck.errors,
            });
          }

          const existingCred = await getPortalCredentials(cleanId, dbSvc);
          const isReset = Boolean(existingCred?.passwordHash);

          await upsertPortalCredentials(
            {
              userId: cleanId,
              email: memberEmail,
              password,
              actor,
              isReset,
            },
            dbSvc
          );

          await memberRef.update({
            email: memberEmail,
            emailLower: memberEmail,
            portalAccessEnabled: true,
            status: 'active',
            activo: true,
            updatedAt: nowIso,
          });

          const revokedCount = await revokeAllPortalSessionsForUser(
            cleanId,
            isReset ? 'password_reset' : 'initial_password_set',
            dbSvc
          );

          await logMemberAccessAudit(
            {
              action: isReset ? 'member_password_reset' : 'member_access_created',
              clienteId: cleanId,
              actor,
              details: { email: memberEmail, revokedSessions: revokedCount },
            },
            dbSvc
          );

          return res.status(200).json({
            success: true,
            message: isReset
              ? 'Contraseña actualizada y sesiones previas revocadas exitosamente.'
              : 'Credenciales del portal configuradas exitosamente.',
            revokedSessions: revokedCount,
          });
        }

        if (action === 'suspend') {
          await memberRef.update({
            portalAccessEnabled: false,
            status: 'inactive',
            activo: false,
            updatedAt: nowIso,
          });

          const existingCred = await getPortalCredentials(cleanId, dbSvc);
          if (existingCred) {
            await dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId).update({
              active: false,
              updatedAt: nowIso,
            });
          }

          const revokedCount = await revokeAllPortalSessionsForUser(
            cleanId,
            'access_suspended',
            dbSvc
          );

          await logMemberAccessAudit(
            {
              action: 'member_access_suspended',
              clienteId: cleanId,
              actor,
              details: { revokedSessions: revokedCount },
            },
            dbSvc
          );

          return res.status(200).json({
            success: true,
            message: 'Acceso al portal suspendido y sesiones activas revocadas.',
            revokedSessions: revokedCount,
          });
        }

        if (action === 'enable') {
          const existingCred = await getPortalCredentials(cleanId, dbSvc);
          if (!existingCred?.passwordHash || !existingCred?.salt) {
            return res.status(400).json({
              success: false,
              error: 'Este miembro aún no tiene contraseña configurada. Configura una contraseña primero.',
            });
          }

          await memberRef.update({
            portalAccessEnabled: true,
            status: 'active',
            activo: true,
            updatedAt: nowIso,
          });

          await dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId).update({
            active: true,
            failedAttempts: 0,
            lockedUntil: null,
            updatedAt: nowIso,
          });

          await logMemberAccessAudit(
            {
              action: 'member_access_enabled',
              clienteId: cleanId,
              actor,
              details: {},
            },
            dbSvc
          );

          return res.status(200).json({
            success: true,
            message: 'Acceso al portal habilitado exitosamente.',
          });
        }

        if (action === 'revoke_sessions') {
          const revokedCount = await revokeAllPortalSessionsForUser(
            cleanId,
            'manual_admin_revoke',
            dbSvc
          );

          await logMemberAccessAudit(
            {
              action: 'member_sessions_revoked',
              clienteId: cleanId,
              actor,
              details: { revokedSessions: revokedCount },
            },
            dbSvc
          );

          return res.status(200).json({
            success: true,
            message: `Se revocaron ${revokedCount} sesión(es) activa(s) del miembro.`,
            revokedSessions: revokedCount,
          });
        }

        return res.status(400).json({
          success: false,
          error: 'Acción no válida.',
        });
      }

      return res.status(405).json({ success: false, error: 'Método no permitido' });
    } catch (error) {
      console.error(`[api/clientes/${cleanId}/acceso] Error:`, error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno al gestionar el acceso del miembro.',
      });
    }
  };
}

export default createClienteAccesoHandler();
