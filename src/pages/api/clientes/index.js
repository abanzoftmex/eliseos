import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission, requireAnyPermission } from '../../../../lib/server/requirePermission.js';
import {
  applyNoStoreHeaders,
  clampPositiveInt,
  serializeFirestoreValue,
} from '../../../../lib/server/memberLookupAdmin.js';

/**
 * Helper puro (SEC-16): determina si el actor puede recibir resumen clínico (`ultimaConsulta`)
 * y elimina campos clínicos en caso contrario.
 */
export function canActorViewClinicalSummary(actor) {
  return Boolean(actor?.isMaster === true || actor?.permissions?.['clientes.clinical.view'] === true);
}

export function applyClinicalProjectionToClientes(clientes = [], actor) {
  if (canActorViewClinicalSummary(actor)) {
    return clientes;
  }
  return clientes.map((cliente) => {
    const { ultimaConsulta: _uc, ...rest } = cliente || {};
    return rest;
  });
}

async function fetchLatestConsultaForCliente(clienteId, dbSvc) {
  try {
    const snap = await dbSvc
      .collection('consultas')
      .where('clienteId', '==', clienteId)
      .orderBy('updatedAt', 'desc')
      .limit(1)
      .get();
    if (!snap.empty) return snap.docs[0].data() || null;
    return null;
  } catch {
    // Fallback sin índice compuesto (where + orderBy)
    try {
      const snap = await dbSvc.collection('consultas').where('clienteId', '==', clienteId).get();
      if (snap.empty) return null;
      const docs = snap.docs.map((d) => d.data() || {});
      docs.sort((a, b) => {
        const ta = typeof a.updatedAt?.toMillis === 'function' ? a.updatedAt.toMillis() : new Date(a.updatedAt || 0).getTime();
        const tb = typeof b.updatedAt?.toMillis === 'function' ? b.updatedAt.toMillis() : new Date(b.updatedAt || 0).getTime();
        return tb - ta;
      });
      return docs[0] || null;
    } catch {
      return null;
    }
  }
}

