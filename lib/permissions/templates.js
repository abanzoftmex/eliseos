/**
 * Plantillas reutilizables de permisos para Elíseos Box & Fitness.
 * Ninguna plantilla ordinaria otorga privilegios MASTER.
 */

import {
  ALL_PERMISSION_IDS,
  PERMISSIONS_BY_ID,
  MASTER_ONLY_DELEGATION_IDS,
} from './catalog.js';

function arrayToMap(ids) {
  const map = {};
  ids.forEach((id) => {
    if (PERMISSIONS_BY_ID[id]) {
      map[id] = true;
    }
  });
  return map;
}

const MASTER_ONLY_SET = new Set(MASTER_ONLY_DELEGATION_IDS);
const ADMIN_OPERATIVO_IDS = ALL_PERMISSION_IDS.filter(
  (id) => !id.startsWith('configuracion.') && !MASTER_ONLY_SET.has(id)
);

export const PERMISSION_TEMPLATES = [
  {
    id: 'administrador_operativo',
    name: 'Administrador operativo',
    description: 'Gestión operativa completa de módulos, personal y finanzas sin privilegios MASTER.',
    grantsMaster: false,
    legacyRole: 'admin',
    permissions: arrayToMap(ADMIN_OPERATIVO_IDS),
  },
  {
    id: 'recepcion',
    name: 'Recepción',
    description: 'Atención a clientes, punto de venta, paquetes, productos, inscripciones y accesos QR.',
    grantsMaster: false,
    legacyRole: 'personal',
    permissions: arrayToMap([
      'dashboard.view',
      'clientes.view',
      'clientes.create',
      'clientes.edit',
      'clientes.history.view',
      'clientes.passport.manage',
      'clientes.account.view',
      'ventas.view',
      'ventas.create',
      'ventas.history.view',
      'paquetes.view',
      'paquetes.assign',
      'productos.view',
      'productos.assign',
      'clases.view',
      'clases.calendar.view',
      'clases.enrollments.manage',
      'clases.attendance.manage',
      'accesos.view',
      'accesos.register',
      'accesos.qr.validate',
      'accesos.history.view',
    ]),
  },
  {
    id: 'coach',
    name: 'Coach',
    description: 'Operación de clases, asistencia, pasaporte deportivo e historial básico de clientes.',
    grantsMaster: false,
    legacyRole: 'coach',
    permissions: arrayToMap([
      'dashboard.view',
      'clientes.view',
      'clientes.history.view',
      'clientes.passport.manage',
      'clases.view',
      'clases.calendar.view',
      'clases.attendance.manage',
      'accesos.view',
      'accesos.history.view',
    ]),
  },
  {
    id: 'personal_clinico',
    name: 'Personal clínico',
    description: 'Consulta y gestión exclusiva de notas clínicas, fichas deportivas y calendario.',
    grantsMaster: false,
    legacyRole: 'medico',
    permissions: arrayToMap([
      'dashboard.view',
      'clientes.view',
      'clientes.history.view',
      'clientes.clinical.view',
      'clientes.clinical.edit',
      'clases.view',
      'clases.calendar.view',
    ]),
  },
  {
    id: 'finanzas_contador',
    name: 'Finanzas / Contador',
    description: 'Ingresos, egresos, movimientos, catálogos, cuentas por cobrar, validación de abonos y reportes.',
    grantsMaster: false,
    legacyRole: 'personal',
    permissions: arrayToMap([
      'dashboard.view',
      'clientes.view',
      'clientes.account.view',
      'ventas.view',
      'ventas.history.view',
      'ventas.reports.view',
      'finanzas.dashboard.view',
      'finanzas.ingresos.view',
      'finanzas.ingresos.create',
      'finanzas.egresos.view',
      'finanzas.egresos.create',
      'finanzas.historial.view',
      'finanzas.movimientos.edit',
      'finanzas.recurrentes.manage',
      'finanzas.catalogos.manage',
      'finanzas.cuentasPorCobrar.manage',
      'finanzas.abonos.validate',
      'finanzas.reportes.view',
      'finanzas.reportes.export',
      'finanzas.analisisIA.view',
      'finanzas.payroll.view',
      'finanzas.payroll.edit',
      'finanzas.payroll.create',
      'finanzas.payroll.close',
      'finanzas.payroll.export',
    ]),
  },
  {
    id: 'solo_lectura',
    name: 'Solo lectura',
    description: 'Consulta de módulos operativos sin capacidad de crear, editar ni eliminar.',
    grantsMaster: false,
    legacyRole: 'invitado',
    permissions: arrayToMap([
      'dashboard.view',
      'clientes.view',
      'clientes.history.view',
      'directorio.view',
      'directorio.schedules.view',
      'paquetes.view',
      'productos.view',
      'clases.view',
      'clases.calendar.view',
      'accesos.view',
      'accesos.history.view',
      'ventas.view',
      'ventas.history.view',
    ]),
  },
];

export const TEMPLATES_BY_ID = PERMISSION_TEMPLATES.reduce((acc, tpl) => {
  acc[tpl.id] = tpl;
  return acc;
}, {});

export function getTemplateById(templateId) {
  return TEMPLATES_BY_ID[templateId] || null;
}

export function getTemplatePermissions(templateId) {
  const tpl = getTemplateById(templateId);
  if (!tpl) return {};
  return { ...tpl.permissions };
}

export function diffPermissionsFromTemplate(permissionsMap = {}, templateId) {
  const tpl = getTemplateById(templateId);
  if (!tpl) {
    const activeIds = Object.keys(permissionsMap).filter((k) => permissionsMap[k] === true);
    return {
      added: activeIds,
      removed: [],
      isCustomized: activeIds.length > 0,
    };
  }

  const added = [];
  const removed = [];

  ALL_PERMISSION_IDS.forEach((id) => {
    const inUser = permissionsMap[id] === true;
    const inTpl = tpl.permissions[id] === true;
    if (inUser && !inTpl) added.push(id);
    if (!inUser && inTpl) removed.push(id);
  });

  return {
    added,
    removed,
    isCustomized: added.length > 0 || removed.length > 0,
  };
}
