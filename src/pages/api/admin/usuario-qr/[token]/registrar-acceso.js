import { collection, addDoc, getDocs, query, where, serverTimestamp } from 'firebase/firestore';
import { db } from '../../../../../../lib/firebase';
import { requirePermission } from '../../../../../../lib/server/requirePermission';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const actor = await requirePermission(req, res, 'accesos.register');
  if (!actor) return;

  const { token } = req.query;
  const { registradoPor } = req.body || {};
  const finalRegistradoPor = registradoPor || actor.nombre || actor.email;

  if (!token) return res.status(400).json({ error: 'Token requerido' });

  try {
    // Resolver userId y nombre desde el qrToken
    const [clientesSnap, atletasSnap] = await Promise.all([
      getDocs(query(collection(db, 'clientes'), where('qrToken', '==', token))),
      getDocs(query(collection(db, 'atletas'),  where('qrToken', '==', token))),
    ]);

    let userId = null, userType = null, userName = null;

    if (!clientesSnap.empty) {
      const d = clientesSnap.docs[0];
      userId   = d.id;
      userType = 'cliente';
      const ud = d.data();
      userName = `${ud.nombre || ''} ${ud.apellidoPaterno || ''} ${ud.apellidoMaterno || ''}`.trim();
    } else if (!atletasSnap.empty) {
      const d = atletasSnap.docs[0];
      userId   = d.id;
      userType = 'atleta';
      const ud = d.data();
      userName = `${ud.nombre || ''} ${ud.apellidoPaterno || ''} ${ud.apellidoMaterno || ''}`.trim();
    }

    if (!userId) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    const acceso = await addDoc(collection(db, 'accesos'), {
      userId,
      userType,
      userName,
      qrToken:           token,
      registradoPor:     finalRegistradoPor,
      registradoPorUid:  actor.uid,
      registradoPorRole: actor.rol,
      timestamp:         serverTimestamp(),
    });

    return res.status(201).json({ ok: true, accesoId: acceso.id });
  } catch (error) {
    console.error('Error registrando acceso:', error);
    return res.status(500).json({ error: 'Error al registrar acceso' });
  }
}
