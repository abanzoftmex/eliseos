import {
  applyPortalNoStoreHeaders,
  buildClearSessionCookie,
  closeSessionFromRequest,
} from '../../../../lib/portalAuth.js';

export function createPortalLogoutHandler(deps = {}) {
  const closeFn = deps.closeSessionFromRequest || closeSessionFromRequest;
  const dbOverride = deps.adminDb || null;

  return async function handler(req, res) {
    applyPortalNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Metodo no permitido' });
    }

    try {
      await closeFn(req, dbOverride);
      res.setHeader('Set-Cookie', buildClearSessionCookie());
      return res.status(200).json({ success: true });
    } catch (error) {
      console.error('Error en logout portal usuarios:', error?.message);
      return res.status(500).json({ error: 'Error interno al cerrar sesion' });
    }
  };
}

export default createPortalLogoutHandler();
