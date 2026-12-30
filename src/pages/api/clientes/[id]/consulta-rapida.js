import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../../../../core/firebase/admin.js';
import { requirePermission } from '../../../../../lib/server/requirePermission.js';
import { isSafeDocId, sanitizeString } from '../../../../../lib/server/inputValidation.js';
import {
  applyNoStoreHeaders,
  resolveMemberAdmin,
  serializeFirestoreValue,
} from '../../../../../lib/server/memberLookupAdmin.js';

const DATOS_PERSONALES_KEYS = [
  'nombre',
  'apellidoPaterno',
  'apellidoMaterno',
  'edad',
  'fechaNacimiento',
  'genero',
  'ladoDominante',
  'ocupacion',
  'contacto',
  'contactoEmergencia',
];

const MOTIVO_CONSULTA_KEYS = [
  'enfermedad',
  'accidente',
  'urgencia',
  'segundaOpinion',
];

const TIPO_PADECIMIENTO_BOOL_KEYS = ['congenito', 'adquirido', 'agudo', 'cronico'];
const TIPO_PADECIMIENTO_STR_KEYS = ['fechaPadecimiento', 'fechaDx'];

/**
 * Construye un payload estrictamente filtrado (whitelist) para actualizar consultas rápidas.
 * Nunca acepta `clienteId`, `createdAt`, `updatedAt`, `id` ni campos arbitrarios/privilegiados.
 */
export function buildAllowedConsultaRapidaUpdate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const allowed = {};

  if (data.fechaEvaluacion !== undefined) {
    allowed.fechaEvaluacion = sanitizeString(data.fechaEvaluacion, 64);
  }
  if (data.numeroExpediente !== undefined) {
    allowed.numeroExpediente = sanitizeString(data.numeroExpediente, 64);
  }
  if (data.datosPersonales && typeof data.datosPersonales === 'object' && !Array.isArray(data.datosPersonales)) {
    const cleanDatos = {};
    for (const k of DATOS_PERSONALES_KEYS) {
      if (data.datosPersonales[k] !== undefined) {
        cleanDatos[k] = sanitizeString(data.datosPersonales[k], 200);
      }
    }
    allowed.datosPersonales = cleanDatos;
  }
  if (data.motivoConsulta && typeof data.motivoConsulta === 'object' && !Array.isArray(data.motivoConsulta)) {
    const cleanMotivo = {};
    for (const k of MOTIVO_CONSULTA_KEYS) {
      if (data.motivoConsulta[k] !== undefined) {
        cleanMotivo[k] = Boolean(data.motivoConsulta[k]);
      }
    }
    allowed.motivoConsulta = cleanMotivo;
  }
  if (data.tipoPadecimiento && typeof data.tipoPadecimiento === 'object' && !Array.isArray(data.tipoPadecimiento)) {
    const cleanTipo = {};
    for (const k of TIPO_PADECIMIENTO_BOOL_KEYS) {
      if (data.tipoPadecimiento[k] !== undefined) {
        cleanTipo[k] = Boolean(data.tipoPadecimiento[k]);
      }
    }
    for (const k of TIPO_PADECIMIENTO_STR_KEYS) {
      if (data.tipoPadecimiento[k] !== undefined) {
        cleanTipo[k] = sanitizeString(data.tipoPadecimiento[k], 64);
      }
    }
    allowed.tipoPadecimiento = cleanTipo;
  }
  if (data.descripcion !== undefined) {
    allowed.descripcion = sanitizeString(data.descripcion, 5000);
  }
  if (data.antecedentes !== undefined) {
    allowed.antecedentes = sanitizeString(data.antecedentes, 5000);
  }
  if (data.exploracionFisica !== undefined) {
    allowed.exploracionFisica = sanitizeString(data.exploracionFisica, 5000);
  }
  if (data.diagnosticoMedico !== undefined) {
    allowed.diagnosticoMedico = sanitizeString(data.diagnosticoMedico, 5000);
  }

  return allowed;
}

