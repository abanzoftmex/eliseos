import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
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

export default async function handler(req, res) {
  const { id } = req.query;
  const cleanId = String(id || '').trim();

  if (!cleanId) {
    return res.status(400).json({
      success: false,
      error: 'ID de usuario requerido',
    });
  }

  const requiredPerm = req.method === 'GET' ? 'clientes.view' : 'clientes.edit';
  const actor = await requirePermission(req, res, requiredPerm);
  if (!actor) return;

  try {
    const member = await getMemberById(cleanId, adminDb);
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
        const matches = await findAllPortalUsersByEmail(nextEmail, adminDb);
        if (matches.some((m) => m.userId !== cleanId)) {
          return res.status(409).json({
            success: false,
            error: 'Ya existe otro miembro registrado con este correo electrónico.',
          });
        }
      }

      const nowIso = new Date().toISOString();
      const nextStatus = status || member.data.status || 'active';
      const nextActive = nextStatus !== 'inactive';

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
        foto: foto || '',
        updatedAt: nowIso,
      };

      await adminDb.collection(member.collectionName).doc(cleanId).update(updateData);

      if (emailChanged) {
        const cred = await getPortalCredentials(cleanId, adminDb);
        if (cred) {
          await adminDb.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(cleanId).update({
            email: nextEmail,
            updatedAt: nowIso,
          });
        }
        const revoked = await revokeAllPortalSessionsForUser(cleanId, 'email_changed', adminDb);
        await logMemberAccessAudit(
          {
            action: 'member_email_changed',
            clienteId: cleanId,
            actor,
            details: { previousEmail: prevEmail, newEmail: nextEmail, revokedSessions: revoked },
          },
          adminDb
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
}
