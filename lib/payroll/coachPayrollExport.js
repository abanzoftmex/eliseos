/**
 * Exportador único de Nómina de Coaches en PDF y Excel (.xlsx).
 * Garantiza que ambos formatos se construyan exactamente desde el mismo dataset de snapshots.
 */

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  WEEK_DAYS,
  formatCurrencyMXN,
  formatHours,
  formatPeriodLabel,
  roundHours,
  roundMoney,
} from './coachPayroll.js';

const ESTADO_LABELS = {
  borrador: 'Borrador',
  generada: 'Generada',
  cerrada: 'Cerrada',
};

/**
 * Construye una estructura normalizada única usada tanto por PDF como por Excel.
 */
export function buildPayrollExportDataset(payrollDoc, actorInfo = {}) {
  const periodoInicio = payrollDoc?.periodoInicio || '';
  const periodoFin = payrollDoc?.periodoFin || '';
  const periodoLabel =
    payrollDoc?.periodoLabel || formatPeriodLabel(periodoInicio, periodoFin);
  const estado = String(payrollDoc?.estado || 'generada').toLowerCase();
  const estadoLabel = ESTADO_LABELS[estado] || estado;
  const generatedAt = new Date();
  const generatedAtText = generatedAt.toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const generatedBy =
    actorInfo?.nombre ||
    actorInfo?.email ||
    payrollDoc?.createdByName ||
    payrollDoc?.createdByEmail ||
    'Administrador';

  const rawDetalles = Array.isArray(payrollDoc?.detalles) ? payrollDoc.detalles : [];
  const rows = rawDetalles.map((det) => {
    const h = det.horasPorDia || {};
    return {
      directorioId: det.directorioId || '',
      nombre: det.nombreCoachSnapshot || 'Coach',
      puesto: det.puestoSnapshot || 'Coach',
      lunes: roundHours(h.lunes || 0),
      martes: roundHours(h.martes || 0),
      miercoles: roundHours(h.miercoles || 0),
      jueves: roundHours(h.jueves || 0),
      viernes: roundHours(h.viernes || 0),
      sabado: roundHours(h.sabado || 0),
      domingo: roundHours(h.domingo || 0),
      totalHoras: roundHours(det.totalHoras || 0),
      tarifaPorHora: roundMoney(det.tarifaPorHoraSnapshot || 0),
      tarifaMixta: Boolean(det.tarifaMixta),
      importe: roundMoney(det.importeSnapshot || 0),
    };
  });

  const totalHoras = roundHours(
    rows.reduce((sum, r) => sum + r.totalHoras, 0)
  );
  const totalNomina = roundMoney(
    rows.reduce((sum, r) => sum + r.importe, 0)
  );

  return {
    gymName: 'Elíseos',
    title: 'Nómina de Coaches',
    nominaId: payrollDoc?.id || '',
    periodoInicio,
    periodoFin,
    periodoLabel,
    estado,
    estadoLabel,
    moneda: payrollDoc?.moneda || 'MXN',
    rows,
    totalHoras,
    totalNomina,
    coachesCount: rows.length,
    generatedBy,
    generatedAtIso: generatedAt.toISOString(),
    generatedAtText,
    disclaimer:
      'Cálculo basado en horarios laborales habituales programados y tarifas vigentes. No constituye recibo fiscal (CFDI) ni registro de horas efectivamente trabajadas.',
  };
}

/**
 * Genera el archivo PDF formal en memoria y lo retorna como Buffer.
 */