export function createConsultaRapidaHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;
  const serverTimestamp = deps.serverTimestamp || (() => FieldValue.serverTimestamp());

  async function getConsultasRapidas(clienteId, res) {
    try {
      const querySnapshot = await dbSvc
        .collection('consultasRapidas')
        .where('clienteId', '==', clienteId)
        .get();

      const consultas = querySnapshot.docs.map((d) => {
        const docData = d.data() || {};
        return {
          id: d.id,
          ...serializeFirestoreValue(docData),
          createdAt: serializeFirestoreValue(docData.createdAt) || null,
          updatedAt: serializeFirestoreValue(docData.updatedAt) || null,
        };
      });

      consultas.sort((a, b) => {
        const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return bTime - aTime;
      });

      return res.status(200).json({
        success: true,
        consultas,
      });
    } catch (error) {
      console.error('Error getting consultas rápidas:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error al obtener las consultas rápidas',
      });
    }
  }

  async function createConsultaRapida(clienteId, data, actor, res) {
    try {
      const body = data || {};
      const {
        fechaEvaluacion,
        numeroExpediente,
        datosPersonales,
        motivoConsulta,
        tipoPadecimiento,
        descripcion,
        antecedentes,
        exploracionFisica,
        diagnosticoMedico,
      } = body;

      if (!fechaEvaluacion) {
        return res.status(400).json({
          success: false,
          error: 'La fecha de evaluación es requerida',
        });
      }

      const member = await resolveMemberAdmin(clienteId, dbSvc);
      if (!member) {
        return res.status(404).json({
          success: false,
          error: 'Cliente no encontrado',
        });
      }

      const consultaData = {
        clienteId,
        fechaEvaluacion: sanitizeString(fechaEvaluacion, 64),
        numeroExpediente: sanitizeString(numeroExpediente, 64),
        datosPersonales: {
          nombre: sanitizeString(datosPersonales?.nombre, 200),
          apellidoPaterno: sanitizeString(datosPersonales?.apellidoPaterno, 200),
          apellidoMaterno: sanitizeString(datosPersonales?.apellidoMaterno, 200),
          edad: sanitizeString(datosPersonales?.edad, 20),
          fechaNacimiento: sanitizeString(datosPersonales?.fechaNacimiento, 64),
          genero: sanitizeString(datosPersonales?.genero, 64),
          ladoDominante: sanitizeString(datosPersonales?.ladoDominante, 64),
          ocupacion: sanitizeString(datosPersonales?.ocupacion, 200),
          contacto: sanitizeString(datosPersonales?.contacto, 100),
          contactoEmergencia: sanitizeString(datosPersonales?.contactoEmergencia, 200),
        },
        motivoConsulta: {
          enfermedad: Boolean(motivoConsulta?.enfermedad),
          accidente: Boolean(motivoConsulta?.accidente),
          urgencia: Boolean(motivoConsulta?.urgencia),
          segundaOpinion: Boolean(motivoConsulta?.segundaOpinion),
        },
        tipoPadecimiento: {
          congenito: Boolean(tipoPadecimiento?.congenito),
          adquirido: Boolean(tipoPadecimiento?.adquirido),
          agudo: Boolean(tipoPadecimiento?.agudo),
          cronico: Boolean(tipoPadecimiento?.cronico),
          fechaPadecimiento: sanitizeString(tipoPadecimiento?.fechaPadecimiento, 64),
          fechaDx: sanitizeString(tipoPadecimiento?.fechaDx, 64),
        },
        descripcion: sanitizeString(descripcion, 5000),
        antecedentes: sanitizeString(antecedentes, 5000),
        exploracionFisica: sanitizeString(exploracionFisica, 5000),
        diagnosticoMedico: sanitizeString(diagnosticoMedico, 5000),
        createdByUid: actor?.uid || null,
        updatedByUid: actor?.uid || null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const docRef = await dbSvc.collection('consultasRapidas').add(consultaData);

      return res.status(201).json({
        success: true,
        message: 'Consulta rápida creada exitosamente',
        consultaId: docRef.id,
      });
    } catch (error) {
      console.error('Error creating consulta rápida:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error al crear la consulta rápida',
      });
    }
  }

  async function updateConsultaRapida(clienteId, data, actor, res) {
    try {
      const body = data || {};
      const { consultaId } = body;

      if (!isSafeDocId(consultaId)) {
        return res.status(400).json({
          success: false,
          error: 'ID de consulta inválido o requerido',
        });
      }

      const consultaRef = dbSvc.collection('consultasRapidas').doc(consultaId.trim());
      const consultaSnap = await consultaRef.get();

      if (!consultaSnap.exists) {
        return res.status(404).json({
          success: false,
          error: 'Consulta rápida no encontrada',
        });
      }

      // SEC-13: verificar pertenencia de la consulta al cliente de la ruta (anti-IDOR)
      const existingData = consultaSnap.data() || {};
      if (String(existingData.clienteId || '') !== String(clienteId)) {
        return res.status(403).json({
          success: false,
          error: 'La consulta no pertenece al cliente especificado.',
        });
      }

      const allowedUpdate = buildAllowedConsultaRapidaUpdate(body);
      if (Object.keys(allowedUpdate).length === 0) {
        return res.status(400).json({
          success: false,
          error: 'No se proporcionaron campos válidos para actualizar.',
        });
      }

      await consultaRef.update({
        ...allowedUpdate,
        updatedByUid: actor?.uid || null,
        updatedAt: serverTimestamp(),
      });

      return res.status(200).json({
        success: true,
        message: 'Consulta rápida actualizada exitosamente',
      });
    } catch (error) {
      console.error('Error updating consulta rápida:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error al actualizar la consulta rápida',
      });
    }
  }

  async function deleteConsultaRapida(clienteId, data, res) {
    try {
      const body = data || {};
      const { consultaId } = body;

      if (!isSafeDocId(consultaId)) {
        return res.status(400).json({
          success: false,
          error: 'ID de consulta inválido o requerido',
        });
      }

      const consultaRef = dbSvc.collection('consultasRapidas').doc(consultaId.trim());
      const consultaSnap = await consultaRef.get();

      if (!consultaSnap.exists) {
        return res.status(404).json({
          success: false,
          error: 'Consulta rápida no encontrada',
        });
      }

      // SEC-13: verificar pertenencia de la consulta al cliente de la ruta (anti-IDOR)
      const existingData = consultaSnap.data() || {};
      if (String(existingData.clienteId || '') !== String(clienteId)) {
        return res.status(403).json({
          success: false,
          error: 'La consulta no pertenece al cliente especificado.',
        });
      }

      await consultaRef.delete();

      return res.status(200).json({
        success: true,
        message: 'Consulta rápida eliminada exitosamente',
      });
    } catch (error) {
      console.error('Error deleting consulta rápida:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error al eliminar la consulta rápida',
      });
    }
  }

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    const { id: clienteId } = req.query || {};

    if (!isSafeDocId(clienteId)) {
      return res.status(400).json({ success: false, error: 'ID de cliente inválido o requerido' });
    }
    const cleanClienteId = clienteId.trim();

    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) {
      return res.status(405).json({ success: false, error: 'Método no permitido' });
    }

    const requiredPerm = req.method === 'GET' ? 'clientes.clinical.view' : 'clientes.clinical.edit';
    const actor = await checkPermission(req, res, requiredPerm);
    if (!actor) return;

    try {
      switch (req.method) {
        case 'GET':
          return await getConsultasRapidas(cleanClienteId, res);
        case 'POST':
          return await createConsultaRapida(cleanClienteId, req.body, actor, res);
        case 'PUT':
          return await updateConsultaRapida(cleanClienteId, req.body, actor, res);
        case 'DELETE':
          return await deleteConsultaRapida(cleanClienteId, req.body, res);
        default:
          return res.status(405).json({ success: false, error: 'Método no permitido' });
      }
    } catch (error) {
      console.error('Error in consulta-rapida API:', error?.message);
      return res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
  };
}

export default createConsultaRapidaHandler();
