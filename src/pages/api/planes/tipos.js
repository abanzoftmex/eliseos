import { requireIntegrationApiKey } from '../../../../lib/server/apiIntegrationAuth';

/**
 * GET /api/planes/tipos
 * Obtiene el catálogo de tipos de planes
 * 
 * Headers:
 *   x-api-key: API key para autenticación
 * 
 * Response:
 *   {
 *     success: boolean,
 *     tipos: Array<string>
 *   }
 */
export default async function handler(req, res) {
  // Solo permitir GET
  if (req.method !== 'GET') {
    return res.status(405).json({ 
      success: false, 
      error: 'Método no permitido. Use GET.' 
    });
  }

  // Validar API Key (fail-closed)
  if (!requireIntegrationApiKey(req, res)) {
    return;
  }

  try {
    // Tipos de planes según tu sistema (valores que están en la BD)
    const tipos = [
      'grupal',
      'personalizado',
      'sesion'
    ];

    return res.status(200).json({
      success: true,
      tipos
    });

  } catch (error) {
    console.error('Error fetching plan tipos:', error);
    return res.status(500).json({
      success: false,
      error: 'Error al obtener los tipos de planes',
      details: error.message
    });
  }
}
