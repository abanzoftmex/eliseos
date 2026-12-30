import { adminDb } from '../../core/firebase/admin.js';
import { requireIntegrationApiKey } from '../../../lib/server/apiIntegrationAuth.js';
import { applyNoStoreHeaders, handleApiError } from '../../../lib/server/memberLookupAdmin.js';
import { getCuentasPorCobrarAdmin } from '../../../lib/server/integrationReportsAdminService.js';

export function createCuentasPorCobrarHandler(deps = {}) {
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
      const { clienteId } = req.query || {};
      const result = await getCuentasPorCobrarAdmin({ clienteId }, dbSvc);
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      return handleApiError(res, error, 'Error fetching cuentas por cobrar', 'Error al obtener las cuentas por cobrar');
    }
  };
}

export default createCuentasPorCobrarHandler();
