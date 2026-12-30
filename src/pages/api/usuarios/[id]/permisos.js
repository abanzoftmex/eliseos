/**
 * Endpoint: /api/usuarios/[id]/permisos
 * - GET: Consulta permisos actuales, plantilla y diferencias respecto a la plantilla.
 * - PUT: Actualiza permisos individuales / plantilla de un empleado no-MASTER con auditoría.
 */

import { adminAuth, adminDb } from '../../../../core/firebase/admin.js';
import { requireAnyPermission } from '../../../../../lib/server/requirePermission.js';
import { isVerifiedMasterIdentity } from '../../../../../lib/server/masterAccounts.js';
import { isSafeDocId } from '../../../../../lib/server/inputValidation.js';
import {
  normalizePermissionsInput,
  resolveEffectivePermissions,
  deriveLegacyFinanzasRole,
  validatePermissionDelegation,
} from '../../../../../lib/permissions/resolver.js';
import {
  getTemplateById,
  diffPermissionsFromTemplate,
} from '../../../../../lib/permissions/templates.js';

export function createUserPermissionsHandler(deps = {}) {
  const getAdminAuth = () => deps.adminAuth || adminAuth;
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkAnyPermission = deps.requireAnyPermission || requireAnyPermission;

  return async function handler(req, res) {
    const { id } = req.query || {};
    if (!isSafeDocId(id)) {
      return res.status(400).json({ success: false, error: 'ID de usuario inválido o requerido.' });
    }
    const cleanId = id.trim();

    const authSvc = getAdminAuth();
    const dbSvc = getAdminDb();

    if (!authSvc || !dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicios de Firebase Admin no disponibles en el servidor.',
      });
    }

    if (req.method === 'GET') {
      const actor = await checkAnyPermission(req, res, [
        'directorio.view',
        'configuracion.view',
      ]);
      if (!actor) return;

      try {
        const userSnap = await dbSvc.collection('users').doc(cleanId).get();
        if (!userSnap.exists) {
          return res.status(404).json({ success: false, error: 'Usuario no encontrado.' });
        }

        const userDoc = userSnap.data() || {};
        let authUser = null;
        try {
          authUser = await authSvc.getUser(cleanId);
        } catch {
          authUser = null;
        }

        const isMaster =
          authUser?.customClaims?.isMaster === true ||
          (userDoc.isMaster === true && isVerifiedMasterIdentity(cleanId, userDoc.email));

        // SEC-15: impedir IDOR y enumeración de cuentas MASTER o ajenas a Directorio para no-MASTER
        if (actor.isMaster !== true) {
          if (isMaster) {
            return res.status(403).json({
              success: false,
              error: 'Solo una cuenta MASTER puede consultar los permisos de cuentas MASTER.',
            });
          }

          if (actor.uid !== cleanId) {
            if (!userDoc.directorioId) {
              return res.status(403).json({
                success: false,
                error: 'No tienes autorización para consultar los permisos de esta cuenta.',
              });
            }
            const canInspectStaffPerms =
              actor.permissions?.['directorio.edit'] === true ||
              actor.permissions?.['directorio.managePermissions'] === true ||
              actor.permissions?.['configuracion.permissions.manage'] === true;
            if (!canInspectStaffPerms) {
              return res.status(403).json({
                success: false,
                error: 'No tienes permiso para consultar los permisos de otros usuarios.',
              });
            }
          }
        }

        const effectivePermissions = resolveEffectivePermissions({ userDoc, isMaster });
        const diff = diffPermissionsFromTemplate(
          effectivePermissions,
          userDoc.permissionTemplate
        );

        return res.status(200).json({
          success: true,
          data: {
            uid: cleanId,
            email: userDoc.email || authUser?.email || '',
            nombre: userDoc.nombre || '',
            isMaster,
            activo: userDoc.activo !== false,
            permissionTemplate: userDoc.permissionTemplate || null,
            permissionModelVersion: userDoc.permissionModelVersion || 1,
            permissions: effectivePermissions,
            diffFromTemplate: diff,
          },
        });
      } catch (err) {
        console.error('[api/usuarios/permisos] GET error:', err?.code || err?.message);
        return res.status(500).json({
          success: false,
          error: 'Error al consultar los permisos del usuario.',
        });
      }
    }

    if (req.method === 'PUT') {
      const actor = await checkAnyPermission(req, res, [
        'directorio.managePermissions',
        'configuracion.permissions.manage',
      ]);
      if (!actor) return;

      // Prohibir auto-modificación de permisos
      if (actor.uid === cleanId) {
        return res.status(403).json({
          success: false,
          error: 'No puedes modificar tus propios permisos.',
        });
      }

      // Solo MASTER puede administrar permisos de otros usuarios (SEC-07)
      if (actor.isMaster !== true) {
        return res.status(403).json({
          success: false,
          error: 'Solo una cuenta MASTER puede administrar los permisos de otros usuarios.',
        });
      }

      if (req.body?.isMaster === true) {
        return res.status(403).json({
          success: false,
          error: 'No está permitido asignar privilegios MASTER desde esta interfaz.',
        });
      }

      try {
        const userRef = dbSvc.collection('users').doc(cleanId);
        const userSnap = await userRef.get();
        if (!userSnap.exists) {
          return res.status(404).json({ success: false, error: 'Usuario no encontrado.' });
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

        if (targetIsMaster) {
          return res.status(403).json({
            success: false,
            error: 'No es posible modificar ni revocar permisos de una cuenta MASTER.',
          });
        }

        const previousPermissions = resolveEffectivePermissions({
          userDoc: targetDoc,
          isMaster: false,
        });
        const nextPermissions = normalizePermissionsInput(req.body?.permissions);

        const delegation = validatePermissionDelegation({
          actorIsMaster: actor.isMaster,
          actorUid: actor.uid,
          targetUid: cleanId,
          actorPermissions: actor.permissions,
          previousPermissions,
          nextPermissions,
          requireMasterOnly: true,
        });
        if (!delegation.allowed) {
          return res.status(403).json({
            success: false,
            error: delegation.reason,
          });
        }

        const rawTemplate = req.body?.permissionTemplate;
        const nextTemplate =
          rawTemplate && rawTemplate !== 'personalizado'
            ? getTemplateById(rawTemplate)?.id || 'personalizado'
            : 'personalizado';

        const nowIso = new Date().toISOString();
        const legacyRole = deriveLegacyFinanzasRole(nextPermissions);
        const hasFinanzas = Object.keys(nextPermissions).some((k) => k.startsWith('finanzas.'));

        const batch = dbSvc.batch();
        batch.update(userRef, {
          permissions: nextPermissions,
          permissionTemplate: nextTemplate,
          permissionModelVersion: 2,
          role: legacyRole,
          sistemas: hasFinanzas ? ['eliseos_core', 'eliseos_financiero'] : ['eliseos_core'],
          permissionsUpdatedAt: nowIso,
          permissionsUpdatedBy: actor.uid,
          updatedAt: nowIso,
          actualizadoEl: nowIso,
        });

        if (targetDoc.directorioId) {
          const dirRef = dbSvc.collection('directorio').doc(targetDoc.directorioId);
          batch.update(dirRef, {
            permissionTemplate: nextTemplate,
            updatedAt: nowIso,
          });
        }

        const auditRef = dbSvc.collection('permissionAuditLogs').doc();
        batch.set(auditRef, {
          action: 'permissions_updated',
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: cleanId,
          targetEmail: targetDoc.email || '',
          directorioId: targetDoc.directorioId || null,
          previousTemplate: targetDoc.permissionTemplate || null,
          newTemplate: nextTemplate,
          previousPermissions,
          newPermissions: nextPermissions,
          timestamp: nowIso,
        });

        await batch.commit();

        const diff = diffPermissionsFromTemplate(nextPermissions, nextTemplate);
        return res.status(200).json({
          success: true,
          message: 'Permisos actualizados exitosamente.',
          data: {
            uid: cleanId,
            isMaster: false,
            permissionTemplate: nextTemplate,
            permissions: nextPermissions,
            diffFromTemplate: diff,
          },
        });
      } catch (err) {
        console.error('[api/usuarios/permisos] PUT error:', err?.code || err?.message);
        return res.status(500).json({
          success: false,
          error: 'Error al actualizar los permisos del usuario.',
        });
      }
    }

    return res.status(405).json({ success: false, error: 'Método no permitido' });
  };
}

export default createUserPermissionsHandler();
