import { adminAuth, adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import { isVerifiedMasterIdentity } from '../../../../lib/server/masterAccounts.js';
import { isSafeDocId } from '../../../../lib/server/inputValidation.js';
import { getTemplatePermissions } from '../../../../lib/permissions/templates.js';
import {
  deriveLegacyFinanzasRole,
  resolveEffectivePermissions,
  validatePermissionDelegation,
} from '../../../../lib/permissions/resolver.js';

const ROLE_TO_TEMPLATE = {
  admin: 'administrador_operativo',
  coach: 'coach',
  staff: 'coach',
  medico: 'personal_clinico',
  personal: 'recepcion',
  asistente: 'recepcion',
  invitado: 'solo_lectura',
};

export function createUsuarioByIdHandler(deps = {}) {
  const getAdminAuth = () => deps.adminAuth || adminAuth;
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const { id } = req.query || {};

    if (!isSafeDocId(id)) {
      return res.status(400).json({ error: 'ID de usuario inválido o requerido' });
    }
    const cleanId = id.trim();

    const actor = await checkPermission(req, res, 'configuracion.users.manage');
    if (!actor) return;

    const authSvc = getAdminAuth();
    const dbSvc = getAdminDb();

    if (!authSvc || !dbSvc) {
      return res.status(500).json({ error: 'Firebase Admin SDK no disponible en el servidor.' });
    }

    const userRef = dbSvc.collection('users').doc(cleanId);
    const userSnap = await userRef.get();
    if (!userSnap.exists) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    const targetDoc = userSnap.data() || {};
    let targetAuthUser = null;
    try {
      targetAuthUser = await authSvc.getUser(cleanId);
    } catch {
      targetAuthUser = null;
    }

    const targetIsMaster =
      targetAuthUser?.customClaims?.isMaster === true ||
      targetDoc.isMaster === true ||
      isVerifiedMasterIdentity(cleanId, targetDoc.email || targetAuthUser?.email);

    if (req.method === 'PATCH') {
      try {
        const body = req.body || {};

        // Bloquear intentos de Mass Assignment de campos privilegiados
        if (
          body.isMaster === true ||
          body.permissions !== undefined ||
          body.permissionTemplate !== undefined
        ) {
          return res.status(403).json({
            error: 'No está permitido modificar privilegios MASTER o permisos directos desde este endpoint.',
          });
        }

        // Anti-autoasignación: prohibir modificar el rol o estado de la propia cuenta
        if (actor.uid === cleanId) {
          return res.status(403).json({
            error: 'No puedes modificar el rol ni el estado de tu propia cuenta.',
          });
        }

        const { rol, activo } = body;

        if (rol === undefined && activo === undefined) {
          return res.status(400).json({
            error: 'Debes indicar al menos un campo permitido (rol o activo).',
          });
        }

        if (targetIsMaster && (activo === false || (rol !== undefined && rol !== targetDoc.rol))) {
          return res.status(403).json({
            error: 'No es posible desactivar ni degradar una cuenta MASTER.',
          });
        }

        const nowIso = new Date().toISOString();
        const updates = {
          actualizadoEl: nowIso,
          updatedAt: nowIso,
        };

        if (rol !== undefined) {
          if (!ROLE_TO_TEMPLATE[rol]) {
            return res.status(400).json({ error: `Rol inválido: ${rol}` });
          }

          // Solo MASTER puede reasignar roles y sus permisos heredados (evita escalamiento indirecto)
          if (actor.isMaster !== true) {
            return res.status(403).json({
              error: 'Solo una cuenta MASTER puede modificar el rol y permisos heredados de un usuario.',
            });
          }

          const tplId = ROLE_TO_TEMPLATE[rol];
          const perms = getTemplatePermissions(tplId);
          const previousPermissions = resolveEffectivePermissions({
            userDoc: targetDoc,
            isMaster: false,
          });
          const delegation = validatePermissionDelegation({
            actorIsMaster: actor.isMaster,
            actorUid: actor.uid,
            targetUid: cleanId,
            actorPermissions: actor.permissions,
            previousPermissions,
            nextPermissions: perms,
            requireMasterOnly: true,
          });
          if (!delegation.allowed) {
            return res.status(403).json({ error: delegation.reason });
          }

          const hasFinanzas = Object.keys(perms).some((k) => k.startsWith('finanzas.'));

          updates.rol = rol;
          updates.role = deriveLegacyFinanzasRole(perms);
          updates.sistemas = hasFinanzas ? ['eliseos_core', 'eliseos_financiero'] : ['eliseos_core'];
          if (!targetIsMaster) {
            updates.permissionTemplate = tplId;
            updates.permissions = perms;
            updates.permissionModelVersion = 2;
          }
        }

        if (activo !== undefined) {
          updates.activo = Boolean(activo);
          try {
            await authSvc.updateUser(cleanId, { disabled: !updates.activo });
            if (!updates.activo) {
              await authSvc.revokeRefreshTokens(cleanId);
            }
          } catch (authErr) {
            console.warn('[api/usuarios/id] Error sincronizando disabled en Auth:', authErr?.code || authErr?.message);
          }

          if (targetDoc.directorioId) {
            await dbSvc.collection('directorio').doc(targetDoc.directorioId).update({
              activo: updates.activo,
              status: updates.activo ? 'active' : 'inactive',
              updatedAt: nowIso,
            });
          }
        }

        await userRef.update(updates);

        await dbSvc.collection('permissionAuditLogs').add({
          action: 'user_updated',
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: cleanId,
          changes: { rol, activo },
          timestamp: nowIso,
        });

        return res.status(200).json({
          success: true,
          message: 'Usuario actualizado exitosamente',
          updates,
        });
      } catch (error) {
        console.error('[api/usuarios/id] PATCH error:', error?.code || error?.message);
        return res.status(500).json({ error: 'Error interno al actualizar usuario' });
      }
    }

    if (req.method === 'DELETE') {
      try {
        if (targetIsMaster) {
          return res.status(403).json({
            error: 'No es posible eliminar una cuenta MASTER.',
          });
        }

        if (actor.uid === cleanId) {
          return res.status(403).json({
            error: 'No puedes eliminar tu propia cuenta.',
          });
        }

        if (actor.isMaster !== true) {
          return res.status(403).json({
            error: 'Solo una cuenta MASTER puede eliminar cuentas administrativas.',
          });
        }

        try {
          await authSvc.deleteUser(cleanId);
        } catch (authErr) {
          if (authErr.code !== 'auth/user-not-found') {
            console.warn('[api/usuarios/id] Error eliminando Auth:', authErr?.code || authErr?.message);
          }
        }

        await userRef.delete();

        await dbSvc.collection('permissionAuditLogs').add({
          action: 'user_deleted',
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: cleanId,
          targetEmail: targetDoc.email || '',
          timestamp: new Date().toISOString(),
        });

        return res.status(200).json({
          success: true,
          message: 'Usuario eliminado exitosamente',
        });
      } catch (error) {
        console.error('[api/usuarios/id] DELETE error:', error?.code || error?.message);
        return res.status(500).json({ error: 'Error interno al eliminar usuario' });
      }
    }

    return res.status(405).json({ error: 'Método no permitido' });
  };
}

export default createUsuarioByIdHandler();