export function generatePayrollPdfBuffer(payrollDoc, actorInfo = {}) {
  const ds = buildPayrollExportDataset(payrollDoc, actorInfo);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Encabezado institucional Elíseos
  doc.setFillColor(28, 64, 64); // #1c4040
  doc.rect(0, 0, pageWidth, 30, 'F');

  // Franja de acento
  doc.setFillColor(194, 239, 3); // #c2ef03
  doc.rect(0, 30, pageWidth, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`${ds.gymName} — ${ds.title}`, 14, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Periodo: ${ds.periodoLabel} (${ds.periodoInicio} al ${ds.periodoFin})`, 14, 22);

  doc.setFontSize(9);
  doc.text(`Estado: ${ds.estadoLabel}`, pageWidth - 14, 13, { align: 'right' });
  doc.text(`Generado: ${ds.generatedAtText}`, pageWidth - 14, 20, { align: 'right' });
  if (ds.nominaId) {
    doc.text(`Folio: ${ds.nominaId.slice(0, 12)}`, pageWidth - 14, 26, { align: 'right' });
  }

  // Resumen superior
  doc.setTextColor(40, 40, 40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Coaches incluidos: ${ds.coachesCount}`, 14, 40);
  doc.text(`Total horas: ${formatHours(ds.totalHoras)} h`, 80, 40);
  doc.text(`Total general: ${formatCurrencyMXN(ds.totalNomina)} ${ds.moneda}`, pageWidth - 14, 40, {
    align: 'right',
  });

  // Tabla principal con desglose por día
  const tableHead = [
    [
      'Coach',
      ...WEEK_DAYS.map((d) => d.shortLabel),
      'Total Hrs',
      'Tarifa/hr',
      'Importe',
    ],
  ];

  const tableBody = ds.rows.map((r) => [
    r.nombre,
    r.lunes > 0 ? formatHours(r.lunes) : '—',
    r.martes > 0 ? formatHours(r.martes) : '—',
    r.miercoles > 0 ? formatHours(r.miercoles) : '—',
    r.jueves > 0 ? formatHours(r.jueves) : '—',
    r.viernes > 0 ? formatHours(r.viernes) : '—',
    r.sabado > 0 ? formatHours(r.sabado) : '—',
    r.domingo > 0 ? formatHours(r.domingo) : '—',
    formatHours(r.totalHoras),
    `${formatCurrencyMXN(r.tarifaPorHora)}${r.tarifaMixta ? '*' : ''}`,
    formatCurrencyMXN(r.importe),
  ]);

  const totalByDay = WEEK_DAYS.map((d) => {
    const sum = roundHours(ds.rows.reduce((acc, r) => acc + (r[d.key] || 0), 0));
    return sum > 0 ? formatHours(sum) : '—';
  });

  const tableFoot = [
    [
      'TOTAL GENERAL',
      ...totalByDay,
      formatHours(ds.totalHoras),
      '',
      formatCurrencyMXN(ds.totalNomina),
    ],
  ];

  const runAutoTable = typeof autoTable === 'function' ? autoTable : doc.autoTable;
  if (typeof runAutoTable === 'function') {
    runAutoTable.call(doc, doc, {
      startY: 45,
      head: tableHead,
      body: tableBody,
      foot: tableFoot,
      theme: 'grid',
      styles: {
        fontSize: 8.5,
        cellPadding: 3,
        textColor: [35, 45, 45],
        lineColor: [220, 228, 228],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [28, 64, 64],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        halign: 'center',
      },
      footStyles: {
        fillColor: [240, 246, 246],
        textColor: [28, 64, 64],
        fontStyle: 'bold',
        halign: 'right',
      },
      tableWidth: pageWidth - 28,
      columnStyles: {
        0: { halign: 'left', cellWidth: 65 },
        1: { halign: 'center', cellWidth: 16 },
        2: { halign: 'center', cellWidth: 16 },
        3: { halign: 'center', cellWidth: 16 },
        4: { halign: 'center', cellWidth: 16 },
        5: { halign: 'center', cellWidth: 16 },
        6: { halign: 'center', cellWidth: 16 },
        7: { halign: 'center', cellWidth: 16 },
        8: { halign: 'right', cellWidth: 24 },
        9: { halign: 'right', cellWidth: 32 },
        10: { halign: 'right', cellWidth: 36 },
      },
      margin: { left: 14, right: 14, bottom: 28 },
      didParseCell(data) {
        if (data.section === 'head' && data.column.index === 0) {
          data.cell.styles.halign = 'left';
        }
        if (data.section === 'foot' && data.column.index === 0) {
          data.cell.styles.halign = 'left';
        }
      },
    });
  }

  // Pie de página formal en todas las páginas
  const hasMixedRate = ds.rows.some((r) => r.tarifaMixta);
  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(210, 220, 220);
    doc.line(14, pageHeight - 20, pageWidth - 14, pageHeight - 20);

    doc.setFontSize(8);
    doc.setTextColor(80, 90, 90);
    doc.setFont('helvetica', 'bold');
    doc.text(
      `Total general: ${formatCurrencyMXN(ds.totalNomina)} ${ds.moneda}   |   Coaches incluidos: ${ds.coachesCount}   |   Generado por: ${ds.generatedBy}`,
      14,
      pageHeight - 15
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(
      `Fecha y hora de generación: ${ds.generatedAtText}${hasMixedRate ? '   |   * Tarifa promedio ponderada por cambio de vigencia dentro de la semana.' : ''}`,
      14,
      pageHeight - 10.5
    );
    doc.text(ds.disclaimer, 14, pageHeight - 6.5);
    doc.text(`Página ${i} de ${pageCount}`, pageWidth - 14, pageHeight - 6.5, {
      align: 'right',
    });
  }

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer);
}

/**
 * Genera el archivo Excel (.xlsx) real con dos hojas: `Resumen` y `Desglose`.
 */
