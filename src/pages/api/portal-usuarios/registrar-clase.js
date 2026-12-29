import { doc, getDoc, collection, query, where, getDocs, collectionGroup } from 'firebase/firestore';
import { db } from '../../../../lib/firebase';
import { getSessionFromRequest } from '../../../../lib/portalAuth';
import { getClassById, assignUserToClass } from '../../../../lib/firebase/classesService';
import {
  isValidDateStr,
  isPastDateStr,
  isClassSlotInPast,
} from '../../../utils/activityScheduleUtils';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const session = await getSessionFromRequest(req);
    if (!session?.userId) {
      return res.status(401).json({ error: 'Sesión no válida' });
    }

    const { classId, targetDate } = req.body || {};
    if (!classId || !targetDate) {
      return res.status(400).json({ error: 'ID de clase y fecha requeridos' });
    }

    const cleanDate = String(targetDate).trim();
    if (!isValidDateStr(cleanDate)) {
      return res.status(400).json({ error: 'Formato de fecha inválido (esperado YYYY-MM-DD).' });
    }

    if (isPastDateStr(cleanDate)) {
      return res.status(400).json({ error: 'No es posible reservar clases en fechas pasadas.' });
    }

    // Verificar que la clase existe
    const classResult = await getClassById(classId);
    if (!classResult.success) {
      return res.status(404).json({ error: 'Clase no encontrada' });
    }

    const classData = classResult.class;

    // Validar que el horario de la clase para hoy no haya pasado ya
    const slotHora =
      classData.modoProgramacion === 'especifica'
        ? classData.fechasEspecificas?.find((f) => f?.fecha === cleanDate)?.hora || classData.horaEspecifica
        : classData.horaInicio;
    if (isClassSlotInPast(cleanDate, slotHora)) {
      return res.status(400).json({ error: 'Esta sesión ya comenzó o finalizó y no admite reservas.' });
    }

    // ── Verificar cupo para esta fecha específica ────────────────────────────
    // ── Verificar cupo para esta fecha específica ────────────────────────────
    if (classData.maxParticipantes && classData.maxParticipantes > 0) {
      let enrolledCount = 0;
      try {
        // Consulta directa optimizada por idClase en subcolecciones
        const qClass = query(
          collectionGroup(db, 'clasesAsignadas'),
          where('idClase', '==', classId)
        );
        const snap = await getDocs(qClass);
        enrolledCount = snap.docs.filter(d => {
          const dData = d.data();
          const matchesDate = dData.fechaAsignacionString === targetDate || dData.fechaEvaluacion === targetDate;
          return matchesDate && dData.estado !== 'cancelada';
        }).length;
      } catch (err1) {
        try {
          // Segundo intento: por fecha asignada
          const qDate = query(
            collectionGroup(db, 'clasesAsignadas'),
            where('fechaAsignacionString', '==', targetDate)
          );
          const snapDate = await getDocs(qDate);
          enrolledCount = snapDate.docs.filter(d => d.data().idClase === classId && d.data().estado !== 'cancelada').length;
        } catch (err2) {
          // Fallback seguro inmediato sin escanear sequentialmente toda la base de datos
          console.warn('Fallback cupo:', err2);
          enrolledCount = classData.participantesActuales || 0;
        }
      }

      if (enrolledCount >= classData.maxParticipantes) {
        return res.status(400).json({
          error: `Esta clase está llena para este día (${enrolledCount}/${classData.maxParticipantes} cupos ocupados)`,
        });
      }
    }
    // ────────────────────────────────────────────────────────────────────────

    // Determinar tipo de usuario
    let userType = null;
    const clienteSnap = await getDoc(doc(db, 'clientes', session.userId));
    if (clienteSnap.exists()) {
      userType = 'cliente';
    } else {
      const atletaSnap = await getDoc(doc(db, 'atletas', session.userId));
      if (atletaSnap.exists()) {
        userType = 'atleta';
      }
    }

    if (!userType) return res.status(404).json({ error: 'Usuario no encontrado' });

    // Verificar que no esté ya registrado PARA ESA FECHA
    const userCollection = userType === 'cliente' ? 'clientes' : 'atletas';
    const asignadasRef = collection(db, userCollection, session.userId, 'clasesAsignadas');
    
    // Buscamos registros de esta clase en esta fecha
    const existingQuery = query(
      asignadasRef, 
      where('idClase', '==', classId),
      where('fechaAsignacionString', '==', targetDate)
    );
    const existingSnap = await getDocs(existingQuery);

    if (!existingSnap.empty) {
      return res.status(400).json({ error: 'Ya estás registrado en esta clase para este día' });
    }

    // Registrar al usuario con la fecha específica
    const result = await assignUserToClass(classId, session.userId, userType, {
      notas: 'Registro desde portal (sesión específica)',
      origenRegistro: 'portal',
      fechaAsignacionString: targetDate, // Guardamos la fecha como string para fácil filtrado
      fechaEvaluacion: targetDate,       // Por compatibilidad con otros módulos
      tipoAsignacion: 'sesion_unica'
    });

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Error al registrarte' });
    }

    return res.status(200).json({
      success: true,
      message: 'Te has registrado exitosamente',
      assignmentId: result.assignmentId,
    });
  } catch (error) {
    console.error('Error en registrar-clase:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
}
