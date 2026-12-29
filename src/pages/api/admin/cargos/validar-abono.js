import { validarCargoAbono } from '../../../../../lib/firebase/cargosService';
import { requirePermission } from '../../../../../lib/server/requirePermission';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const actor = await requirePermission(req, res, 'finanzas.abonos.validate');
  if (!actor) return;

  const { userId, userType, cargoId, abonoId, action, reason } = req.body;

  if (!userId || !userType || !cargoId || !abonoId || !action) {
    return res.status(400).json({ error: 'Faltan campos obligatorios: userId, userType, cargoId, abonoId, action' });
  }

  if (!['validate', 'reject'].includes(action)) {
    return res.status(400).json({ error: 'Acción no válida. Usa: validate | reject' });
  }

  try {
    const result = await validarCargoAbono(userId, userType, cargoId, abonoId, action, reason);

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Error al procesar el abono' });
    }

    return res.status(200).json(result);
  } catch (error) {
    console.error('Error in admin/cargos/validar-abono:', error);
    return res.status(500).json({ error: error.message || 'Error interno' });
  }
}
