import { doc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../../../lib/firebase';
import { getSessionFromRequest } from '../../../../lib/portalAuth';

// Campos que el usuario puede editar desde el portal
const ALLOWED_FIELDS = [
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

export default async function handler(req, res) {
  if (req.method !== 'PATCH') {
    return res.status(405).json({ error: 'Metodo no permitido' });
  }

  try {
    const session = await getSessionFromRequest(req);
    if (!session?.userId) {
      return res.status(401).json({ error: 'Sesion no valida' });
    }

    const body = req.body || {};
    const updates = {};

    for (const field of ALLOWED_FIELDS) {
      if (field in body) {
        const value = body[field];
        updates[field] = typeof value === 'string' ? value.trim() : value;
      }
    }

    if ('name' in body) {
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

    // Intentar en clientes primero, luego atletas (siempre limitado a session.userId)
    const clienteRef = doc(db, 'clientes', session.userId);
    const atletaRef = doc(db, 'atletas', session.userId);

    const clienteSnap = await getDoc(clienteRef);
    const targetRef = clienteSnap.exists() ? clienteRef : atletaRef;

    await updateDoc(targetRef, {
      ...updates,
      updatedAt: serverTimestamp(),
    });

    return res.status(200).json({ ok: true, updated: updates });
  } catch (error) {
    console.error('Error actualizando perfil portal:', error);
    return res.status(500).json({ error: 'Error al guardar los cambios' });
  }
}
