import { adminDb } from '../../../core/firebase/admin.js';
import { requireIntegrationApiKey } from '../../../../lib/server/apiIntegrationAuth.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../lib/server/memberLookupAdmin.js';
import { getVentasExpandedAdmin } from '../../../../lib/server/integrationReportsAdminService.js';

export function createVentasIndexHandler(deps = {}) {
  const checkApiKey = deps.requireIntegrationApiKey || requireIntegrationApiKey;
  const dbSvc = deps.adminDb || adminDb;

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({
        success: false,
        error: 'Método no permitido. Use GET.',
      });
    }

    if (!checkApiKey(req, res)) {
      return;
    }

    try {
      const {
        startDate,
        endDate,
        clienteId,
        productoId,
        tipoProducto,
        planId,
        tipoPlan,
        limit = '1000',
      } = req.query || {};

      const result = await getVentasExpandedAdmin(
        {
          startDate,
          endDate,
          clienteId,
          productoId,
          tipoProducto,
          planId,
          tipoPlan,
          limit,
        },
        dbSvc
      );

      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      return handleApiError(res, error, 'Error fetching ventas', 'Error al obtener las ventas');
    }
  };
}

export default createVentasIndexHandler();
