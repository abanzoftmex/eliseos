/**
 * Endpoint: POST /api/directorio/crear-personal
 * Alta unificada de personal interno:
 *   1. Valida sesión y permiso `directorio.create` (y `directorio.managePermissions` si personaliza/otorga).
 *   2. Valida datos personales, correo único, contraseña personalizada y permisos contra el catálogo.
 *   3. Crea cuenta en Firebase Auth vía Admin SDK (sin cerrar sesión del admin).
 *   4. Escribe `directorio/{dirId}`, `users/{uid}` (con relación bidireccional) y `permissionAuditLogs`.
 *   5. Si falla Firestore tras crear Auth, ejecuta compensación `adminAuth.deleteUser(uid)` y, si falla
 *      la compensación, registra en `authRecoveryQueue` sin contraseñas ni tokens.
 */

import crypto from 'crypto';
import { admin, adminAuth, adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import {
  normalizePermissionsInput,
  deriveLegacyFinanzasRole,
  validatePermissionDelegation,
} from '../../../../lib/permissions/resolver.js';
import { getTemplateById } from '../../../../lib/permissions/templates.js';
import { validateCustomPassword } from '../../../../lib/permissions/passwordValidation.js';
import {
  isCoachEmployee,
  validateCoachSchedule,
} from '../../../../lib/schedules/coachSchedule.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createCrearPersonalHandler(deps = {}) {
  const getAdminAuth = () => deps.adminAuth || adminAuth;
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;
  const serverTimestamp = () =>
    deps.serverTimestamp
      ? deps.serverTimestamp()
      : admin.firestore.FieldValue.serverTimestamp();

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'directorio.create');
    if (!actor) return;

    const authSvc = getAdminAuth();
    const dbSvc = getAdminDb();

    if (!authSvc || !dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicios de Firebase Admin no disponibles en el servidor.',
      });
    }

    const body = req.body || {};
    const {
      nombre,
      apellidoPaterno,
      apellidoMaterno = '',
      email,
      password,
      confirmPassword = null,
      telefonoContacto = '',
      puesto = '',
      abreviaturaEstudio = '',
      cedulaProfesional = '',
      especialidad = '',
      area = '',
      tipo = 'Staff',
      foto = '',
      observaciones = '',
      permissionTemplate = 'personalizado',
      permissions = {},
      horarioLaboral = null,
      isMaster: requestedMaster,
      operationId: incomingOpId,
    } = body;

    // Nunca permitir asignar privilegios MASTER desde el alta de personal
    if (requestedMaster === true) {
      return res.status(403).json({
        success: false,
        error: 'No está permitido asignar privilegios MASTER desde el alta de personal.',
      });
    }

    // Validaciones básicas de datos personales
    const cleanNombre = String(nombre || '').trim();
    const cleanApellidoP = String(apellidoPaterno || '').trim();
    const cleanApellidoM = String(apellidoMaterno || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!cleanNombre || !cleanApellidoP) {
      return res.status(400).json({
        success: false,
        error: 'Nombre y apellido paterno son requeridos.',
      });
    }

    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Ingresa un correo electrónico válido.',
      });
    }

    // Validación de contraseña personalizada (NUNCA se guarda ni loguea)
    const passwordCheck = validateCustomPassword(password, confirmPassword, cleanEmail);
    if (!passwordCheck.valid) {
      return res.status(400).json({
        success: false,
        error: passwordCheck.errors[0],
        details: passwordCheck.errors,
      });
    }

    // Validar plantilla y normalizar permisos contra el catálogo del servidor
    const rawTemplateId =
      permissionTemplate && permissionTemplate !== 'personalizado'
        ? getTemplateById(permissionTemplate)?.id || 'personalizado'
        : 'personalizado';

    const effectivePermissions = normalizePermissionsInput(permissions);
    const hasRequestedPermissions = Object.keys(effectivePermissions).length > 0;
    const hasNonCustomTemplate = rawTemplateId !== 'personalizado';

    // Solo MASTER puede asignar permisos o plantillas de permisos a otros usuarios (SEC-07)
    if (actor.isMaster !== true && (hasRequestedPermissions || hasNonCustomTemplate)) {
      return res.status(403).json({
        success: false,
        error: 'Solo una cuenta MASTER puede asignar permisos o plantillas de permisos al personal.',
      });
    }

    // Verificar delegación segura contra permisos efectivos del actor
    const delegation = validatePermissionDelegation({
      actorIsMaster: actor.isMaster,
      actorUid: actor.uid,
      targetUid: null,
      actorPermissions: actor.permissions,
      previousPermissions: {},
      nextPermissions: effectivePermissions,
      requireMasterOnly: true,
    });
    if (!delegation.allowed) {
      return res.status(403).json({
        success: false,
        error: delegation.reason,
      });
    }

    // Evitar escalamiento indirecto vía `rol` legacy si no hay permisos efectivos asignados
    const validTemplateId = hasRequestedPermissions ? rawTemplateId : 'personalizado';

    // Validación de horario laboral habitual (exclusivo para puesto Coach)
    const cleanTipo = String(tipo || 'Staff').trim();
    const isCoach = isCoachEmployee({ tipo: cleanTipo });
    let validatedSchedule = null;

    if (isCoach && horarioLaboral !== null && horarioLaboral !== undefined) {
      const canCreateSchedule =
        actor.isMaster ||
        actor.permissions?.['directorio.schedules.create'] === true ||
        actor.permissions?.['directorio.schedules.edit'] === true;

      if (!canCreateSchedule) {
        return res.status(403).json({
          success: false,
          error: 'No tienes permiso para configurar horarios laborales de coaches.',
          requiredPermission: 'directorio.schedules.create',
        });
      }

      const scheduleCheck = validateCoachSchedule(horarioLaboral);
      if (!scheduleCheck.valid) {
        return res.status(400).json({
          success: false,
          error: scheduleCheck.errors[0],
          errors: scheduleCheck.errors,
          dayErrors: scheduleCheck.dayErrors,
        });
      }
      validatedSchedule = scheduleCheck.normalized;
    }

    const operationId =
      typeof incomingOpId === 'string' && incomingOpId.trim().length >= 8
        ? incomingOpId.trim().slice(0, 128)
        : crypto.randomUUID();

    try {
      // Idempotencia: evitar duplicados en reintentos con el mismo operationId
      const existingOpSnap = await dbSvc
        .collection('directorio')
        .where('creationOperationId', '==', operationId)
        .limit(1)
        .get();

      if (!existingOpSnap.empty) {
        const existingDoc = existingOpSnap.docs[0];
        const existingData = existingDoc.data() || {};
        return res.status(200).json({
          success: true,
          idempotent: true,
          directorioId: existingDoc.id,
          uid: existingData.userId || null,
          empleado: { id: existingDoc.id, ...existingData },
        });
      }

      // Verificar correo único en directorio y users
      const [dirByEmailSnap, usersByEmailSnap] = await Promise.all([
        dbSvc.collection('directorio').where('email', '==', cleanEmail).limit(1).get(),
        dbSvc.collection('users').where('email', '==', cleanEmail).limit(1).get(),
      ]);

      if (!dirByEmailSnap.empty) {
        return res.status(409).json({
          success: false,
          error: 'Ya existe un empleado registrado en Directorio con este correo electrónico.',
        });
      }

      if (!usersByEmailSnap.empty) {
        return res.status(409).json({
          success: false,
          error: 'Ya existe una cuenta de usuario registrada con este correo electrónico.',
        });
      }

      // Verificar correo único en Firebase Authentication (no sobrescribir cuentas existentes)
      let authExists = false;
      try {
        await authSvc.getUserByEmail(cleanEmail);
        authExists = true;
      } catch (lookupErr) {
        if (lookupErr.code !== 'auth/user-not-found') {
          throw lookupErr;
        }
      }

      if (authExists) {
        return res.status(409).json({
          success: false,
          error: 'Ya existe una cuenta en Firebase Authentication con este correo electrónico.',
        });
      }

      const fullName = [cleanNombre, cleanApellidoP, cleanApellidoM].filter(Boolean).join(' ');
      const nowIso = new Date().toISOString();

      // PASO A: Crear cuenta en Firebase Auth mediante Admin SDK
      let userRecord;
      try {
        userRecord = await authSvc.createUser({
          email: cleanEmail,
          password,
          displayName: fullName,
          emailVerified: false,
          disabled: false,
        });
      } catch (authErr) {
        if (authErr.code === 'auth/email-already-exists') {
          return res.status(409).json({
            success: false,
            error: 'Ya existe una cuenta registrada con este correo electrónico.',
          });
        }
        if (authErr.code === 'auth/invalid-password' || authErr.code === 'auth/weak-password') {
          return res.status(400).json({
            success: false,
            error: 'La contraseña no cumple los requisitos de seguridad de Firebase.',
          });
        }
        throw authErr;
      }

      // Asignar custom claims base (NUNCA isMaster: true desde este endpoint)
      try {
        await authSvc.setCustomUserClaims(userRecord.uid, {
          isMaster: false,
          permissionModelVersion: 2,
        });
      } catch (claimsErr) {
        // Si fallan los claims, compensar borrando la cuenta recién creada
        try {
          await authSvc.deleteUser(userRecord.uid);
        } catch (rollbackErr) {
          console.error('[crear-personal] Error en rollback tras fallo de claims:', rollbackErr?.code || rollbackErr?.message);
        }
        throw claimsErr;
      }

      // PASO B: Escribir directorio/{dirId}, users/{uid} y auditoría en WriteBatch
      const dirRef = dbSvc.collection('directorio').doc();
      const userRef = dbSvc.collection('users').doc(userRecord.uid);
      const auditRef = dbSvc.collection('permissionAuditLogs').doc();

      const legacyRole = deriveLegacyFinanzasRole(effectivePermissions);
      const hasFinanzas = Object.keys(effectivePermissions).some((k) => k.startsWith('finanzas.'));

      const directorioDoc = {
        userId: userRecord.uid,
        nombre: cleanNombre,
        apellidoPaterno: cleanApellidoP,
        apellidoMaterno: cleanApellidoM,
        email: cleanEmail,
        telefono: String(telefonoContacto || '').trim(),
        telefonoContacto: String(telefonoContacto || '').trim(),
        puesto: String(puesto || '').trim(),
        ocupacion: String(puesto || '').trim(),
        abreviaturaEstudio: String(abreviaturaEstudio || '').trim(),
        cedulaProfesional: String(cedulaProfesional || '').trim(),
        especialidad: String(especialidad || '').trim(),
        area: String(area || '').trim(),
        tipo: cleanTipo,
        foto: String(foto || '').trim(),
        observaciones: String(observaciones || '').trim(),
        status: 'active',
        activo: true,
        permissionTemplate: validTemplateId,
        creationOperationId: operationId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      let scheduleAuditRef = null;
      let scheduleAuditDoc = null;

      if (isCoach && validatedSchedule) {
        directorioDoc.horarioLaboral = validatedSchedule;
        directorioDoc.horarioMeta = {
          createdAt: nowIso,
          updatedAt: nowIso,
          updatedBy: actor.uid,
          updatedByEmail: actor.email || '',
          updatedByName: actor.nombre || actor.email || '',
        };
        scheduleAuditRef = dirRef.collection('horarioHistorial').doc();
        scheduleAuditDoc = {
          action: 'schedule_created',
          directorioId: dirRef.id,
          previousSchedule: null,
          newSchedule: validatedSchedule,
          updatedBy: actor.uid,
          updatedByEmail: actor.email || '',
          updatedByName: actor.nombre || actor.email || '',
          timestamp: nowIso,
        };
      }

      const userDoc = {
        uid: userRecord.uid,
        directorioId: dirRef.id,
        nombre: fullName,
        email: cleanEmail,
        puesto: String(puesto || '').trim(),
        rol: hasRequestedPermissions
          ? getTemplateById(validTemplateId)?.legacyRole || 'personal'
          : 'personal',
        role: legacyRole,
        sistema: 'eliseos_core',
        sistemas: hasFinanzas ? ['eliseos_core', 'eliseos_financiero'] : ['eliseos_core'],
        activo: true,
        isMaster: false,
        permissionModelVersion: 2,
        permissionTemplate: validTemplateId,
        permissions: effectivePermissions,
        creadoPor: actor.email,
        creadoPorUid: actor.uid,
        fechaCreacion: serverTimestamp(),
        createdAt: nowIso,
        updatedAt: nowIso,
        actualizadoEl: nowIso,
      };

      const auditDoc = {
        action: 'staff_created',
        actorUid: actor.uid,
        actorEmail: actor.email,
        targetUid: userRecord.uid,
        directorioId: dirRef.id,
        previousTemplate: null,
        newTemplate: validTemplateId,
        previousPermissions: {},
        newPermissions: effectivePermissions,
        operationId,
        timestamp: nowIso,
      };

      try {
        const batch = dbSvc.batch();
        batch.set(dirRef, directorioDoc);
        batch.set(userRef, userDoc);
        batch.set(auditRef, auditDoc);
        if (scheduleAuditRef && scheduleAuditDoc) {
          batch.set(scheduleAuditRef, scheduleAuditDoc);
        }
        await batch.commit();
      } catch (firestoreErr) {
        // Compensación: eliminar cuenta Auth recién creada para evitar huérfanos
        let rollbackSucceeded = false;
        try {
          await authSvc.deleteUser(userRecord.uid);
          rollbackSucceeded = true;
        } catch (rollbackErr) {
          console.error(
            '[crear-personal] Falló compensación deleteUser:',
            rollbackErr?.code || rollbackErr?.message
          );
          try {
            await dbSvc.collection('authRecoveryQueue').doc(operationId).set({
              operationId,
              uid: userRecord.uid,
              email: cleanEmail,
              stage: 'firestore_batch_failed_and_auth_rollback_failed',
              errorCode: rollbackErr?.code || 'unknown',
              actorUid: actor.uid,
              createdAt: nowIso,
            });
          } catch (queueErr) {
            console.error(
              '[crear-personal] No se pudo registrar estado en authRecoveryQueue:',
              queueErr?.code || queueErr?.message
            );
          }
        }

        return res.status(500).json({
          success: false,
          error: rollbackSucceeded
            ? 'No se pudo completar el registro en base de datos. Se revirtió la cuenta de acceso para evitar duplicados.'
            : 'No se pudo completar el registro y la reversión requiere revisión administrativa.',
          operationId,
          rollbackSucceeded,
        });
      }

      return res.status(201).json({
        success: true,
        message: 'Empleado y cuenta de acceso creados exitosamente.',
        operationId,
        directorioId: dirRef.id,
        uid: userRecord.uid,
        empleado: {
          id: dirRef.id,
          ...directorioDoc,
          accountSummary: {
            uid: userRecord.uid,
            email: cleanEmail,
            activo: true,
            isMaster: false,
            permissionTemplate: validTemplateId,
            permissions: effectivePermissions,
          },
        },
      });
    } catch (error) {
      console.error('[crear-personal] Error inesperado:', error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno al crear el empleado.',
        operationId,
      });
    }
  };
}

export default createCrearPersonalHandler();
