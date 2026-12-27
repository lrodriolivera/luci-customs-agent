/**
 * Channel Prediction Service
 * ML-based prediction of customs channel assignment
 * Phase 6.5: Advanced Machine Learning
 */

const logger = require('../../config/logger');
const { estimarCircuito, NOTA_ESTIMACION } = require('../analytics/estimacionCircuito');
const { crearEstadoPorTenant } = require('./estadoPorTenant');

// ==================== Risk Factors Configuration ====================

/**
 * Risk weights for different factors
 * Based on historical AEAT patterns and customs expertise
 */
const RISK_WEIGHTS = {
  // Country risk factors (0-1 scale)
  countryRisk: {
    high: ['CN', 'HK', 'TR', 'AE', 'PK', 'BD', 'VN', 'IN', 'TH', 'MY'],
    medium: ['MX', 'BR', 'AR', 'CL', 'CO', 'PE', 'EG', 'MA', 'ZA', 'NG'],
    low: ['US', 'CA', 'JP', 'KR', 'AU', 'NZ', 'SG', 'CH', 'NO', 'GB'],
    eu: ['DE', 'FR', 'IT', 'NL', 'BE', 'PT', 'PL', 'AT', 'SE', 'DK', 'FI', 'IE', 'CZ', 'RO', 'HU', 'GR']
  },

  // Product category risk (TARIC chapters)
  productRisk: {
    high: ['84', '85', '61', '62', '63', '64', '42', '71', '90', '95'], // Electronics, textiles, leather, jewelry, toys
    medium: ['39', '73', '94', '87', '69', '70', '44', '48'], // Plastics, iron, furniture, vehicles
    low: ['01', '02', '03', '04', '07', '08', '09', '10', '15', '17', '19', '20', '21', '22'] // Food products
  },

  // Value thresholds (EUR)
  valueThresholds: {
    veryHigh: 500000,
    high: 100000,
    medium: 50000,
    low: 10000
  },

  // Operator history factors
  operatorHistory: {
    newOperator: 0.3,
    previousIssues: 0.4,
    goodHistory: -0.2,
    oeaCertified: -0.4
  }
};

// ==================== Historical Data Storage ====================

// In-memory storage for demo (use MongoDB in production)
// Historial y feedback por tenant (ver estadoPorTenant). La precision del modelo
// se deriva del feedback del propio ambito, no de una variable global.
const estado = crearEstadoPorTenant(() => ({ predictions: new Map(), feedback: [] }));
const PRECISION_INICIAL = 0.85;

function _feedbackVisible(tenantId) {
  return estado.visibles(tenantId)
    .flatMap(c => c.feedback)
    .sort((a, b) => a.timestamp - b.timestamp);
}

/** Precision movil de los ultimos 100 feedback del ambito (0.85 si aun no hay). */
function _precision(tenantId) {
  const recientes = _feedbackVisible(tenantId).slice(-100);
  if (recientes.length === 0) return PRECISION_INICIAL;
  return recientes.filter(f => f.wasCorrect).length / recientes.length;
}
let modelVersion = '1.0.0';

// ==================== Feature Extraction ====================

/**
 * Extract features from operation data
 */
function extractFeatures(operationData) {
  const {
    originCountry,
    destinationCountry = 'ES',
    taricCode,
    customsValue,
    weight,
    declarationType,
    operatorNIF,
    operatorHistory = {},
    documents = [],
    previousDeclarations = 0
  } = operationData;

  const features = {
    // Geographic features
    originCountryRisk: calculateCountryRisk(originCountry),
    isEUOrigin: RISK_WEIGHTS.countryRisk.eu.includes(originCountry) ? 1 : 0,

    // Product features
    taricChapter: taricCode ? taricCode.substring(0, 2) : '00',
    productRiskScore: calculateProductRisk(taricCode),

    // Value features
    customsValue: customsValue || 0,
    valueCategory: categorizeValue(customsValue),
    valuePerKg: weight > 0 ? (customsValue / weight) : 0,

    // Operator features
    isNewOperator: previousDeclarations < 5,
    operatorRiskScore: calculateOperatorRisk(operatorHistory),
    hasOEA: operatorHistory.oea || false,

    // Document features
    documentCount: documents.length,
    hasOriginCertificate: documents.some(d =>
      ['EUR1', 'FORM_A', 'ATR', 'ORIGIN'].includes(d.type?.toUpperCase())
    ),
    hasInvoice: documents.some(d => d.type?.toUpperCase() === 'INVOICE'),

    // Declaration features
    declarationType: declarationType || 'H1',
    isImport: declarationType !== 'AES',

    // Temporal features
    dayOfWeek: new Date().getDay(),
    monthOfYear: new Date().getMonth(),
    isEndOfQuarter: [2, 5, 8, 11].includes(new Date().getMonth())
  };

  return features;
}

