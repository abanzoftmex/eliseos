import crypto from 'crypto';

/**
 * Valida la autenticación por API key para endpoints de integración.
 * Comportamiento fail-closed:
 * - 500 si API_INTEGRATION_SECRET no está configurada en el servidor.
 * - 401 si el header x-api-key falta o no coincide (comparación en tiempo constante).
 *
 * @param {import('next').NextApiRequest} req
 * @param {import('next').NextApiResponse} res
 * @returns {boolean} true si la solicitud está autenticada; false si ya se envió respuesta de error.
 */
export function requireIntegrationApiKey(req, res) {
  const expectedKey = process.env.API_INTEGRATION_SECRET;

  if (!expectedKey || typeof expectedKey !== 'string' || expectedKey.trim() === '') {
    console.error('[API Auth] Error de configuración: API_INTEGRATION_SECRET no está definida en el servidor.');
    res.status(500).json({
      success: false,
      error: 'Error de configuración de autenticación en el servidor'
    });
    return false;
  }

  const providedHeader = req.headers?.['x-api-key'];
  const apiKey = Array.isArray(providedHeader) ? providedHeader[0] : providedHeader;

  if (!apiKey || typeof apiKey !== 'string') {
    res.status(401).json({
      success: false,
      error: 'API key inválida o faltante'
    });
    return false;
  }

  const expectedBuffer = Buffer.from(expectedKey, 'utf8');
  const providedBuffer = Buffer.from(apiKey, 'utf8');

  if (
    expectedBuffer.length !== providedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    res.status(401).json({
      success: false,
      error: 'API key inválida o faltante'
    });
    return false;
  }

  return true;
}
