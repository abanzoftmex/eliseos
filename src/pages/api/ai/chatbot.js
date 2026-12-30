import { GoogleGenerativeAI } from '@google/generative-ai';
import { adminDb } from '../../../core/firebase/admin.js';
import {
  enhanceQuery,
  analyzeQueryType,
  determineVisualizationComponents,
  prepareDataForQuery,
} from '../../../modules/finanzas/utils/queryEnhancer.js';
import { DIVISIONS } from '../../../modules/finanzas/constants/divisions.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import { applyNoStoreHeaders } from '../../../../lib/server/memberLookupAdmin.js';
import {
  checkAiRateLimit,
  loadFinanzasAiSnapshotAdmin,
  redactPiiText,
} from '../../../../lib/server/finanzasAiAdminService.js';

const MAX_QUESTION_LENGTH = 1000;

// Límites acotados de lectura (nunca ilimitados ni >1000 para prevenir abuso/DoS)
const QUERY_LIMITS = {
  quick: 100,
  monthly: 300,
  quarterly: 500,
  yearly: 800,
  historical: 1000,
};

function formatCurrency(amount) {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
  }).format(amount || 0);
}

function determineQueryLimit(question) {
  const q = question.toLowerCase();
  if (q.includes('balance actual') || q.includes('estado actual') || q.includes('hoy') || q.includes('ahora')) {
    return QUERY_LIMITS.quick;
  }
  if (
    q.includes('tendencia') ||
    q.includes('evolución') ||
    q.includes('histórico') ||
    q.includes('comparación') ||
    q.includes('análisis completo') ||
    q.includes('todo el año')
  ) {
    return QUERY_LIMITS.historical;
  }
  if (q.includes('año') || q.includes('anual') || q.includes('últimos 12 meses')) {
    return QUERY_LIMITS.yearly;
  }
  if (q.includes('trimestre') || q.includes('últimos 3 meses') || q.includes('últimos 6 meses')) {
    return QUERY_LIMITS.quarterly;
  }
  return QUERY_LIMITS.monthly;
}

function getAnalysisScope(limit, actualTransactions) {
  const limitTypes = {
    [QUERY_LIMITS.quick]: 'rápido',
    [QUERY_LIMITS.monthly]: 'mensual',
    [QUERY_LIMITS.quarterly]: 'trimestral',
    [QUERY_LIMITS.yearly]: 'anual',
    [QUERY_LIMITS.historical]: 'histórico',
  };
  const limitType = limitTypes[limit] || 'personalizado';
  const isLimited = Boolean(limit && actualTransactions >= limit);

  return {
    limitApplied: limit,
    limitType,
    transactionsAnalyzed: actualTransactions,
    isLimited,
    coverage: isLimited ? 'parcial' : 'completo',
    message: `Transacciones analizadas para llegar a la respuesta: ${actualTransactions}${isLimited ? ' (vista parcial)' : ''}`,
  };
}

export function createAiChatbotHandler(deps = {}) {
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
        message: 'Demasiadas consultas al asistente IA. Intenta nuevamente en unos segundos.',
      });
    }

    const rawQuestion = req.body?.question;
    if (typeof rawQuestion !== 'string' || !rawQuestion.trim()) {
      return res.status(400).json({ success: false, message: 'Pregunta requerida' });
    }
    const cleanQuestion = rawQuestion.trim();
    if (cleanQuestion.length > MAX_QUESTION_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `La pregunta excede el límite máximo de ${MAX_QUESTION_LENGTH} caracteres.`,
      });
    }

    const apiKey = env.GOOGLE_AI_API_KEY;
    if (!customGenerateContent && (!apiKey || !String(apiKey).trim())) {
      return res.status(503).json({
        success: false,
        message: 'El asistente IA no está configurado en el servidor.',
      });
    }

    try {
      const transactionLimit = determineQueryLimit(cleanQuestion);
      const enhancedQuestion = enhanceQuery(cleanQuestion);
      const queryAnalysis = analyzeQueryType(enhancedQuestion);

      const { transactions, concepts, providers, generals, subconcepts } =
        await loadFinanzasAiSnapshotAdmin(
          { limit: transactionLimit, includeGeneralsAndSubconcepts: true },
          dbSvc
        );

      const divisions = DIVISIONS;
      const financialData = prepareFinancialData(transactions, concepts, providers);
      const querySpecificData = prepareDataForQuery(
        transactions,
        concepts,
        providers,
        generals,
        subconcepts,
        divisions,
        queryAnalysis
      );
      const visualizationComponents = determineVisualizationComponents(queryAnalysis, querySpecificData);
      const questionAnalysis = analyzeQuestion(enhancedQuestion);
      const filteredData = filterDataByQuestion(financialData, questionAnalysis);

      const response = await generateChatbotResponse({
        question: enhancedQuestion,
        filteredData,
        questionAnalysis,
        querySpecificData,
        visualizationComponents,
        systemData: { generals, concepts, subconcepts, providers, divisions },
        apiKey,
        customGenerateContent,
      });

      const analysisScope = getAnalysisScope(transactionLimit, transactions.length);

      return res.status(200).json({
        success: true,
        response: response.text,
        data: {
          ...(response.data || {}),
          analysisScope,
        },
      });
    } catch (error) {
      console.error('Error in chatbot API:', error?.message);
      return res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
      });
    }
  };
}

