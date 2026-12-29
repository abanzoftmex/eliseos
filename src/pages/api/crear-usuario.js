/**
 * Endpoint: POST /api/crear-usuario (flujo exclusivo de /configuracion para cuentas administrativas/usuarios)
 * - Protegido con `configuracion.users.manage`.
 * - Usa exclusivamente Firebase Admin SDK (nunca Web SDK secundario ni auto-login).
 * - NUNCA otorga privilegios MASTER (un `admin` creado aquí recibe la plantilla `administrador_operativo`).
 * - Incluye compensación si falla la escritura en Firestore.
 */

import { admin, adminAuth, adminDb } from '../../core/firebase/admin';
import { requirePermission } from '../../../lib/server/requirePermission';
import { getTemplatePermissions } from '../../../lib/permissions/templates';
import { deriveLegacyFinanzasRole } from '../../../lib/permissions/resolver';
import { validateCustomPassword } from '../../../lib/permissions/passwordValidation';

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
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const actor = await requirePermission(req, res, 'configuracion.users.manage');
  if (!actor) return;

  if (!adminAuth || !adminDb) {
    return res.status(500).json({ error: 'Firebase Admin SDK no disponible en el servidor.' });
  }

  try {
    const { nombre, email, password, rol } = req.body || {};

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

    // Solo un MASTER puede crear nuevos administradores operativos
    if (rol === 'admin' && actor.isMaster !== true) {
      return res.status(403).json({
        error: 'Solo una cuenta MASTER puede crear administradores.',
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
    const hasFinanzas = Object.keys(initialPermissions).some((k) => k.startsWith('finanzas.'));
    const nowIso = new Date().toISOString();

    const userRecord = await adminAuth.createUser({
      email: cleanEmail,
      password,
      displayName: String(nombre).trim(),
      emailVerified: false,
    });

    try {
      await adminAuth.setCustomUserClaims(userRecord.uid, {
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
        fechaCreacion: admin.firestore.FieldValue.serverTimestamp(),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await adminDb.collection('users').doc(userRecord.uid).set(userData);

      await adminDb.collection('permissionAuditLogs').add({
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
        await adminAuth.deleteUser(userRecord.uid);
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
}
