import { adminDb } from '../../../core/firebase/admin.js';
import { requirePortalSession } from '../../../../lib/portalAuth.js';
import { Activity } from '../../../../lib/domain/activity/entity.js';
import { isSafeDocId } from '../../../../lib/server/inputValidation.js';
import {
  calcularDiasRestantes,
  calcularFechaExpiracion,
  isPaqueteExpirado,
  resolveValidityDays,
} from '../../../utils/packageUtils.js';
import {
  computeCargoFinancials,
  computeActivityFinancials,
  roundMoney,
} from '../../../../lib/finance/cargoPaymentUtils.js';

function toSerializable(val) {
  if (!val) return null;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  return val;
}

async function resolvePackageValidityDays(planesRaw, dbSvc) {
  const missingIds = Array.from(
    new Set(
      planesRaw
        .filter((p) => p.validityDays === undefined && p.idPaquete && isSafeDocId(String(p.idPaquete)))
        .map((p) => String(p.idPaquete))
    )
  );

  const catalogValidity = {};
  await Promise.all(
    missingIds.map(async (pkgId) => {
      try {
        const snap = await dbSvc.collection('packages').doc(pkgId).get();
        if (snap.exists) {
          catalogValidity[pkgId] = resolveValidityDays(snap.data()?.validityDays);
        }
      } catch {
        // Ignorar fallo individual de catálogo
      }
    })
  );

  return planesRaw.map((p) => ({
    ...p,
    validityDays:
      p.validityDays !== undefined
        ? resolveValidityDays(p.validityDays)
        : p.idPaquete && String(p.idPaquete) in catalogValidity
        ? catalogValidity[String(p.idPaquete)]
        : null,
  }));
}

function calcularVigenciaPlan(plan) {
  const validityDays = resolveValidityDays(plan.validityDays);
  const diasRestantes = calcularDiasRestantes(plan.fechaAsignacion, validityDays);
  const fechaExpiracion = calcularFechaExpiracion(plan.fechaAsignacion, validityDays);
  const expirado = isPaqueteExpirado(
    plan.fechaAsignacion,
    validityDays,
    plan.status || null,
    plan.activo ?? null
  );

  let statusVigencia = 'activo';
  if (expirado) statusVigencia = 'expirado';
  else if (diasRestantes !== null && diasRestantes <= 7) statusVigencia = 'por_vencer';

  const precioFinal = roundMoney(plan.precioFinal ?? plan.precio ?? 0);
  const montoPagado = roundMoney(plan.montoPagado || 0);
  const saldoPendiente = Math.max(0, roundMoney(precioFinal - montoPagado));

  return {
    id: plan.id,
    nombre: plan.nombre || plan.name || 'Plan',
    tipo: plan.tipo || 'grupal',
    precioFinal,
    montoPagado,
    saldoPendiente,
    validityDays,
    diasRestantes,
    fechaExpiracion: fechaExpiracion ? fechaExpiracion.toISOString() : null,
    fechaAsignacion: toSerializable(plan.fechaAsignacion),
    statusVigencia,
    status: plan.status || 'active',
    activo: plan.activo ?? null,
    tipoItem: 'plan',
  };
}

