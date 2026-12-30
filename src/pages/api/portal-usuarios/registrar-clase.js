import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import { isSafeDocId } from '../../../../lib/server/inputValidation.js';
import {
  isValidDateStr,
  isPastDateStr,
  isClassSlotInPast,
} from '../../../utils/activityScheduleUtils.js';

export function createPortalRegistrarClaseHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const session = await requireSession(req, res, dbSvc);
    if (!session) return;

    const { classId, targetDate } = req.body || {};
    if (!isSafeDocId(classId) || !targetDate) {
      return res.status(400).json({ error: 'ID de clase válido y fecha son requeridos' });
    }

    const cleanClassId = classId.trim();
    const cleanDate = String(targetDate).trim();
    if (!isValidDateStr(cleanDate)) {
      return res.status(400).json({ error: 'Formato de fecha inválido (esperado YYYY-MM-DD).' });
    }

    if (isPastDateStr(cleanDate)) {
      return res.status(400).json({ error: 'No es posible reservar clases en fechas pasadas.' });
    }

    try {
      const userCollection = session.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const classRef = dbSvc.collection('clases').doc(cleanClassId);
      const userRef = dbSvc.collection(userCollection).doc(session.userId);
      const slotCounterRef = classRef.collection('cuposPorFecha').doc(cleanDate);

      // Verificación preliminar de clase y horario antes de abrir la transacción
      const preClassSnap = await classRef.get();
      if (!preClassSnap.exists) {
        return res.status(404).json({ error: 'Clase no encontrada' });
      }
      const preClassData = preClassSnap.data() || {};
      if (preClassData.status === 'cancelada') {
        return res.status(400).json({ error: 'Esta clase fue cancelada y no admite reservas.' });
      }

      // Autorización sobre la clase: nunca permite inscribirse en sesiones privadas asignadas a otro miembro
      const isMySpecificClass = preClassData.clienteAsignado === session.userId;
      const isAssignedToOther =
        Boolean(preClassData.clienteAsignado) && preClassData.clienteAsignado !== session.userId;
      const isGroupClass =
        Number(preClassData.maxParticipantes ?? 0) > 1 ||
        (preClassData.tipo === 'grupal' && !preClassData.clienteAsignado);
      if (isAssignedToOther || (!isGroupClass && !isMySpecificClass)) {
        return res.status(403).json({
          error: 'No tienes autorización para inscribirte en esta sesión privada.',
        });
      }

      const slotHora =
        preClassData.modoProgramacion === 'especifica'
          ? preClassData.fechasEspecificas?.find((f) => f?.fecha === cleanDate)?.hora ||
            preClassData.horaEspecifica
          : preClassData.horaInicio;
      if (isClassSlotInPast(cleanDate, slotHora)) {
        return res.status(400).json({
          error: 'Esta sesión ya comenzó o finalizó y no admite reservas.',
        });
      }

      // Conteo inicial desde collectionGroup si aún no existe el documento de cupo por fecha
      let initialEnrolledForDate = 0;
      const preSlotSnap = await slotCounterRef.get();
      if (!preSlotSnap.exists) {
        try {
          const cgSnap = await dbSvc
            .collectionGroup('clasesAsignadas')
            .where('idClase', '==', cleanClassId)
            .get();
          initialEnrolledForDate = (cgSnap.docs || []).filter((d) => {
            const dData = d.data() || {};
            const matchesDate =
              dData.fechaAsignacionString === cleanDate || dData.fechaEvaluacion === cleanDate;
            return matchesDate && dData.estado !== 'cancelada';
          }).length;
        } catch {
          initialEnrolledForDate = 0;
        }
      }

      // Transacción atómica para impedir overbooking y doble inscripción concurrente
      const txResult = await dbSvc.runTransaction(async (tx) => {
        const [classSnap, userSnap, slotSnap, existingUserClassSnap] = await Promise.all([
          tx.get(classRef),
          tx.get(userRef),
          tx.get(slotCounterRef),
          tx.get(
            userRef
              .collection('clasesAsignadas')
              .where('idClase', '==', cleanClassId)
              .where('fechaAsignacionString', '==', cleanDate)
          ),
        ]);

        if (!classSnap.exists) {
          return { status: 404, body: { error: 'Clase no encontrada' } };
        }
        if (!userSnap.exists) {
          return { status: 404, body: { error: 'Usuario no encontrado' } };
        }

        const classData = classSnap.data() || {};
        if (classData.status === 'cancelada') {
          return { status: 400, body: { error: 'Esta clase fue cancelada y no admite reservas.' } };
        }

        const alreadyEnrolled = (existingUserClassSnap.docs || []).some(
          (d) => d.data()?.estado !== 'cancelada'
        );
        if (alreadyEnrolled) {
          return {
            status: 400,
            body: { error: 'Ya estás registrado en esta clase para este día' },
          };
        }

        const maxParticipantes = Number(classData.maxParticipantes || 0);
        const currentCount = slotSnap.exists
          ? Number(slotSnap.data()?.enrolledCount || 0)
          : initialEnrolledForDate;

        if (maxParticipantes > 0 && currentCount >= maxParticipantes) {
          return {
            status: 400,
            body: {
              error: `Esta clase está llena para este día (${currentCount}/${maxParticipantes} cupos ocupados)`,
            },
          };
        }

        const assignmentRef = userRef.collection('clasesAsignadas').doc();
        const assignmentDoc = {
          idClase: cleanClassId,
          nombre: classData.nombre || '',
          precio: Number(classData.precio || 0),
          fechaAsignacion: FieldValue.serverTimestamp(),
          estado: 'activa',
          notas: 'Registro desde portal (sesión específica)',
          origenRegistro: 'portal',
          fechaAsignacionString: cleanDate,
          fechaEvaluacion: cleanDate,
          tipoAsignacion: 'sesion_unica',
        };

        tx.set(assignmentRef, assignmentDoc);
        tx.set(
          slotCounterRef,
          {
            classId: cleanClassId,
            fecha: cleanDate,
            enrolledCount: currentCount + 1,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        tx.update(classRef, {
          participantesActuales: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return {
          status: 200,
          body: {
            success: true,
            message: 'Te has registrado exitosamente',
            assignmentId: assignmentRef.id,
          },
        };
      });

      return res.status(txResult.status).json(txResult.body);
    } catch (error) {
      console.error('Error en registrar-clase:', error?.message);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  };
}

export default createPortalRegistrarClaseHandler();