export function createClientesIndexHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const checkAnyPermission = deps.requireAnyPermission || requireAnyPermission;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    try {
      if (req.method === 'POST') {
        const actor = await checkPermission(req, res, 'clientes.create');
        if (!actor) return;

        return res.status(400).json({
          success: false,
          error: 'El alta de miembros requiere credenciales de acceso. Utiliza POST /api/clientes/crear-miembro.',
        });
      }

      if (req.method !== 'GET') {
        return res.status(405).json({ error: 'Método no permitido' });
      }

      const actor = await checkAnyPermission(req, res, [
        'clientes.view',
        'ventas.create',
        'clases.enrollments.manage',
        'finanzas.ingresos.view',
        'finanzas.configuracion.manage',
      ]);
      if (!actor) return;

      const {
        search = '',
        page = '1',
        pageSize = '12',
        tipo = '',
        sortBy = 'nombre',
        simple = 'false',
        hasConsulta,
      } = req.query || {};

      const pageNum = clampPositiveInt(page, 1, 1, 10000);
      const pageSizeNum = clampPositiveInt(pageSize, 12, 1, 200);

      // MODO SIMPLE: lista ligera para selectores/buscadores (sin PHI ni secretos)
      if (simple === 'true') {
        const querySnapshot = await dbSvc.collection('clientes').get();
        const clientes = querySnapshot.docs.map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            nombre: data.nombre || '',
            apellidoPaterno: data.apellidoPaterno || '',
            apellidoMaterno: data.apellidoMaterno || '',
            email: data.email || '',
            telefono: data.telefonoContacto || data.telefono || '',
            sucursales: data.sucursales || [],
            esAtleta: Boolean(data.esAtleta),
            deporte: data.deporte || '',
          };
        });

        clientes.sort((a, b) => (a.nombre || '').toLowerCase().localeCompare((b.nombre || '').toLowerCase()));

        return res.status(200).json({
          success: true,
          data: clientes,
          count: clientes.length,
        });
      }

      let clientesSnapshot;
      try {
        clientesSnapshot = await dbSvc.collection('clientes').orderBy('nombre', 'asc').get();
      } catch {
        clientesSnapshot = await dbSvc.collection('clientes').get();
      }

      const clientesData = clientesSnapshot.docs.map((d) => {
        const raw = d.data() || {};
        const { passwordHash: _ph, salt: _s, ...safe } = raw;
        return {
          id: d.id,
          ...serializeFirestoreValue(safe),
        };
      });

      const canViewClinical = canActorViewClinicalSummary(actor);

      let clientesConConsultas = clientesData;
      if (canViewClinical) {
        clientesConConsultas = await Promise.all(
          clientesData.map(async (cliente) => {
            const consultaData = await fetchLatestConsultaForCliente(cliente.id, dbSvc);
            if (!consultaData) return cliente;

            const answers = consultaData.answers || {};
            const diagnostico =
              answers.diagnosticoFisioterapeutico ||
              answers.diagnosticoMedico ||
              answers.diagnosticoMedicoEspecialista ||
              '';
            const objetivo = answers.objetivoPaciente || answers.objetivoPersonal || '';
            const numeroExpediente = answers.numeroExpediente || '';
            const status = consultaData.status || 'completed';

            return {
              ...cliente,
              numeroExpediente,
              ultimaConsulta: {
                diagnostico,
                objetivo,
                numeroExpediente,
                tipo: consultaData.type || 'normal',
                status,
              },
            };
          })
        );
      } else {
        clientesConConsultas = applyClinicalProjectionToClientes(clientesData, actor);
      }

      let resultData = clientesConConsultas;

      if (typeof search === 'string' && search.trim()) {
        const normalize = (text) =>
          (text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

        const searchNorm = normalize(search.trim());
        const searchWords = searchNorm.split(/\s+/).filter(Boolean);

        resultData = resultData.filter((cliente) => {
          const nombreCompleto = normalize(
            `${cliente.nombre || ''} ${cliente.apellidoPaterno || ''} ${cliente.apellidoMaterno || ''}`
          );
          const email = normalize(cliente.email);
          const ocupacion = normalize(cliente.ocupacion);
          const numeroExpediente = normalize(cliente.numeroExpediente);
          const tipoUsuario = cliente.esAtleta || cliente.deporte ? 'atleta' : 'cliente';
          const allWordsInName = searchWords.every((word) => nombreCompleto.includes(word));

          return (
            allWordsInName ||
            email.includes(searchNorm) ||
            ocupacion.includes(searchNorm) ||
            numeroExpediente.includes(searchNorm) ||
            tipoUsuario.includes(searchNorm)
          );
        });
      }

      if (tipo && tipo !== 'todos') {
        resultData = resultData.filter((cliente) => {
          const isAtleta = Boolean(cliente.esAtleta || cliente.deporte);
          return tipo === 'atleta' ? isAtleta : !isAtleta;
        });
      }

      if (canViewClinical && hasConsulta === 'true') {
        resultData = resultData.filter((cliente) => cliente.ultimaConsulta !== undefined);
      } else if (canViewClinical && hasConsulta === 'false') {
        resultData = resultData.filter((cliente) => cliente.ultimaConsulta === undefined);
      }

      if (sortBy === 'numeroExpediente') {
        resultData.sort((a, b) => {
          const numA = a.numeroExpediente || '';
          const numB = b.numeroExpediente || '';
          if (!numA && !numB) return 0;
          if (!numA) return 1;
          if (!numB) return -1;
          const isNumA = !Number.isNaN(Number(numA));
          const isNumB = !Number.isNaN(Number(numB));
          if (isNumA && isNumB) return Number.parseInt(numB, 10) - Number.parseInt(numA, 10);
          return String(numB).localeCompare(String(numA));
        });
      } else {
        resultData.sort((a, b) => {
          const nombreA = `${a.nombre || ''} ${a.apellidoPaterno || ''}`.toLowerCase();
          const nombreB = `${b.nombre || ''} ${b.apellidoPaterno || ''}`.toLowerCase();
          return nombreA.localeCompare(nombreB);
        });
      }

      const totalCount = resultData.length;
      const totalPages = Math.ceil(totalCount / pageSizeNum);
      const startIndex = (pageNum - 1) * pageSizeNum;
      const paginatedData = resultData.slice(startIndex, startIndex + pageSizeNum);

      return res.status(200).json({
        success: true,
        data: paginatedData,
        pagination: {
          page: pageNum,
          pageSize: pageSizeNum,
          totalItems: totalCount,
          totalPages,
          hasNextPage: pageNum < totalPages,
          hasPrevPage: pageNum > 1,
        },
      });
    } catch (error) {
      console.error('Error fetching clientes:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno del servidor al obtener clientes',
      });
    }
  };
}

export default createClientesIndexHandler();
