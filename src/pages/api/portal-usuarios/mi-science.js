import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';

export function createPortalMiScienceHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const session = await requireSession(req, res, dbSvc);
    if (!session) return;

    try {
      const userCollection = session.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const userSnap = await dbSvc.collection(userCollection).doc(session.userId).get();
      if (!userSnap.exists) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      const snap = await dbSvc.collection('clases').get();
      const clases = (snap.docs || [])
        .map((d) => ({ id: d.id, ...(d.data() || {}) }))
        .filter((c) => c.status !== 'cancelada');

      // 1. Clases grupales (maxParticipantes > 1)
      // 2. O sesiones personales asignadas específicamente al usuario en sesión (nunca privadas ajenas)
      const clasesFiltradas = clases
        .filter((c) => {
          const isMySpecificClass = c.clienteAsignado === session.userId;
          const isGroupClass = Number(c.maxParticipantes ?? 0) > 1;
          return isMySpecificClass || isGroupClass;
        })
        .map((clase) => ({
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
      console.error('Error en mi-science:', error?.message);
      return res.status(500).json({ error: 'Error al cargar las clases' });
    }
  };
}

export default createPortalMiScienceHandler();
