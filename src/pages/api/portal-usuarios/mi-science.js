import { doc, getDoc, getDocs, collection, query, where } from 'firebase/firestore';
import { db } from '../../../../lib/firebase';
import { getSessionFromRequest } from '../../../../lib/portalAuth';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const session = await getSessionFromRequest(req);
    if (!session?.userId) {
      return res.status(401).json({ error: 'Sesión no válida' });
    }

    // Obtener sucursales del usuario
    const clienteRef = doc(db, 'clientes', session.userId);
    const clienteSnap = await getDoc(clienteRef);
    let userData = null;

    if (clienteSnap.exists()) {
      userData = clienteSnap.data();
    } else {
      const atletaSnap = await getDoc(doc(db, 'atletas', session.userId));
      if (atletaSnap.exists()) userData = atletaSnap.data();
    }

    if (!userData) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    // Obtener todas las clases activas (no canceladas)
    let clases = [];
    try {
      const snap = await getDocs(
        query(collection(db, 'clases'), where('status', '!=', 'cancelada'))
      );
      clases = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch {
      const snap = await getDocs(collection(db, 'clases'));
      clases = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(c => c.status !== 'cancelada');
    }

    // Filtrar:
    // 1. Clases grupales (maxParticipantes > 1) disponibles en el gimnasio
    // 2. O clases agendadas específicamente para este usuario (clienteAsignado == session.userId)
    const clasesFiltradas = clases
      .filter(c => {
        const isMySpecificClass = c.clienteAsignado === session.userId;
        const isGroupClass = (c.maxParticipantes ?? 0) > 1;
        return isMySpecificClass || isGroupClass;
      })
      .map(clase => ({
        id: clase.id,
        nombre: clase.nombre || '',
        descripcion: clase.descripcion || '',
        tipo: clase.tipo || 'grupal',
        instructor: clase.instructor || '',
        ubicacion: clase.ubicacion || '',
        maxParticipantes: clase.maxParticipantes ?? null,
        participantesActuales: clase.participantesActuales ?? 0,
        duracion: clase.duracion ?? 60,
        precio: clase.precio ?? 0,
        modoProgramacion: clase.modoProgramacion || 'recurrente',
        diasSemana: clase.diasSemana || [],
        horaInicio: clase.horaInicio || '',
        fechaEspecifica: clase.fechaEspecifica || null,
        horaEspecifica: clase.horaEspecifica || null,
        fechasEspecificas: clase.fechasEspecificas || [],
        imageUrl: clase.imageUrl || null,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));

    return res.status(200).json({
      ok: true,
      clases: clasesFiltradas,
    });
  } catch (error) {
    console.error('Error en mi-science:', error);
    return res.status(500).json({ error: 'Error al cargar las clases' });
  }
}
