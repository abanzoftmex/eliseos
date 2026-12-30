import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../../lib/portalAuth.js';

function toISO(ts) {
  if (!ts) return null;
  if (typeof ts === 'string') return ts;
  if (typeof ts?.toDate === 'function') return ts.toDate().toISOString();
  if (ts instanceof Date) return ts.toISOString();
  return null;
}

function sortByDate(a, b) {
  return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
}

export function createPortalClinicaListHandler(deps = {}) {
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
      const userId = session.userId;

      const [consultasSnap, rapidasSnap, clienteNotasSnap, atletaNotasSnap] = await Promise.all([
        dbSvc.collection('consultas').where('clienteId', '==', userId).get(),
        dbSvc.collection('consultasRapidas').where('clienteId', '==', userId).get(),
        dbSvc
          .collection('clientes')
          .doc(userId)
          .collection('notasClinicas')
          .get()
          .catch(() => ({ docs: [] })),
        dbSvc
          .collection('atletas')
          .doc(userId)
          .collection('notasClinicas')
          .get()
          .catch(() => ({ docs: [] })),
      ]);

      const fichasMedicas = [];
      const fichasDeportivas = [];

      for (const docSnap of consultasSnap.docs || []) {
        const d = docSnap.data() || {};
        const answers = d.answers || {};
        const base = {
          id: docSnap.id,
          createdAt: toISO(d.createdAt),
          updatedAt: toISO(d.updatedAt),
          status: d.status || null,
        };

        if (d.type === 'normal') {
          fichasMedicas.push({
            ...base,
            fechaEvaluacion: answers.fechaEvaluacion || null,
            numeroExpediente: answers.numeroExpediente || null,
            diagnosticoMedico: answers.diagnosticoMedico || null,
            recopilacionHechos: answers.recopilacionHechos || null,
            tipoPadecimiento: answers.tipoPadecimiento || null,
            descripcionPadecimiento: answers.descripcionPadecimiento || null,
            antecedentesHeredofamiliares: answers.antecedentesHeredofamiliares || null,
          });
        } else if (d.type === 'atleta') {
          fichasDeportivas.push({
            ...base,
            fechaEvaluacion: answers.fechaEvaluacion || null,
            numeroExpediente: answers.numeroExpediente || null,
            objetivoPersonal: answers.objetivoPersonal || null,
            altura: answers.altura || null,
            peso: answers.peso || null,
            imc: answers.imc || null,
            grasaCorporal: answers.grasaCorporal || null,
            musculoEsqueletico: answers.musculoEsqueletico || null,
            dolorMolestiaActual: answers.dolorMolestiaActual || null,
            alimentacion: answers.alimentacion || null,
            hidratacion: answers.hidratacion || null,
          });
        }
      }

      fichasMedicas.sort(sortByDate);
      fichasDeportivas.sort(sortByDate);

      const consultasRapidas = (rapidasSnap.docs || []).map((docSnap) => {
        const d = docSnap.data() || {};
        return {
          id: docSnap.id,
          createdAt: toISO(d.createdAt),
          updatedAt: toISO(d.updatedAt),
          fechaEvaluacion: d.fechaEvaluacion || null,
          numeroExpediente: d.numeroExpediente || null,
          motivoConsulta: d.motivoConsulta || null,
          tipoPadecimiento: d.tipoPadecimiento || null,
          descripcion: d.descripcion || null,
          antecedentes: d.antecedentes || null,
          exploracionFisica: d.exploracionFisica || null,
          diagnosticoMedico: d.diagnosticoMedico || null,
        };
      });
      consultasRapidas.sort(sortByDate);

      const processNota = (docSnap) => {
        const d = docSnap.data() || {};
        return {
          id: docSnap.id,
          fecha: toISO(d.fecha),
          hora: d.hora || null,
          numeroSesion: d.numeroSesion || null,
          subjetivo: d.subjetivo || '',
          objetivo: d.objetivo || '',
          evaluacion: d.evaluacion || '',
          planTerapeutico: d.planTerapeutico || '',
          createdAt: toISO(d.createdAt),
          updatedAt: toISO(d.updatedAt),
        };
      };

      const notasClinicas = [
        ...(clienteNotasSnap.docs || []).map(processNota),
        ...(atletaNotasSnap.docs || []).map(processNota),
      ].sort((a, b) => new Date(b.fecha || b.createdAt || 0) - new Date(a.fecha || a.createdAt || 0));

      return res.status(200).json({ notasClinicas, fichasMedicas, fichasDeportivas, consultasRapidas });
    } catch (error) {
      console.error('Error en clinica portal:', error?.message);
      return res.status(500).json({ error: 'Error interno al cargar historial clínico' });
    }
  };
}

export default createPortalClinicaListHandler();