export function generatePayrollExcelBuffer(payrollDoc, actorInfo = {}) {
  const ds = buildPayrollExportDataset(payrollDoc, actorInfo);
  const wb = XLSX.utils.book_new();

  // --- HOJA 1: Resumen ---
  const resumenAoa = [
    [`${ds.gymName} — ${ds.title} (Resumen)`],
    ['Periodo:', `${ds.periodoLabel} (${ds.periodoInicio} al ${ds.periodoFin})`, '', 'Estado:', ds.estadoLabel],
    ['Fecha de generación:', ds.generatedAtText, '', 'Generado por:', ds.generatedBy],
    ['Moneda:', ds.moneda, '', 'Coaches incluidos:', ds.coachesCount],
    [],
    ['Periodo', 'Coach', 'Total de horas', 'Tarifa por hora', 'Total a pagar'],
  ];

  for (const r of ds.rows) {
    resumenAoa.push([
      ds.periodoLabel,
      r.nombre,
      r.totalHoras,
      r.tarifaPorHora,
      r.importe,
    ]);
  }

  resumenAoa.push([
    'TOTAL GENERAL',
    `${ds.coachesCount} coach${ds.coachesCount === 1 ? '' : 'es'}`,
    ds.totalHoras,
    '',
    ds.totalNomina,
  ]);
  resumenAoa.push([]);
  resumenAoa.push([ds.disclaimer]);

  const wsResumen = XLSX.utils.aoa_to_sheet(resumenAoa);
  wsResumen['!cols'] = [
    { wch: 30 },
    { wch: 32 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
  ];

  // Formatos numéricos y monetarios en Hoja 1 (datos comienzan en fila 7, índice 0-based = 6)
  const resumenStartRow = 6;
  const resumenTotalRow = resumenStartRow + ds.rows.length;
  for (let rowIdx = resumenStartRow; rowIdx <= resumenTotalRow; rowIdx += 1) {
    const hrsCell = wsResumen[XLSX.utils.encode_cell({ r: rowIdx, c: 2 })];
    if (hrsCell && typeof hrsCell.v === 'number') {
      hrsCell.z = '0.00';
    }
    const rateCell = wsResumen[XLSX.utils.encode_cell({ r: rowIdx, c: 3 })];
    if (rateCell && typeof rateCell.v === 'number') {
      rateCell.z = '$#,##0.00';
    }
    const payCell = wsResumen[XLSX.utils.encode_cell({ r: rowIdx, c: 4 })];
    if (payCell && typeof payCell.v === 'number') {
      payCell.z = '$#,##0.00';
    }
  }

  XLSX.utils.book_append_sheet(wb, wsResumen, 'Resumen');

  // --- HOJA 2: Desglose ---
  const desgloseAoa = [
    [`${ds.gymName} — ${ds.title} (Desglose por día)`],
    ['Periodo:', `${ds.periodoLabel} (${ds.periodoInicio} al ${ds.periodoFin})`],
    ['Fecha de generación:', ds.generatedAtText, '', 'Generado por:', ds.generatedBy],
    [],
    [
      'Coach',
      'Lunes',
      'Martes',
      'Miércoles',
      'Jueves',
      'Viernes',
      'Sábado',
      'Domingo',
      'Total de horas',
      'Tarifa',
      'Importe',
    ],
  ];

  for (const r of ds.rows) {
    desgloseAoa.push([
      r.nombre,
      r.lunes,
      r.martes,
      r.miercoles,
      r.jueves,
      r.viernes,
      r.sabado,
      r.domingo,
      r.totalHoras,
      r.tarifaPorHora,
      r.importe,
    ]);
  }

  desgloseAoa.push([
    'TOTAL GENERAL',
    roundHours(ds.rows.reduce((s, r) => s + r.lunes, 0)),
    roundHours(ds.rows.reduce((s, r) => s + r.martes, 0)),
    roundHours(ds.rows.reduce((s, r) => s + r.miercoles, 0)),
    roundHours(ds.rows.reduce((s, r) => s + r.jueves, 0)),
    roundHours(ds.rows.reduce((s, r) => s + r.viernes, 0)),
    roundHours(ds.rows.reduce((s, r) => s + r.sabado, 0)),
    roundHours(ds.rows.reduce((s, r) => s + r.domingo, 0)),
    ds.totalHoras,
    '',
    ds.totalNomina,
  ]);
  desgloseAoa.push([]);
  desgloseAoa.push([ds.disclaimer]);

  const wsDesglose = XLSX.utils.aoa_to_sheet(desgloseAoa);
  wsDesglose['!cols'] = [
    { wch: 30 },
    { wch: 10 },
    { wch: 10 },
    { wch: 11 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 16 },
    { wch: 15 },
    { wch: 16 },
  ];

  // Formatos numéricos y monetarios en Hoja 2 (datos comienzan en fila 6, índice 0-based = 5)
  const desgStartRow = 5;
  const desgTotalRow = desgStartRow + ds.rows.length;
  for (let rowIdx = desgStartRow; rowIdx <= desgTotalRow; rowIdx += 1) {
    for (let colIdx = 1; colIdx <= 8; colIdx += 1) {
      const cell = wsDesglose[XLSX.utils.encode_cell({ r: rowIdx, c: colIdx })];
      if (cell && typeof cell.v === 'number') {
        cell.z = '0.00';
      }
    }
    const rateCell = wsDesglose[XLSX.utils.encode_cell({ r: rowIdx, c: 9 })];
    if (rateCell && typeof rateCell.v === 'number') {
      rateCell.z = '$#,##0.00';
    }
    const amtCell = wsDesglose[XLSX.utils.encode_cell({ r: rowIdx, c: 10 })];
    if (amtCell && typeof amtCell.v === 'number') {
      amtCell.z = '$#,##0.00';
    }
  }

  XLSX.utils.book_append_sheet(wb, wsDesglose, 'Desglose');

  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return Buffer.isBuffer(out) ? out : Buffer.from(out);
}
