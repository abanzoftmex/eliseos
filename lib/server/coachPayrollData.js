/**
 * Helper compartido de servidor para cargar coaches activos de `directorio`,
 * sus horarios históricos (`horarioHistorial`), tarifas (`coachTarifas`) e historial de tarifas.
 * Solo lectura: nunca modifica `directorio`, `transactions` ni otras colecciones.
 */

import { isCoachEmployee } from '../schedules/coachSchedule.js';

export function isActiveCoach(emp) {
  if (!emp || typeof emp !== 'object') return false;
  if (!isCoachEmployee(emp)) return false;
  if (emp.activo === false) return false;
  if (String(emp.status || 'active').toLowerCase() === 'inactive') return false;
  return true;
}

export async function loadActiveCoachesPayrollData(dbSvc, { includeHistory = true } = {}) {
  const dirSnap = await dbSvc.collection('directorio').orderBy('nombre', 'asc').get();
  const activeCoaches = dirSnap.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .filter((emp) => isActiveCoach(emp));

  const coachesData = await Promise.all(
    activeCoaches.map(async (coach) => {
      let rateDoc = null;
      let rateHistory = [];
      let scheduleHistory = [];

      try {
        const rateRef = dbSvc.collection('coachTarifas').doc(coach.id);
        const rateSnap = await rateRef.get();
        if (rateSnap.exists) {
          rateDoc = { id: rateSnap.id, ...rateSnap.data() };
        }

        if (includeHistory) {
          try {
            const rhSnap = await rateRef
              .collection('historial')
              .orderBy('createdAt', 'desc')
              .get();
            rateHistory = rhSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          } catch (_) {
            rateHistory = [];
          }
        }
      } catch (_) {
        rateDoc = null;
        rateHistory = [];
      }

      if (includeHistory) {
        try {
          const shSnap = await dbSvc
            .collection('directorio')
            .doc(coach.id)
            .collection('horarioHistorial')
            .orderBy('timestamp', 'desc')
            .get();
          scheduleHistory = shSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (_) {
          scheduleHistory = [];
        }
      }

      return {
        coach,
        rateDoc,
        rateHistory,
        scheduleHistory,
      };
    })
  );

  return coachesData;
}