function prepareFinancialData(transactions, concepts, providers) {
  const now = new Date();
  const filterByDate = (days) => {
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    return transactions.filter((t) => t.date >= cutoff);
  };

  const calculateMetrics = (set) => {
    const ingresos = set.filter((t) => t.type === 'entrada');
    const gastos = set.filter((t) => t.type === 'salida');
    const totalIngresos = ingresos.reduce((s, t) => s + t.amount, 0);
    const totalGastos = gastos.reduce((s, t) => s + t.amount, 0);
    return {
      totalIngresos,
      totalGastos,
      balance: totalIngresos - totalGastos,
      numeroTransacciones: set.length,
      numeroIngresos: ingresos.length,
      numeroGastos: gastos.length,
    };
  };

  const gastosPorConcepto = concepts
    .map((concept) => {
      const list = transactions.filter((t) => t.conceptId === concept.id && t.type === 'salida');
      const total = list.reduce((s, t) => s + t.amount, 0);
      return {
        concepto: concept.name,
        conceptId: concept.id,
        total,
        numeroTransacciones: list.length,
        porcentaje: 0,
      };
    })
    .filter((item) => item.total > 0);

  const totalGastos = gastosPorConcepto.reduce((s, item) => s + item.total, 0);
  gastosPorConcepto.forEach((item) => {
    item.porcentaje = totalGastos > 0 ? (item.total / totalGastos) * 100 : 0;
  });
  gastosPorConcepto.sort((a, b) => b.total - a.total);

  const gastosPorProveedor = providers
    .map((provider) => {
      const list = transactions.filter((t) => t.providerId === provider.id && t.type === 'salida');
      const total = list.reduce((s, t) => s + t.amount, 0);
      return {
        proveedor: provider.name,
        providerId: provider.id,
        total,
        numeroTransacciones: list.length,
        porcentaje: totalGastos > 0 ? (total / totalGastos) * 100 : 0,
      };
    })
    .filter((item) => item.total > 0)
    .sort((a, b) => b.total - a.total);

  const divisionLabels = {
    general: 'General',
    '2da_division': '2nda división profesional',
    '3ra_division': '3ra división profesional',
  };

  const gastosPorDivision = Object.keys(divisionLabels)
    .map((val) => {
      const list = transactions.filter((t) => t.type === 'salida' && t.division === val);
      const total = list.reduce((s, t) => s + t.amount, 0);
      return {
        division: divisionLabels[val],
        divisionValue: val,
        total,
        numeroTransacciones: list.length,
        porcentaje: totalGastos > 0 ? (total / totalGastos) * 100 : 0,
      };
    })
    .filter((item) => item.total > 0)
    .sort((a, b) => b.total - a.total);

  const transaccionesDetalladas = transactions.map((t) => {
    const concept = concepts.find((c) => c.id === t.conceptId);
    const provider = providers.find((p) => p.id === t.providerId);
    const date = t.date instanceof Date ? t.date : new Date(t.date);
    return {
      id: t.id,
      amount: t.amount,
      type: t.type,
      description: t.description,
      date,
      dateString: date.toLocaleDateString('es-MX'),
      month: date.toLocaleDateString('es-MX', { month: 'long' }),
      year: date.getFullYear(),
      concept: concept ? concept.name : 'Sin concepto',
      conceptId: t.conceptId,
      provider: provider ? provider.name : 'Sin proveedor',
      providerId: t.providerId,
      status: t.status,
      division: t.division || null,
    };
  });

  return {
    metricas: {
      ultimaSemana: calculateMetrics(filterByDate(7)),
      ultimoMes: calculateMetrics(filterByDate(30)),
      ultimos2Meses: calculateMetrics(filterByDate(60)),
      ultimos3Meses: calculateMetrics(filterByDate(90)),
      ultimos6Meses: calculateMetrics(filterByDate(180)),
      ultimoAno: calculateMetrics(filterByDate(365)),
      total: calculateMetrics(transactions),
    },
    gastosPorConcepto,
    gastosPorProveedor,
    gastosPorDivision,
    transaccionesDetalladas,
    transaccionesPendientes: transactions.filter((t) => t.status === 'pendiente').length,
    numeroTotalTransacciones: transactions.length,
  };
}

