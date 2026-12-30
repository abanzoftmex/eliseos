import { adminAuth, adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import { isVerifiedMasterIdentity } from '../../../../lib/server/masterAccounts.js';
import { isSafeDocId } from '../../../../lib/server/inputValidation.js';
import { resolveEffectivePermissions } from '../../../../lib/permissions/resolver.js';

export function createDirectorioByIdHandler(deps = {}) {
  const getAdminAuth = () => deps.adminAuth || adminAuth;
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    const { id } = req.query || {};

    if (!isSafeDocId(id)) {
      return res.status(400).json({
        success: false,
        error: 'ID del profesional inválido o requerido',
      });
    }
    const cleanId = id.trim();

    const authSvc = getAdminAuth();
    const dbSvc = getAdminDb();

    if (!dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicio de base de datos no disponible.',
      });
    }

    try {
      const profesionalRef = dbSvc.collection('directorio').doc(cleanId);

      switch (req.method) {
        case 'GET': {
          const actor = await checkPermission(req, res, 'directorio.view');
          if (!actor) return;

          const profesionalSnap = await profesionalRef.get();
          if (!profesionalSnap.exists) {
            return res.status(404).json({
              success: false,
              error: 'Profesional no encontrado',
            });
          }

          const data = profesionalSnap.data() || {};
          let accountSummary = null;

          if (data.userId) {
            const userSnap = await dbSvc.collection('users').doc(data.userId).get();
            if (userSnap.exists) {
              const uDoc = userSnap.data() || {};
              const isMaster =
                uDoc.isMaster === true && isVerifiedMasterIdentity(data.userId, uDoc.email);
              const hideMasterPermissions = isMaster && actor.isMaster !== true;
              accountSummary = {
                uid: data.userId,
                email: uDoc.email || data.email || '',
                activo: uDoc.activo !== false,
                isMaster,
                permissionTemplate: hideMasterPermissions ? null : uDoc.permissionTemplate || null,
                permissions: hideMasterPermissions
                  ? {}
                  : resolveEffectivePermissions({ userDoc: uDoc, isMaster }),
              };
            }
          }

          return res.status(200).json({
            success: true,
            data: {
              id: profesionalSnap.id,
              ...data,
              accountSummary,
            },
          });
        }

        case 'PUT': {
          const actor = await checkPermission(req, res, 'directorio.edit');
          if (!actor) return;

          const {
            nombre,
            apellidoPaterno,
            apellidoMaterno,
            email,
            telefono,
            telefonoContacto,
            especialidad,
            puesto,
            ocupacion,
            abreviaturaEstudio,
            cedulaProfesional,
            area,
            foto,
            status,
            activo,
            tipo,
            observaciones,
          } = req.body || {};

          if (!nombre || !apellidoPaterno) {
            return res.status(400).json({
              success: false,
              error: 'Nombre y apellido paterno son requeridos',
            });
          }

          const existingSnap = await profesionalRef.get();
          if (!existingSnap.exists) {
            return res.status(404).json({
              success: false,
              error: 'Profesional no encontrado',
            });
          }

          const existingData = existingSnap.data() || {};

          // Proteger ficha vinculada a cuenta MASTER contra modificaciones de no-MASTER
          let isLinkedMaster = false;
          if (existingData.userId) {
            const linkedUserSnap = await dbSvc.collection('users').doc(existingData.userId).get();
            const linkedUser = linkedUserSnap.exists ? linkedUserSnap.data() : null;
            isLinkedMaster =
              linkedUser?.isMaster === true ||
              isVerifiedMasterIdentity(existingData.userId, linkedUser?.email || existingData.email);

            if (isLinkedMaster && actor.isMaster !== true) {
              return res.status(403).json({
                success: false,
                error: 'Solo una cuenta MASTER puede editar la ficha vinculada a una cuenta MASTER.',
              });
            }
          }

          const nextStatus = status || (activo === false ? 'inactive' : existingData.status || 'active');
          const nextActivo = nextStatus !== 'inactive';
          const statusChanged =
            (existingData.status || 'active') !== nextStatus ||
            (existingData.activo !== false) !== nextActivo;

          if (statusChanged) {
            if (
              !actor.isMaster &&
              actor.permissions?.['directorio.deactivate'] !== true
            ) {
              return res.status(403).json({
                success: false,
                error: 'No tienes permiso para activar o desactivar empleados.',
                requiredPermission: 'directorio.deactivate',
              });
            }

            if (existingData.userId && actor.uid === existingData.userId && !nextActivo) {
              return res.status(403).json({
                success: false,
                error: 'No puedes desactivar tu propia cuenta.',
              });
            }

            if (isLinkedMaster && !nextActivo) {
              return res.status(403).json({
                success: false,
                error: 'No es posible desactivar una cuenta MASTER.',
              });
            }
          }

          const nowIso = new Date().toISOString();
          // Allowlist explícita: nunca se sobrescriben userId, isMaster, permissions, permissionTemplate, creationOperationId, createdAt, horarioLaboral
          const updateData = {
            nombre: String(nombre).trim(),
            apellidoPaterno: String(apellidoPaterno).trim(),
            apellidoMaterno: String(apellidoMaterno || '').trim(),
            email: email ? String(email).trim().toLowerCase() : existingData.email || '',
            telefono: String(telefonoContacto || telefono || '').trim(),
            telefonoContacto: String(telefonoContacto || telefono || '').trim(),
            especialidad: String(especialidad || '').trim(),
            puesto: String(puesto || '').trim(),
            ocupacion: String(ocupacion || puesto || '').trim(),
            abreviaturaEstudio:
              abreviaturaEstudio !== undefined
                ? String(abreviaturaEstudio).trim()
                : existingData.abreviaturaEstudio || '',
            cedulaProfesional:
              cedulaProfesional !== undefined
                ? String(cedulaProfesional).trim()
                : existingData.cedulaProfesional || '',
            area: String(area || '').trim(),
            foto: foto !== undefined ? String(foto).trim() : existingData.foto || '',
            status: nextStatus,
            activo: nextActivo,
            tipo: String(tipo || existingData.tipo || 'Staff').trim(),
            observaciones: String(observaciones || '').trim(),
            fechaActualizacion: nowIso,
            updatedAt: nowIso,
          };

          await profesionalRef.update(updateData);

          // Sincronizar estado activo con users/{uid} y Firebase Auth
          if (statusChanged && existingData.userId) {
            await dbSvc.collection('users').doc(existingData.userId).update({
              activo: nextActivo,
              actualizadoEl: nowIso,
              updatedAt: nowIso,
            });
            if (authSvc) {
              try {
                await authSvc.updateUser(existingData.userId, { disabled: !nextActivo });
                if (!nextActivo) {
                  await authSvc.revokeRefreshTokens(existingData.userId);
                }
              } catch (authErr) {
                console.warn('[api/directorio/id] Error sincronizando Auth:', authErr?.code || authErr?.message);
              }
            }

            await dbSvc.collection('permissionAuditLogs').add({
              action: nextActivo ? 'staff_activated' : 'staff_deactivated',
              actorUid: actor.uid,
              actorEmail: actor.email,
              targetUid: existingData.userId,
              directorioId: cleanId,
              timestamp: nowIso,
            });
          }

          return res.status(200).json({
            success: true,
            message: 'Profesional actualizado exitosamente',
            data: {
              id: cleanId,
              ...existingData,
              ...updateData,
            },
          });
        }

        case 'DELETE': {
          const actor = await checkPermission(req, res, 'directorio.delete');
          if (!actor) return;

          const profesionalToDelete = await profesionalRef.get();
          if (!profesionalToDelete.exists) {
            return res.status(404).json({
              success: false,
              error: 'Profesional no encontrado',
            });
          }

          const dirData = profesionalToDelete.data() || {};
          if (dirData.userId) {
            if (actor.uid === dirData.userId) {
              return res.status(403).json({
                success: false,
                error: 'No puedes eliminar tu propia cuenta de personal.',
              });
            }

            const linkedUserSnap = await dbSvc.collection('users').doc(dirData.userId).get();
            const linkedUser = linkedUserSnap.exists ? linkedUserSnap.data() : null;
            const isLinkedMaster =
              linkedUser?.isMaster === true ||
              isVerifiedMasterIdentity(dirData.userId, linkedUser?.email || dirData.email);

            if (isLinkedMaster) {
              return res.status(403).json({
                success: false,
                error: 'No es posible eliminar un registro vinculado a una cuenta MASTER.',
              });
            }

            if (authSvc) {
              try {
                await authSvc.deleteUser(dirData.userId);
              } catch (authErr) {
                if (authErr.code !== 'auth/user-not-found') {
                  console.warn('[api/directorio/id] Error eliminando Auth:', authErr?.code || authErr?.message);
                }
              }
            }

            if (linkedUserSnap.exists) {
              await dbSvc.collection('users').doc(dirData.userId).delete();
            }
          }

          await profesionalRef.delete();

          await dbSvc.collection('permissionAuditLogs').add({
            action: 'staff_deleted',
            actorUid: actor.uid,
            actorEmail: actor.email,
            targetUid: dirData.userId || null,
            directorioId: cleanId,
            targetEmail: dirData.email || '',
            timestamp: new Date().toISOString(),
          });

          return res.status(200).json({
            success: true,
            message: 'Profesional eliminado exitosamente',
            data: {
              id: cleanId,
              deletedAt: new Date().toISOString(),
            },
          });
        }

        default:
          return res.status(405).json({
            success: false,
            error: 'Método no permitido',
          });
      }
    } catch (error) {
      console.error(`Error en operación ${req.method} para profesional ${cleanId}:`, error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno del servidor',
      });
    }
  };
}

export default createDirectorioByIdHandler();