/**
 * Calculate country risk score (0-1)
 */
function calculateCountryRisk(countryCode) {
  if (!countryCode) return 0.5;

  if (RISK_WEIGHTS.countryRisk.eu.includes(countryCode)) return 0.1;
  if (RISK_WEIGHTS.countryRisk.low.includes(countryCode)) return 0.2;
  if (RISK_WEIGHTS.countryRisk.medium.includes(countryCode)) return 0.5;
  if (RISK_WEIGHTS.countryRisk.high.includes(countryCode)) return 0.8;

  return 0.5; // Unknown country
}

/**
 * Calculate product risk score (0-1)
 */
function calculateProductRisk(taricCode) {
  if (!taricCode) return 0.5;

  const chapter = taricCode.substring(0, 2);

  if (RISK_WEIGHTS.productRisk.low.includes(chapter)) return 0.2;
  if (RISK_WEIGHTS.productRisk.medium.includes(chapter)) return 0.4;
  if (RISK_WEIGHTS.productRisk.high.includes(chapter)) return 0.7;

  return 0.5;
}

/**
 * Categorize value for risk assessment
 */
function categorizeValue(value) {
  if (!value) return 'unknown';
  if (value >= RISK_WEIGHTS.valueThresholds.veryHigh) return 'very_high';
  if (value >= RISK_WEIGHTS.valueThresholds.high) return 'high';
  if (value >= RISK_WEIGHTS.valueThresholds.medium) return 'medium';
  if (value >= RISK_WEIGHTS.valueThresholds.low) return 'low';
  return 'very_low';
}

/**
 * Calculate operator risk based on history
 */
function calculateOperatorRisk(history) {
  let risk = 0.3; // Base risk

  if (history.isNew) risk += RISK_WEIGHTS.operatorHistory.newOperator;
  if (history.previousIssues) risk += RISK_WEIGHTS.operatorHistory.previousIssues;
  if (history.goodHistory) risk += RISK_WEIGHTS.operatorHistory.goodHistory;
  if (history.oea) risk += RISK_WEIGHTS.operatorHistory.oeaCertified;

  return Math.max(0, Math.min(1, risk));
}

// ==================== Prediction Model ====================

/** Datos de la operacion para la estimacion comun: lo que no se ha informado no puntua. */
function datosParaEstimar(operationData) {
  const { originCountry, taricCode, customsValue, weight, documents, previousDeclarations, operatorHistory } = operationData;
  return {
    originCountry,
    commodityCode: taricCode,
    customsValue: Number(customsValue) || 0,
    weight,
    firstTimeImporter: previousDeclarations !== undefined && previousDeclarations < 5,
    documentsComplete: Array.isArray(documents)
      ? documents.some(d => d.type?.toUpperCase() === 'INVOICE')
      : undefined,
    oea: operatorHistory?.oea
  };
}

// ==================== Public API ====================

/**
 * Predict customs channel for an operation
 * @param {Object} operationData - Operation details
 * @returns {Object} Prediction result
 */
