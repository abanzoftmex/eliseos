import { adminAuth, adminDb } from '../../../core/firebase/admin';
import { requirePermission } from '../../../../lib/server/requirePermission';
import { isVerifiedMasterIdentity } from '../../../../lib/server/masterAccounts';
import { getTemplatePermissions } from '../../../../lib/permissions/templates';
import { deriveLegacyFinanzasRole } from '../../../../lib/permissions/resolver';

const ROLE_TO_TEMPLATE = {
  admin: 'administrador_operativo',
  coach: 'coach',
  staff: 'coach',
  medico: 'personal_clinico',
  personal: 'recepcion',
  asistente: 'recepcion',
  invitado: 'solo_lectura',
};

export default async function handler(req, res) {
  const { id } = req.query;

  if (!id) {
    return res.status(400).json({ error: 'ID de usuario requerido' });
  }

  const actor = await requirePermission(req, res, 'configuracion.users.manage');
  if (!actor) return;

  if (!adminAuth || !adminDb) {
    return res.status(500).json({ error: 'Firebase Admin SDK no disponible en el servidor.' });
  }

  const userRef = adminDb.collection('users').doc(id);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    return res.status(404).json({ error: 'Usuario no encontrado' });
  }

  const targetDoc = userSnap.data() || {};
  let targetAuthUser = null;
  try {
    targetAuthUser = await adminAuth.getUser(id);
  } catch {
    targetAuthUser = null;
  }

  const targetIsMaster =
    targetAuthUser?.customClaims?.isMaster === true ||
    targetDoc.isMaster === true ||
    isVerifiedMasterIdentity(id, targetDoc.email || targetAuthUser?.email);

  if (req.method === 'PATCH') {
    try {
      const { rol, activo } = req.body || {};

      if (targetIsMaster && (activo === false || (rol !== undefined && rol !== targetDoc.rol))) {
        return res.status(403).json({
          error: 'No es posible desactivar ni degradar una cuenta MASTER.',
        });
      }

      if (actor.uid === id && activo === false) {
        return res.status(403).json({
          error: 'No puedes desactivar tu propia cuenta.',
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
        if (rol === 'admin' && !actor.isMaster) {
          return res.status(403).json({
            error: 'Solo una cuenta MASTER puede asignar el rol Administrador operativo.',
          });
        }
        const tplId = ROLE_TO_TEMPLATE[rol];
        const perms = getTemplatePermissions(tplId);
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
          await adminAuth.updateUser(id, { disabled: !updates.activo });
          if (!updates.activo) {
            await adminAuth.revokeRefreshTokens(id);
          }
        } catch (authErr) {
          console.warn('[api/usuarios/id] Error sincronizando disabled en Auth:', authErr?.code || authErr?.message);
        }

        if (targetDoc.directorioId) {
          await adminDb.collection('directorio').doc(targetDoc.directorioId).update({
            activo: updates.activo,
            status: updates.activo ? 'active' : 'inactive',
            updatedAt: nowIso,
          });
        }
      }

      await userRef.update(updates);

      await adminDb.collection('permissionAuditLogs').add({
        action: 'user_updated',
        actorUid: actor.uid,
        actorEmail: actor.email,
        targetUid: id,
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

      if (actor.uid === id) {
        return res.status(403).json({
          error: 'No puedes eliminar tu propia cuenta.',
        });
      }

      try {
        await adminAuth.deleteUser(id);
      } catch (authErr) {
        if (authErr.code !== 'auth/user-not-found') {
          console.warn('[api/usuarios/id] Error eliminando Auth:', authErr?.code || authErr?.message);
        }
      }

      await userRef.delete();

      await adminDb.collection('permissionAuditLogs').add({
        action: 'user_deleted',
        actorUid: actor.uid,
        actorEmail: actor.email,
        targetUid: id,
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
}