export function createPortalEstadoDeCuentaHandler(deps = {}) {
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
      const userCollection = session.collectionName === 'atletas' ? 'atletas' : 'clientes';
      const userRef = dbSvc.collection(userCollection).doc(session.userId);

      const [activitiesSnap, cargosSnap, paquetesSnap] = await Promise.all([
        userRef
          .collection('clasesAsignadas')
          .orderBy('fechaAsignacion', 'desc')
          .get()
          .catch(() => userRef.collection('clasesAsignadas').get()),
        userRef
          .collection('cargos')
          .orderBy('createdAt', 'desc')
          .get()
          .catch(() => userRef.collection('cargos').get()),
        userRef.collection('paquetesAsignados').get(),
      ]);

      // Fuente 1: clases asignadas
      const allActivities = await Promise.all(
        (activitiesSnap.docs || []).map(async (d) => {
          const data = d.data() || {};
          let classData = {};
          if (data.idClase && isSafeDocId(String(data.idClase))) {
            const cDoc = await dbSvc.collection('clases').doc(String(data.idClase)).get();
            if (cDoc.exists) classData = cDoc.data() || {};
          }
          return new Activity({ id: d.id, ...classData, ...data });
        })
      );

      const clasesPendientes = allActivities.filter(
        (a) => a.requiresPayment() && !a.isPaid && !a.paymentPendingValidation
      );
      const clasesEnValidacion = allActivities.filter(
        (a) => a.requiresPayment() && !a.isPaid && a.paymentPendingValidation
      );
      const clasesPagadas = allActivities.filter((a) => a.requiresPayment() && a.isPaid);

      const mapClase = (a, isHistory = false) => {
        const fin = computeActivityFinancials(a);
        const displayAmount = isHistory ? fin.montoOriginal : fin.saldoPendiente;
        return {
          id: a.id,
          nombre: a.name,
          name: a.name,
          price: displayAmount,
          precio: displayAmount,
          montoOriginal: fin.montoOriginal,
          saldoPendiente: fin.saldoPendiente,
          saldoReportable: fin.saldoReportable,
          fecha: a.getDisplayDate(),
          date: a.getDisplayDate(),
          hora: a.getDisplayTime(),
          time: a.getDisplayTime(),
          status: a.status,
          tipoItem: 'clase',
          isPaid: a.isPaid,
          paymentPendingValidation: a.paymentPendingValidation,
          montoReportado: a.paymentAmountReported || 0,
          reportedAmount: a.paymentAmountReported || 0,
          totalValidado: fin.totalValidado,
          totalPendienteValidacion: fin.totalPendienteValidacion,
          abonosReportados: a.abonosReportados || [],
        };
      };

      // Fuente 2: cargos POS
      const allCargos = (cargosSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));

      const cargosPendientes = allCargos.filter(
        (c) => !c.isPaid && !c.paymentPendingValidation && c.estatus !== 'cancelado' && c.estatus !== 'pagado'
      );
      const cargosEnValidacion = allCargos.filter(
        (c) => !c.isPaid && c.paymentPendingValidation && c.estatus !== 'cancelado' && c.estatus !== 'pagado'
      );
      const cargosPagados = allCargos.filter((c) => c.isPaid || c.estatus === 'pagado');

      const mapCargo = (c, isHistory = false) => {
        const fin = computeCargoFinancials(c);
        const fechaStr = toSerializable(c.createdAt);
        const fechaDisplay = fechaStr
          ? new Date(fechaStr).toLocaleDateString('es-MX', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : 'N/A';
        const displayAmount = isHistory ? fin.montoOriginal : fin.saldoPendiente;
        return {
          id: c.id,
          nombre: c.descripcion || 'Compra en tienda',
          name: c.descripcion || 'Compra en tienda',
          price: displayAmount,
          precio: displayAmount,
          montoOriginal: fin.montoOriginal,
          saldoPendiente: fin.saldoPendiente,
          saldoReportable: fin.saldoReportable,
          fecha: fechaDisplay,
          date: fechaDisplay,
          tipoItem: 'venta_pos',
          estatus: c.estatus,
          isPaid: Boolean(c.isPaid || c.estatus === 'pagado'),
          paymentPendingValidation: Boolean(c.paymentPendingValidation),
          montoReportado:
            fin.totalPendienteValidacion > 0
              ? fin.totalPendienteValidacion
              : roundMoney(c.totalReportado || 0),
          reportedAmount:
            fin.totalPendienteValidacion > 0
              ? fin.totalPendienteValidacion
              : roundMoney(c.totalReportado || 0),
          totalValidado: fin.totalValidado,
          totalPendienteValidacion: fin.totalPendienteValidacion,
          abonosReportados: c.abonosReportados || [],
          items: c.items || [],
        };
      };

      // Fuente 3: paquetes / planes
      const planesRaw = (paquetesSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const planesWithValidity = await resolvePackageValidityDays(
        planesRaw.filter((p) => p.status === 'active' || p.status === 'expired'),
        dbSvc
      );
      const planes = planesWithValidity.map(calcularVigenciaPlan);

      const pendingPayments = [
        ...clasesPendientes.map((a) => mapClase(a, false)),
        ...cargosPendientes.map((c) => mapCargo(c, false)),
      ];
      const pendingValidation = [
        ...clasesEnValidacion.map((a) => mapClase(a, false)),
        ...cargosEnValidacion.map((c) => mapCargo(c, false)),
      ];
      const paidHistory = [
        ...clasesPagadas.map((a) => mapClase(a, true)),
        ...cargosPagados.map((c) => mapCargo(c, true)),
      ];

      const totalPendienteCargosYClases = roundMoney(
        [...pendingPayments, ...pendingValidation].reduce(
          (acc, item) => acc + Number(item.saldoPendiente ?? item.price ?? 0),
          0
        )
      );
      const planesConSaldo = planes.filter((p) => p.saldoPendiente > 0);
      const totalPendientePlanes = roundMoney(
        planesConSaldo.reduce((acc, p) => acc + p.saldoPendiente, 0)
      );
      const totalPendiente = roundMoney(totalPendienteCargosYClases + totalPendientePlanes);
      const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY);

      return res.status(200).json({
        ok: true,
        stripeConfigured,
        summary: {
          totalPendiente,
          totalPending: totalPendiente,
          totalPendienteCargosYClases,
          totalPendientePlanes,
          countPending: pendingPayments.length,
          countValidation: pendingValidation.length,
          countPaid: paidHistory.length,
          countPlanesConSaldo: planesConSaldo.length,
          planesActivos: planes.filter((p) => p.statusVigencia === 'activo').length,
          planesPorVencer: planes.filter((p) => p.statusVigencia === 'por_vencer').length,
          planesExpirados: planes.filter((p) => p.statusVigencia === 'expirado').length,
          stripeConfigured,
        },
        pendingPayments,
        pendingValidation,
        paidHistory,
        planes,
      });
    } catch (error) {
      console.error('Error en estado-de-cuenta API:', error?.message);
      return res.status(500).json({ error: 'Error al procesar el estado de cuenta' });
    }
  };
}

export default createPortalEstadoDeCuentaHandler();