function predictChannel(operationData, tenantId) {
  try {
    // Extract features
    const features = extractFeatures(operationData);

    // La misma estimacion que el monitor de la AEAT
    const { riskScore, probabilities, predictedChannel, factors } = estimarCircuito(datosParaEstimar(operationData));
    const riesgo = (100 - probabilities.green) / 100;
    const riskFactors = factors.map(({ factor, impact }) => ({ factor, description: factor, severity: impact }));
    const recommendations = generateRecommendations(features, riskFactors, operationData);

    const prediction = {
      predictedChannel,
      confidence: probabilities[predictedChannel] / 100,
      probabilities,
      riskScore,
      note: NOTA_ESTIMACION,
      riskLevel: riesgo < 0.2 ? 'low' : riesgo < 0.4 ? 'medium' : riesgo < 0.6 ? 'high' : 'very_high',
      riskFactors,
      recommendations,
      features: {
        countryRisk: features.originCountryRisk,
        productRisk: features.productRiskScore,
        operatorRisk: features.operatorRiskScore,
        valueCategory: features.valueCategory
      },
      modelVersion,
      modelAccuracy: Math.round(_precision(tenantId) * 100),
      timestamp: new Date().toISOString()
    };

    // Store prediction for feedback loop
    const predictionId = `pred_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    estado.escribir(tenantId).predictions.set(predictionId, {
      ...prediction,
      operationData,
      createdAt: new Date()
    });

    prediction.predictionId = predictionId;

    logger.info('Channel prediction generated', {
      predictionId,
      predictedChannel,
      confidence: prediction.confidence
    });

    return {
      success: true,
      prediction
    };
  } catch (error) {
    logger.error('Channel prediction error:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Generate recommendations based on risk factors
 */
function generateRecommendations(features, riskFactors, operationData) {
  // Sin noticias de los documentos no se puede afirmar que falten.
  const conDocumentos = Array.isArray(operationData.documents);
  const recommendations = [];

  // Based on missing documents
  if (conDocumentos && !features.hasOriginCertificate && !features.isEUOrigin) {
    recommendations.push({
      priority: 'high',
      action: 'Obtener la prueba de origen que prevea el acuerdo con el país, si lo hay',
      benefit: 'Evitar canal amarillo y posible retraso'
    });
  }

  if (conDocumentos && !features.hasInvoice) {
    recommendations.push({
      priority: 'high',
      action: 'Adjuntar factura comercial completa',
      benefit: 'Documento obligatorio para despacho'
    });
  }

  // Based on high risk
  const highRiskFactors = riskFactors.filter(f => f.severity === 'high');
  if (highRiskFactors.length > 0) {
    recommendations.push({
      priority: 'medium',
      action: 'Preparar documentacion adicional de soporte (contratos, catalogos, fichas tecnicas)',
      benefit: 'Acelerar respuesta ante posible requerimiento'
    });
  }

  // OEA recommendation
  if (!features.hasOEA && features.operatorRiskScore > 0.3) {
    recommendations.push({
      priority: 'low',
      action: 'Considerar certificacion OEA para el importador',
      benefit: 'Reduccion significativa de inspecciones a largo plazo'
    });
  }

  // Value documentation
  if (features.valueCategory === 'very_high' || features.valuePerKg < 2) {
    recommendations.push({
      priority: 'high',
      action: 'Preparar justificacion de valor (listas de precios, comparativas de mercado)',
      benefit: 'Defensa ante posible ajuste de valor en aduana'
    });
  }

  return recommendations;
}

/**
 * Record actual channel for feedback loop
 * @param {string} predictionId - Prediction ID
 * @param {string} actualChannel - Actual assigned channel
 */
function recordFeedback(predictionId, actualChannel, tenantId) {
  const cubo = estado.visibles(tenantId).find(c => c.predictions.has(predictionId));
  const prediction = cubo && cubo.predictions.get(predictionId);

  if (!prediction) {
    return { success: false, error: 'Prediction not found' };
  }

  const feedback = {
    predictionId,
    predictedChannel: prediction.predictedChannel,
    actualChannel,
    wasCorrect: prediction.predictedChannel === actualChannel,
    features: prediction.features,
    timestamp: new Date()
  };

  cubo.feedback.push(feedback);

  // Model accuracy: rolling average of last 100 feedback of the scope
  const modelAccuracy = _precision(tenantId);

  logger.info('Feedback recorded', {
    predictionId,
    wasCorrect: feedback.wasCorrect,
    newAccuracy: modelAccuracy
  });

  return {
    success: true,
    feedback,
    modelAccuracy: Math.round(modelAccuracy * 100)
  };
}

/**
 * Get prediction statistics
 */
function getStatistics(tenantId) {
  const feedbackData = _feedbackVisible(tenantId);
  const totalPredictions = estado.visibles(tenantId).reduce((n, c) => n + c.predictions.size, 0);
  const totalFeedback = feedbackData.length;
  const correctPredictions = feedbackData.filter(f => f.wasCorrect).length;

  // Channel distribution from feedback
  const channelDistribution = feedbackData.reduce((acc, f) => {
    acc[f.actualChannel] = (acc[f.actualChannel] || 0) + 1;
    return acc;
  }, {});

  return {
    success: true,
    statistics: {
      totalPredictions,
      totalFeedback,
      accuracy: totalFeedback > 0 ? Math.round((correctPredictions / totalFeedback) * 100) : null,
      channelDistribution,
      modelVersion,
      lastUpdated: new Date().toISOString()
    }
  };
}

/**
 * Batch prediction for multiple operations
 */
function batchPredict(operations, tenantId) {
  const results = operations.map(op => {
    const result = predictChannel(op, tenantId);
    return {
      operationId: op.id || op.reference,
      ...result.prediction
    };
  });

  // Summary statistics
  const summary = {
    total: results.length,
    byChannel: results.reduce((acc, r) => {
      acc[r.predictedChannel] = (acc[r.predictedChannel] || 0) + 1;
      return acc;
    }, {}),
    averageRiskScore: Math.round(
      results.reduce((sum, r) => sum + r.riskScore, 0) / results.length
    ),
    highRiskCount: results.filter(r => r.riskLevel === 'high' || r.riskLevel === 'very_high').length
  };

  return {
    success: true,
    predictions: results,
    summary
  };
}

module.exports = {
  predictChannel,
  recordFeedback,
  getStatistics,
  batchPredict,
  extractFeatures,
  // Expose for testing
  RISK_WEIGHTS,
  calculateCountryRisk,
  calculateProductRisk
};