function analyzeQuestion(question) {
  const q = question.toLowerCase();
  const currentDate = new Date();
  const analysis = {
    timeframe: null,
    specificMonth: null,
    specificYear: null,
    metrics: [],
    chartType: null,
    chartSubtype: null,
  };

  const months = {
    enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
    julio: 6, agosto: 7, septiembre: 8, octubre: 9, noviembre: 10, diciembre: 11,
  };

  for (const [name, idx] of Object.entries(months)) {
    if (q.includes(name)) {
      analysis.specificMonth = idx;
      analysis.timeframe = 'specific_month';
      break;
    }
  }

  const yearMatch = q.match(/\b(20\d{2})\b/);
  if (yearMatch) analysis.specificYear = Number.parseInt(yearMatch[1], 10);
  else if (analysis.specificMonth !== null) analysis.specificYear = currentDate.getFullYear();

  if (!analysis.timeframe) {
    if (q.includes('último mes') || q.includes('este mes') || q.includes('mes actual')) {
      analysis.timeframe = 'current_month';
    } else if (q.includes('últimos 2 meses') || q.includes('dos meses')) {
      analysis.timeframe = 'last_2_months';
    } else if (q.includes('esta semana') || q.includes('semana actual')) {
      analysis.timeframe = 'current_week';
    } else if (q.includes('año') || q.includes('anual')) {
      analysis.timeframe = 'current_year';
    }
  }

  if (q.includes('gasto') || q.includes('gasté')) analysis.metrics.push('gastos');
  if (q.includes('ingreso')) analysis.metrics.push('ingresos');
  if (q.includes('balance')) analysis.metrics.push('balance');

  if (q.includes('distribución') || q.includes('porcentaje') || q.includes('categoría')) {
    analysis.chartType = 'bar';
  } else if (q.includes('tendencia') || q.includes('tiempo') || q.includes('evolución')) {
    analysis.chartType = 'line';
  } else if (q.includes('comparar') || q.includes('vs') || q.includes('mayores gastos')) {
    analysis.chartType = 'bar';
  }

  return analysis;
}

