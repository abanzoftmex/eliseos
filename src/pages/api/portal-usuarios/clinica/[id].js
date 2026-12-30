import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../../lib/portalAuth.js';
import { isSafeDocId } from '../../../../../lib/server/inputValidation.js';

const ALLOWED_TIPOS = new Set(['rapida', 'medica', 'deportiva']);

function toISO(ts) {
  if (!ts) return null;
  if (typeof ts === 'string') return ts;
  if (typeof ts?.toDate === 'function') return ts.toDate().toISOString();
  if (ts instanceof Date) return ts.toISOString();
  return null;
}

export function createPortalClinicaByIdHandler(deps = {}) {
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
      const { id, tipo } = req.query || {};
      if (!isSafeDocId(id)) {
        return res.status(400).json({ error: 'ID inválido o requerido' });
      }
      const cleanId = id.trim();

      if (tipo !== undefined && tipo !== '' && !ALLOWED_TIPOS.has(String(tipo))) {
        return res.status(400).json({ error: 'Tipo de registro clínico no válido' });
      }

      const collectionName = tipo === 'rapida' ? 'consultasRapidas' : 'consultas';
      const snap = await dbSvc.collection(collectionName).doc(cleanId).get();

      if (!snap.exists) {
        return res.status(404).json({ error: 'Registro no encontrado' });
      }

      const data = snap.data() || {};

      // Verificar estrictamente que pertenece al usuario autenticado (anti-IDOR)
      if (String(data.clienteId || '') !== String(session.userId)) {
        return res.status(403).json({ error: 'Acceso no autorizado' });
      }

      const record = {
        id: snap.id,
        tipo: tipo || (data.type === 'atleta' ? 'deportiva' : 'medica'),
        createdAt: toISO(data.createdAt),
        updatedAt: toISO(data.updatedAt),
        status: data.status || null,
      };

      if (tipo === 'rapida') {
        Object.assign(record, {
          fechaEvaluacion: data.fechaEvaluacion || null,
          numeroExpediente: data.numeroExpediente || null,
          datosPersonales: data.datosPersonales || null,
          motivoConsulta: data.motivoConsulta || null,
          tipoPadecimiento: data.tipoPadecimiento || null,
          descripcion: data.descripcion || null,
          antecedentes: data.antecedentes || null,
          exploracionFisica: data.exploracionFisica || null,
          diagnosticoMedico: data.diagnosticoMedico || null,
        });
      } else {
        record.answers = data.answers || {};
      }

      return res.status(200).json({ record });
    } catch (error) {
      console.error('Error en clinica/[id]:', error?.message);
      return res.status(500).json({ error: 'Error interno al cargar el registro' });
    }
  };
}

export default createPortalClinicaByIdHandler();
