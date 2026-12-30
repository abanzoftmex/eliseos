/**
 * Endpoint: POST /api/crear-usuario (flujo exclusivo de /configuracion para cuentas administrativas/usuarios)
 * - Protegido con `configuracion.users.manage` + restricción MASTER para delegar permisos vía rol.
 * - Usa exclusivamente Firebase Admin SDK (nunca Web SDK secundario ni auto-login).
 * - NUNCA otorga privilegios MASTER (un `admin` creado aquí recibe la plantilla `administrador_operativo`).
 * - Incluye compensación si falla la escritura en Firestore.
 */

import { admin, adminAuth, adminDb } from '../../core/firebase/admin.js';
import { requirePermission } from '../../../lib/server/requirePermission.js';
import { getTemplatePermissions } from '../../../lib/permissions/templates.js';
import {
  deriveLegacyFinanzasRole,
  validatePermissionDelegation,
} from '../../../lib/permissions/resolver.js';
import { validateCustomPassword } from '../../../lib/permissions/passwordValidation.js';

const ROLE_TO_TEMPLATE = {
  admin: 'administrador_operativo',
  coach: 'coach',
  staff: 'coach',
  medico: 'personal_clinico',
  personal: 'recepcion',
  asistente: 'recepcion',
  invitado: 'solo_lectura',
};

export function createCrearUsuarioHandler(deps = {}) {
  const getAdminAuth = () => deps.adminAuth || adminAuth;
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;
  const serverTimestamp = () =>
    deps.serverTimestamp
      ? deps.serverTimestamp()
      : admin.firestore.FieldValue.serverTimestamp();

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'configuracion.users.manage');
    if (!actor) return;

    const authSvc = getAdminAuth();
    const dbSvc = getAdminDb();

    if (!authSvc || !dbSvc) {
      return res.status(500).json({ error: 'Firebase Admin SDK no disponible en el servidor.' });
    }

    try {
      const body = req.body || {};

      if (body.isMaster === true) {
        return res.status(403).json({
          error: 'No está permitido crear cuentas MASTER desde este endpoint.',
        });
      }

      const { nombre, email, password, rol } = body;

      if (!nombre || !email || !password || !rol) {
        return res.status(400).json({
          error: 'Faltan campos requeridos: nombre, email, password, rol',
        });
      }

      const rolesValidos = Object.keys(ROLE_TO_TEMPLATE);
      if (!rolesValidos.includes(rol)) {
        return res.status(400).json({
          error: `Rol inválido. Los roles válidos son: ${rolesValidos.join(', ')}`,
        });
      }

      // Solo una cuenta MASTER puede crear usuarios con permisos heredados vía rol en /configuracion
      if (actor.isMaster !== true) {
        return res.status(403).json({
          error: 'Solo una cuenta MASTER puede crear cuentas y asignar roles con permisos desde Configuración.',
        });
      }

      const cleanEmail = String(email).trim().toLowerCase();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return res.status(400).json({ error: 'Formato de email inválido' });
      }

      const passwordCheck = validateCustomPassword(password, null, cleanEmail);
      if (!passwordCheck.valid) {
        return res.status(400).json({ error: passwordCheck.errors[0] });
      }

      const templateId = ROLE_TO_TEMPLATE[rol];
      const initialPermissions = getTemplatePermissions(templateId);

      const delegation = validatePermissionDelegation({
        actorIsMaster: actor.isMaster,
        actorUid: actor.uid,
        targetUid: null,
        actorPermissions: actor.permissions,
        previousPermissions: {},
        nextPermissions: initialPermissions,
        requireMasterOnly: true,
      });
      if (!delegation.allowed) {
        return res.status(403).json({ error: delegation.reason });
      }

      const hasFinanzas = Object.keys(initialPermissions).some((k) => k.startsWith('finanzas.'));
      const nowIso = new Date().toISOString();

      const userRecord = await authSvc.createUser({
        email: cleanEmail,
        password,
        displayName: String(nombre).trim(),
        emailVerified: false,
      });

      try {
        await authSvc.setCustomUserClaims(userRecord.uid, {
          isMaster: false,
          permissionModelVersion: 2,
        });

        const userData = {
          uid: userRecord.uid,
          nombre: String(nombre).trim(),
          email: cleanEmail,
          rol,
          role: deriveLegacyFinanzasRole(initialPermissions),
          sistema: 'eliseos_core',
          sistemas: hasFinanzas ? ['eliseos_core', 'eliseos_financiero'] : ['eliseos_core'],
          activo: true,
          isMaster: false,
          permissionModelVersion: 2,
          permissionTemplate: templateId,
          permissions: initialPermissions,
          creadoPor: actor.email,
          creadoPorUid: actor.uid,
          fechaCreacion: serverTimestamp(),
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        await dbSvc.collection('users').doc(userRecord.uid).set(userData);

        await dbSvc.collection('permissionAuditLogs').add({
          action: 'user_created_from_configuracion',
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: userRecord.uid,
          newTemplate: templateId,
          newPermissions: initialPermissions,
          timestamp: nowIso,
        });
      } catch (firestoreErr) {
        try {
          await authSvc.deleteUser(userRecord.uid);
        } catch (rollbackErr) {
          console.error('[api/crear-usuario] Error en rollback:', rollbackErr?.code || rollbackErr?.message);
        }
        throw firestoreErr;
      }

      return res.status(201).json({
        success: true,
        message: 'Usuario creado exitosamente',
        usuario: {
          uid: userRecord.uid,
          nombre: String(nombre).trim(),
          email: cleanEmail,
          rol,
          isMaster: false,
          permissionTemplate: templateId,
        },
      });
    } catch (error) {
      console.error('[api/crear-usuario] Error:', error?.code || error?.message);

      if (error.code === 'auth/email-already-exists' || error.code === 'auth/email-already-in-use') {
        return res.status(409).json({
          error: 'Ya existe un usuario con este email',
        });
      }
      if (error.code === 'auth/invalid-email') {
        return res.status(400).json({ error: 'El formato del email es inválido' });
      }
      if (error.code === 'auth/invalid-password' || error.code === 'auth/weak-password') {
        return res.status(400).json({ error: 'La contraseña no cumple los requisitos mínimos.' });
      }

      return res.status(500).json({
        error: 'Error interno del servidor al crear usuario',
      });
    }
  };
}

export default createCrearUsuarioHandler();
