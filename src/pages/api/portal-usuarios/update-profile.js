import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import { sanitizeString } from '../../../../lib/server/inputValidation.js';

// Whitelist estricta de campos que el miembro puede editar desde su portal
export const PORTAL_ALLOWED_PROFILE_FIELDS = [
  'telefonoContacto',
  'telefonoEmergencia',
  'nombreContactoEmergencia',
  'ocupacion',
  'genero',
  'ladoDominante',
];

function parseFullName(rawName) {
  const clean = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 2 || clean.length > 120) {
    return null;
  }
  const parts = clean.split(' ');
  if (parts.length === 1) {
    return { nombre: parts[0] };
  }
  if (parts.length === 2) {
    return { nombre: parts[0], apellidoPaterno: parts[1], apellidoMaterno: '' };
  }
  return {
    nombre: parts.slice(0, -2).join(' '),
    apellidoPaterno: parts[parts.length - 2],
    apellidoMaterno: parts[parts.length - 1],
  };
}

export function createPortalUpdateProfileHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;

  return async function handler(req, res) {
    if (req.method !== 'PATCH') {
      return res.status(405).json({ error: 'Metodo no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const session = await requireSession(req, res, dbSvc);
    if (!session) return;

    try {
      const body = req.body || {};
      const updates = {};

      for (const field of PORTAL_ALLOWED_PROFILE_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(body, field) && body[field] !== undefined) {
          updates[field] = sanitizeString(body[field], 200);
        }
      }

      if (Object.prototype.hasOwnProperty.call(body, 'name') && body.name !== undefined) {
        const parsed = parseFullName(body.name);
        if (!parsed) {
          return res.status(400).json({
            error: 'El nombre debe tener entre 2 y 120 caracteres.',
          });
        }
        Object.assign(updates, parsed);
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'No hay campos validos para actualizar' });
      }

      const userCollection = session.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const targetRef = dbSvc.collection(userCollection).doc(session.userId);
      const snap = await targetRef.get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      await targetRef.update({
        ...updates,
        updatedAt: FieldValue.serverTimestamp(),
      });

      return res.status(200).json({ ok: true, updated: updates });
    } catch (error) {
      console.error('Error actualizando perfil portal:', error?.message);
      return res.status(500).json({ error: 'Error al guardar los cambios' });
    }
  };
}

export default createPortalUpdateProfileHandler();
