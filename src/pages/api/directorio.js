import { adminDb } from '../../core/firebase/admin';
import { requireAnyPermission } from '../../../lib/server/requirePermission';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const actor = await requireAnyPermission(req, res, [
    'directorio.view',
    'clases.create',
    'clases.edit',
  ]);
  if (!actor) return;

  try {
    const { search = '', limit = 100 } = req.query;

    const directorioSnapshot = await adminDb
      .collection('directorio')
      .orderBy('nombre', 'asc')
      .get();

    const canViewFullDirectory =
      actor.isMaster === true || actor.permissions?.['directorio.view'] === true;

    let profesionalesData = directorioSnapshot.docs.map((doc) => {
      const data = doc.data() || {};
      if (canViewFullDirectory) {
        return { id: doc.id, ...data };
      }
      // Mínimo privilegio: usuarios que solo gestionan clases reciben proyección de selector
      return {
        id: doc.id,
        nombre: data.nombre || '',
        apellidoPaterno: data.apellidoPaterno || '',
        apellidoMaterno: data.apellidoMaterno || '',
        puesto: data.puesto || data.ocupacion || '',
        especialidad: data.especialidad || '',
        tipo: data.tipo || 'Staff',
        activo: data.activo !== false,
        status: data.status || 'active',
        foto: data.foto || '',
      };
    });

    if (search.trim()) {
      const lowerSearchTerm = search.toLowerCase();
      profesionalesData = profesionalesData.filter((profesional) => {
        const nombreCompleto = `${profesional.nombre || ''} ${profesional.apellidoPaterno || ''} ${profesional.apellidoMaterno || ''}`.toLowerCase();
        const especialidad = (profesional.especialidad || '').toLowerCase();
        const puesto = (profesional.puesto || '').toLowerCase();
        const area = (profesional.area || '').toLowerCase();
        const email = (profesional.email || '').toLowerCase();
        const telefono = (profesional.telefono || '').toLowerCase();

        return (
          nombreCompleto.includes(lowerSearchTerm) ||
          especialidad.includes(lowerSearchTerm) ||
          puesto.includes(lowerSearchTerm) ||
          area.includes(lowerSearchTerm) ||
          email.includes(lowerSearchTerm) ||
          telefono.includes(lowerSearchTerm)
        );
      });
    }

    if (limit && limit !== 'all') {
      profesionalesData = profesionalesData.slice(0, parseInt(limit, 10));
    }

    return res.status(200).json({
      success: true,
      data: profesionalesData,
      total: profesionalesData.length,
    });
  } catch (error) {
    console.error('Error fetching directorio:', error);
    return res.status(500).json({
      success: false,
      error: 'Error interno del servidor al obtener directorio',
    });
  }
}
