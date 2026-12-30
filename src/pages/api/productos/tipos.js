import { adminDb } from '../../../core/firebase/admin.js';
import { requireIntegrationApiKey } from '../../../../lib/server/apiIntegrationAuth.js';
import { applyNoStoreHeaders, handleApiError } from '../../../../lib/server/memberLookupAdmin.js';
import { listProductoTiposIntegrationAdmin } from '../../../../lib/server/integrationReportsAdminService.js';

export function createProductosTiposHandler(deps = {}) {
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
      const tipos = await listProductoTiposIntegrationAdmin(dbSvc);
      return res.status(200).json({
        success: true,
        tipos,
      });
    } catch (error) {
      return handleApiError(res, error, 'Error fetching product tipos', 'Error al obtener los tipos de productos');
    }
  };
}

export default createProductosTiposHandler();
