import { GoogleGenerativeAI } from '@google/generative-ai';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders } from '../../../../lib/server/memberLookupAdmin.js';
import {
  checkAiRateLimit,
  loadFinanzasAiSnapshotAdmin,
} from '../../../../lib/server/finanzasAiAdminService.js';

const ALLOWED_TIMEFRAMES = new Set(['week', 'month', 'quarter', 'year']);

export function createAiAnalysisHandler(deps = {}) {
  const checkPermission = deps.requirePermission || requirePermission;
  const dbSvc = deps.adminDb || adminDb;
  const env = deps.env || process.env;
  const customGenerateContent = deps.generateContent || null;
  const rateLimitOpts = deps.rateLimitOpts || { maxRequests: 15, windowMs: 60_000 };

  return async function handler(req, res) {
    applyNoStoreHeaders(res);

    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, message: 'Method not allowed' });
    }

    const actor = await checkPermission(req, res, 'finanzas.analisisIA.view');
    if (!actor) return;

    const rl = checkAiRateLimit(actor.uid, rateLimitOpts);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        message: 'Demasiadas solicitudes de análisis IA. Intenta nuevamente en unos segundos.',
      });
    }

    const { timeframe = 'month' } = req.body || {};
    if (typeof timeframe !== 'string' || !ALLOWED_TIMEFRAMES.has(timeframe)) {
      return res.status(400).json({
        success: false,
        message: 'Parámetro timeframe inválido. Valores permitidos: week, month, quarter, year.',
      });
    }

    const apiKey = env.GOOGLE_AI_API_KEY;
    if (!customGenerateContent && (!apiKey || !String(apiKey).trim())) {
      return res.status(503).json({
        success: false,
        message: 'El servicio de análisis IA no está configurado en el servidor.',
      });
    }

    try {
      const { transactions, concepts, providers } = await loadFinanzasAiSnapshotAdmin(
        { limit: 200, includeGeneralsAndSubconcepts: false },
        dbSvc
      );

      const now = new Date();
      let startDate;
      switch (timeframe) {
        case 'week':
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case 'quarter': {
          const quarter = Math.floor(now.getMonth() / 3);
          startDate = new Date(now.getFullYear(), quarter * 3, 1);
          break;
        }
        case 'year':
          startDate = new Date(now.getFullYear(), 0, 1);
          break;
        case 'month':
        default:
          startDate = new Date(now.getFullYear(), now.getMonth(), 1);
          break;
      }

      const filteredTransactions = transactions.filter((t) => t.date >= startDate);
      const analysisData = prepareAnalysisData(filteredTransactions, concepts, providers);

      const prompt = `
Eres un analista financiero experto. Analiza los siguientes datos financieros agregados (sin PII) y proporciona insights clave en formato JSON estructurado:

DATOS FINANCIEROS (Período: ${timeframe}):
${JSON.stringify(analysisData, null, 2)}

Responde ÚNICAMENTE con un objeto JSON válido con la siguiente estructura:

{
  "resumenEjecutivo": {
    "totalTransacciones": number,
    "balanceNeto": number,
    "tendenciaGeneral": "positive|negative|stable",
    "insight": "Descripción breve de la situación financiera actual"
  },
  "gastosDestacados": {
    "transaccionMasAlta": {
      "monto": number,
      "concepto": "string",
      "proveedor": "string",
      "porcentajeDelTotal": number
    },
    "categoriaConMayorGasto": {
      "concepto": "string",
      "monto": number,
      "porcentajeDelTotal": number
    }
  },
  "proveedores": {
    "principal": {
      "nombre": "string",
      "monto": number,
      "numeroTransacciones": number,
      "porcentajeDelTotal": number
    },
    "concentracionRiesgo": "alto|medio|bajo"
  },
  "analisisTendencias": {
    "estadoPagos": {
      "pagadas": number,
      "pendientes": number,
      "parciales": number
    },
    "patrones": "Descripción breve de patrones identificados"
  },
  "alertas": [
    {
      "tipo": "warning|info|danger",
      "titulo": "string",
      "descripcion": "string"
    }
  ],
  "metricas": {
    "gastoPromedioPorTransaccion": number,
    "variabilidadGastos": "alta|media|baja",
    "eficienciaPagos": number
  }
}

IMPORTANTE: Responde SOLO con el JSON válido, sin texto adicional.`;

      let analysisText;
      if (customGenerateContent) {
        analysisText = await customGenerateContent(prompt);
      } else {
        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });
        const result = await model.generateContent(prompt);
        analysisText = result.response.text();
      }

      let parsedAnalysis;
      try {
        const cleanJson = String(analysisText || '')
          .replace(/```json\n?/g, '')
          .replace(/```\n?/g, '')
          .trim();
        parsedAnalysis = JSON.parse(cleanJson);
      } catch {
        parsedAnalysis = {
          resumenEjecutivo: {
            totalTransacciones: filteredTransactions.length,
            balanceNeto: 0,
            tendenciaGeneral: 'stable',
            insight: 'No se pudo procesar el análisis automático',
          },
          error: 'Error procesando respuesta de IA',
        };
      }

      const metrics = calculateMetrics(filteredTransactions);

      return res.status(200).json({
        success: true,
        analysis: parsedAnalysis,
        rawAnalysis: analysisText,
        metrics,
        dataPoints: {
          totalTransactions: filteredTransactions.length,
          timeframe,
          periodStart: startDate.toISOString(),
          periodEnd: now.toISOString(),
        },
      });
    } catch (error) {
      console.error('Error generating AI analysis:', error?.message);
      return res.status(500).json({
        success: false,
        message: 'Error al generar el análisis de IA',
      });
    }
  };
}