function filterDataByQuestion(financialData, questionAnalysis) {
  const now = new Date();
  let list = financialData.transaccionesDetalladas;

  if (questionAnalysis.timeframe === 'specific_month' && questionAnalysis.specificMonth !== null) {
    const targetYear = questionAnalysis.specificYear || now.getFullYear();
    list = list.filter((t) => t.date.getMonth() === questionAnalysis.specificMonth && t.date.getFullYear() === targetYear);
  } else if (questionAnalysis.timeframe === 'current_month') {
    list = list.filter((t) => t.date.getMonth() === now.getMonth() && t.date.getFullYear() === now.getFullYear());
  } else if (questionAnalysis.timeframe === 'current_week') {
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    list = list.filter((t) => t.date >= startOfWeek);
  } else if (questionAnalysis.timeframe === 'last_2_months') {
    const cutoff = new Date(now);
    cutoff.setMonth(now.getMonth() - 2);
    list = list.filter((t) => t.date >= cutoff);
  }

  const gastos = list.filter((t) => t.type === 'salida');
  const ingresos = list.filter((t) => t.type === 'entrada');
  const totalGastos = gastos.reduce((s, t) => s + t.amount, 0);
  const totalIngresos = ingresos.reduce((s, t) => s + t.amount, 0);

  const byConcept = {};
  const byProvider = {};
  const byDivision = {};
  gastos.forEach((t) => {
    const c = (t.concept || 'Sin concepto').trim();
    byConcept[c] = (byConcept[c] || 0) + t.amount;
    const p = (t.provider || 'Sin proveedor').trim();
    byProvider[p] = (byProvider[p] || 0) + t.amount;
    if (t.division) {
      byDivision[t.division] = (byDivision[t.division] || 0) + t.amount;
    }
  });

  return {
    metricas: {
      totalGastos,
      totalIngresos,
      balance: totalIngresos - totalGastos,
      numeroTransacciones: list.length,
      numeroGastos: gastos.length,
      numeroIngresos: ingresos.length,
      promedioGasto: gastos.length > 0 ? totalGastos / gastos.length : 0,
    },
    gastosPorConcepto: Object.entries(byConcept)
      .map(([concepto, total]) => ({
        concepto,
        total,
        porcentaje: totalGastos > 0 ? (total / totalGastos) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total),
    gastosPorProveedor: Object.entries(byProvider)
      .map(([proveedor, total]) => ({
        proveedor,
        total,
        porcentaje: totalGastos > 0 ? (total / totalGastos) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total),
    gastosPorDivision: Object.entries(byDivision)
      .map(([division, total]) => ({
        division,
        total,
        porcentaje: totalGastos > 0 ? (total / totalGastos) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total),
    transaccionesDetalladas: list,
    periodo: questionAnalysis.timeframe || 'all',
  };
}

async function generateChatbotResponse({
  question,
  filteredData,
  questionAnalysis,
  querySpecificData,
  visualizationComponents,
  systemData,
  apiKey,
  customGenerateContent,
}) {
  // Payload acotado y libre de PII para el prompt externo (máx 25 grupos y 30 transacciones recientes)
  const promptData = {
    periodo: filteredData.periodo,
    metricas: filteredData.metricas,
    gastosPorConcepto: filteredData.gastosPorConcepto.slice(0, 25),
    gastosPorProveedor: filteredData.gastosPorProveedor.slice(0, 25),
    gastosPorDivision: filteredData.gastosPorDivision.slice(0, 10),
    transaccionesRecientes: filteredData.transaccionesDetalladas
      .slice(0, 30)
      .map((t) => ({
        amount: t.amount,
        type: t.type,
        dateString: t.dateString,
        concept: t.concept,
        provider: t.provider,
        status: t.status,
        division: t.division,
        description: redactPiiText(t.description || '', 120),
      })),
  };

  const safeQuestion = redactPiiText(question, MAX_QUESTION_LENGTH);
  const prompt = `
[Fecha actual: ${new Date().toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric' })}]
Eres un asistente financiero experto de Elíseos. Analiza esta pregunta: "${safeQuestion}"

DATOS FINANCIEROS AGREGADOS (sin PII):
${JSON.stringify(promptData, null, 2)}

${
  querySpecificData
    ? `DATOS ESPECÍFICOS:
- Categorías generales: ${JSON.stringify((querySpecificData.chartData || []).slice(0, 25))}
- Métricas específicas: ${JSON.stringify(querySpecificData.metrics || {})}`
    : ''
}
${
  visualizationComponents?.length
    ? `VISUALIZACIONES SUGERIDAS: ${visualizationComponents.map((c) => `${c.type}:${c.title}`).join(', ')}`
    : ''
}
CATÁLOGOS: Generales=${systemData?.generals?.length || 0}, Conceptos=${systemData?.concepts?.length || 0}, Proveedores=${systemData?.providers?.length || 0}.

Responde ÚNICAMENTE con JSON válido:
{
  "text": "respuesta narrativa clara con montos en MXN",
  "data": {
    "metrics": {},
    "percentages": [],
    "chartData": { "type": "bar", "data": [] }
  }
}`;

  try {
    let text;
    if (customGenerateContent) {
      text = await customGenerateContent(prompt);
    } else {
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
      const result = await model.generateContent(prompt);
      text = result.response.text();
    }

    const cleanedText = String(text || '')
      .replace(/```json\n?/g, '')
      .replace(/\n?```/g, '')
      .trim();
    const parsedResponse = JSON.parse(cleanedText);
    if (!parsedResponse.data || typeof parsedResponse.data !== 'object') {
      parsedResponse.data = {};
    }

    if (!parsedResponse.data.transactions && filteredData.transaccionesDetalladas) {
      let txList = filteredData.transaccionesDetalladas;
      if (questionAnalysis.metrics.includes('gastos') && !questionAnalysis.metrics.includes('ingresos')) {
        txList = txList.filter((t) => t.type === 'salida');
      } else if (questionAnalysis.metrics.includes('ingresos') && !questionAnalysis.metrics.includes('gastos')) {
        txList = txList.filter((t) => t.type === 'entrada');
      }
      parsedResponse.data.transactions = txList
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .slice(0, 20);
    }

    return parsedResponse;
  } catch {
    return generateFallbackResponse(filteredData);
  }
}

function generateFallbackResponse(filteredData) {
  const { metricas, gastosPorConcepto } = filteredData;
  const topConcepto = gastosPorConcepto[0];
  return {
    text: `Resumen general: Gastos totales: **${formatCurrency(metricas.totalGastos)}**, Ingresos totales: **${formatCurrency(metricas.totalIngresos)}**, Balance: **${formatCurrency(metricas.balance)}**.${topConcepto ? ` Mayor gasto en **${topConcepto.concepto}** (${Math.round(topConcepto.porcentaje)}%).` : ''}`,
    data: {
      metrics: {
        'Gastos Totales': metricas.totalGastos,
        'Ingresos Totales': metricas.totalIngresos,
        Balance: metricas.balance,
      },
      percentages: gastosPorConcepto.slice(0, 3).map((item) => ({
        label: item.concepto,
        percentage: Math.round(item.porcentaje * 10) / 10,
        value: item.total,
      })),
      chartData: null,
    },
  };
}

export default createAiChatbotHandler();
