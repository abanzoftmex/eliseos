import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import { isSafeDocId } from '../../../../lib/server/inputValidation.js';
import { computeCargoFinancials } from '../../../../lib/finance/cargoPaymentUtils.js';
import { resolveValidityDays } from '../../../utils/packageUtils.js';

function serializeTimestamp(ts) {
  if (!ts) return null;
  if (typeof ts?.toDate === 'function') return ts.toDate().toISOString();
  if (ts instanceof Date) return ts.toISOString();
  if (typeof ts === 'string') return ts;
  return null;
}

export function createPortalProductosHandler(deps = {}) {
  const getDb = () => deps.adminDb || adminDb;
  const requireSession = deps.requirePortalSession || requirePortalSession;

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const dbSvc = getDb();
    if (!dbSvc) {
      return res.status(500).json({ error: 'Servicio de base de datos no disponible' });
    }

    const session = await requireSession(req, res, dbSvc);
    if (!session) return;

    try {
      const userId = session.userId;
      const userCollection = session.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const userRef = dbSvc.collection(userCollection).doc(userId);

      const [productosSnap, paquetesSnap, cargosSnap] = await Promise.all([
        userRef.collection('productosAsignados').get(),
        userRef.collection('paquetesAsignados').get(),
        userRef.collection('cargos').get(),
      ]);

      const misProductos = (productosSnap.docs || [])
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            ...data,
            fechaAsignacion: serializeTimestamp(data.fechaAsignacion),
            createdAt: serializeTimestamp(data.createdAt),
            updatedAt: serializeTimestamp(data.updatedAt),
          };
        })
        .sort((a, b) => {
          const da = a.fechaAsignacion ? new Date(a.fechaAsignacion).getTime() : 0;
          const db2 = b.fechaAsignacion ? new Date(b.fechaAsignacion).getTime() : 0;
          return db2 - da;
        });

      const misCompras = (cargosSnap.docs || [])
        .map((d) => {
          const data = d.data() || {};
          const fin = computeCargoFinancials(data);
          return {
            id: d.id,
            tipo: data.tipo || 'venta_pos',
            descripcion: data.descripcion || 'Compra en tienda',
            items: data.items || [],
            monto: fin.montoOriginal,
            montoPagado: fin.totalValidado,
            saldoPendiente: fin.saldoPendiente,
            estatus: data.estatus || 'pendiente',
            isPaid: Boolean(data.isPaid || data.estatus === 'pagado'),
            paymentPendingValidation: Boolean(data.paymentPendingValidation),
            createdAt: serializeTimestamp(data.createdAt),
          };
        })
        .sort((a, b) => {
          const da = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const db4 = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return db4 - da;
        });

      const rawPaquetes = (paquetesSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const missingPkgIds = Array.from(
        new Set(
          rawPaquetes
            .filter((p) => p.validityDays === undefined && p.idPaquete && isSafeDocId(String(p.idPaquete)))
            .map((p) => String(p.idPaquete))
        )
      );

      const catalogValidityMap = {};
      await Promise.all(
        missingPkgIds.map(async (pkgId) => {
          try {
            const snap = await dbSvc.collection('packages').doc(pkgId).get();
            if (snap.exists) {
              catalogValidityMap[pkgId] = resolveValidityDays(snap.data()?.validityDays);
            }
          } catch {
            // Ignorar fallo individual de catálogo
          }
        })
      );

      const misPaquetes = rawPaquetes
        .map((data) => {
          const validityDays =
            data.validityDays !== undefined
              ? resolveValidityDays(data.validityDays)
              : data.idPaquete && String(data.idPaquete) in catalogValidityMap
              ? catalogValidityMap[String(data.idPaquete)]
              : null;
          return {
            id: data.id,
            idPaquete: data.idPaquete || null,
            nombre: data.nombre || 'Paquete',
            descripcion: data.descripcion || '',
            tipo: data.tipo || null,
            precioFinal: data.precioFinal || null,
            precioOriginal: data.precioOriginal || null,
            descuento: data.descuento || null,
            status: data.status || null,
            activo: data.activo ?? null,
            validityDays,
            numeroServicios: data.numeroServicios || 0,
            sessionsTaken: Array.isArray(data.sessionsTaken) ? data.sessionsTaken.length : 0,
            fechaAsignacion: serializeTimestamp(data.fechaAsignacion),
            sucursalId: data.sucursalId || null,
          };
        })
        .sort((a, b) => {
          const da = a.fechaAsignacion ? new Date(a.fechaAsignacion).getTime() : 0;
          const db3 = b.fechaAsignacion ? new Date(b.fechaAsignacion).getTime() : 0;
          return db3 - da;
        });

      return res.status(200).json({
        success: true,
        misProductos,
        misCompras,
        misPaquetes,
      });
    } catch (error) {
      console.error('Error fetching portal productos:', error?.message);
      return res.status(500).json({ error: 'Error al cargar productos' });
    }
  };
}

export default createPortalProductosHandler();