function prepareAnalysisData(transactions, concepts, providers) {
  const highestTx = transactions.reduce((max, transaction) => {
    if (transaction.amount > (max?.amount || 0)) {
      const concept = concepts.find((c) => c.id === transaction.conceptId);
      const provider = providers.find((p) => p.id === transaction.providerId);
      // Proyección segura: nunca propagar campos crudos ni PII al prompt
      return {
        amount: transaction.amount,
        type: transaction.type,
        status: transaction.status,
        date: transaction.date instanceof Date ? transaction.date.toISOString().split('T')[0] : null,
        conceptoNombre: concept?.name || 'N/A',
        proveedorNombre: provider?.name || 'N/A',
      };
    }
    return max;
  }, null);

  return {
    resumen: {
      totalTransacciones: transactions.length,
      totalIngresos: transactions.filter((t) => t.type === 'entrada').reduce((s, t) => s + t.amount, 0),
      totalGastos: transactions.filter((t) => t.type === 'salida').reduce((s, t) => s + t.amount, 0),
      balanceNeto: transactions.reduce((s, t) => s + (t.type === 'entrada' ? t.amount : -t.amount), 0),
    },
    transaccionesPorTipo: {
      ingresos: transactions.filter((t) => t.type === 'entrada').length,
      gastos: transactions.filter((t) => t.type === 'salida').length,
    },
    estadosPago: {
      pendientes: transactions.filter((t) => t.status === 'pendiente').length,
      parciales: transactions.filter((t) => t.status === 'parcial').length,
      pagados: transactions.filter((t) => t.status === 'pagado').length,
    },
    transaccionesPorConcepto: concepts
      .map((concept) => {
        const list = transactions.filter((t) => t.conceptId === concept.id);
        const montoTotal = list.reduce((s, t) => s + t.amount, 0);
        return {
          concepto: concept.name,
          tipo: concept.type,
          cantidad: list.length,
          montoTotal,
          promedioMonto: list.length > 0 ? montoTotal / list.length : 0,
        };
      })
      .filter((item) => item.cantidad > 0)
      .slice(0, 30),
    transaccionesPorProveedor: providers
      .map((provider) => {
        const list = transactions.filter((t) => t.providerId === provider.id);
        const montoTotal = list.reduce((s, t) => s + t.amount, 0);
        return {
          proveedor: provider.name,
          cantidad: list.length,
          montoTotal,
          promedioMonto: list.length > 0 ? montoTotal / list.length : 0,
        };
      })
      .filter((item) => item.cantidad > 0)
      .slice(0, 30),
    transaccionMasAlta: highestTx,
    tendenciasRecientes: {
      ultimasSemanas: getWeeklyTrends(transactions),
      patronesPago: getPaymentPatterns(transactions),
    },
  };
}

function calculateMetrics(transactions) {
  const ingresos = transactions.filter((t) => t.type === 'entrada');
  const gastos = transactions.filter((t) => t.type === 'salida');
  const totalIngresos = ingresos.reduce((s, t) => s + t.amount, 0);
  const totalGastos = gastos.reduce((s, t) => s + t.amount, 0);
  const count = transactions.length;

  return {
    totalIngresos,
    totalGastos,
    balanceNeto: totalIngresos - totalGastos,
    promedioTransaccion: count > 0 ? transactions.reduce((s, t) => s + t.amount, 0) / count : 0,
    transaccionMasAlta: count > 0 ? Math.max(...transactions.map((t) => t.amount)) : 0,
    transaccionMasBaja: count > 0 ? Math.min(...transactions.map((t) => t.amount)) : 0,
    pendientesPorcentaje:
      count > 0 ? (transactions.filter((t) => t.status === 'pendiente').length / count) * 100 : 0,
    gastosPorcentaje: totalIngresos > 0 ? (totalGastos / totalIngresos) * 100 : 0,
  };
}

function getWeeklyTrends(transactions) {
  const weeks = {};
  transactions.forEach((transaction) => {
    const date = transaction.date instanceof Date ? transaction.date : new Date(transaction.date);
    const weekStart = new Date(date);
    weekStart.setDate(date.getDate() - date.getDay());
    const weekKey = weekStart.toISOString().split('T')[0];

    if (!weeks[weekKey]) {
      weeks[weekKey] = { ingresos: 0, gastos: 0, cantidad: 0 };
    }
    weeks[weekKey].cantidad += 1;
    if (transaction.type === 'entrada') weeks[weekKey].ingresos += transaction.amount;
    else weeks[weekKey].gastos += transaction.amount;
  });

  return Object.entries(weeks)
    .sort(([a], [b]) => new Date(a) - new Date(b))
    .slice(-4);
}

function getPaymentPatterns(transactions) {
  const patterns = { porDiaSemana: {}, porHoraPago: {}, tiempoPromedioPago: 0 };
  const dayNames = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  transactions.forEach((transaction) => {
    const date = transaction.date instanceof Date ? transaction.date : new Date(transaction.date);
    const dayName = dayNames[date.getDay()];
    patterns.porDiaSemana[dayName] = (patterns.porDiaSemana[dayName] || 0) + 1;
  });
  return patterns;
}

export default createAiAnalysisHandler();
