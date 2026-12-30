import {
  applyPortalNoStoreHeaders,
  buildClearSessionCookie,
  getPortalDashboardData,
  validatePortalSession,
} from '../../../../lib/portalAuth.js';

export function createPortalMeHandler(deps = {}) {
  const validateFn = deps.validatePortalSession || validatePortalSession;
  const loadDashboardFn = deps.getPortalDashboardData || getPortalDashboardData;
  const dbOverride = deps.adminDb || null;

  return async function handler(req, res) {
    applyPortalNoStoreHeaders(res);

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Metodo no permitido' });
    }

    try {
      const validation = await validateFn(req, dbOverride);

      if (!validation?.valid || !validation?.session?.userId) {
        if (validation?.hadCookie) {
          res.setHeader('Set-Cookie', buildClearSessionCookie());
        }
        return res.status(401).json({ error: 'Sesion no valida' });
      }

      const dashboardData = await loadDashboardFn(validation.session.userId, dbOverride);

      if (!dashboardData) {
        res.setHeader('Set-Cookie', buildClearSessionCookie());
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      return res.status(200).json({
        authenticated: true,
        ...dashboardData,
      });
    } catch (error) {
      console.error('Error en me portal usuarios:', error?.message);
      return res.status(500).json({ error: 'Error interno al cargar dashboard' });
    }
  };
}

export default createPortalMeHandler();
