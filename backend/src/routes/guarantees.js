/**
 * Guarantee Routes
 * Rutas para gestion de garantias aduaneras
 */
const express = require('express');
const router = express.Router();
const guaranteeController = require('../controllers/guaranteeController');
const { auth, requireAuth, requireRole } = require('../middleware/auth');

// Un `viewer` consulta y calcula, pero no cambia garantias.
const puedeEscribir = requireRole('admin', 'supervisor', 'agent');

// Explicito, no por accidente: sin esto el 401 solo llegaba porque el
// controller reventaba al leer req.user._id, y cualquier ruta que no lo
// tocara quedaria abierta.
router.use(auth);

// Todas las rutas requieren autenticacion
router.use(requireAuth);

/**
 * @openapi
 * /api/guarantees:
 *   get:
 *     tags: [admin]
 *     summary: Listar garantías aduaneras del tenant
 *   post:
 *     tags: [admin]
 *     summary: Registrar nueva garantía (GRN)
 * /api/guarantees/stats:
 *   get:
 *     tags: [admin]
 *     summary: KPIs garantías (activas, saldo disponible, por vencer)
 * /api/guarantees/alerts:
 *   get:
 *     tags: [admin]
 *     summary: Alertas de garantías (saldo bajo, vencimientos)
 * /api/guarantees/calculate:
 *   post:
 *     tags: [admin]
 *     summary: Calcular garantía requerida por una operación
 * /api/guarantees/{id}:
 *   get:
 *     tags: [admin]
 *     summary: Detalle de garantía
 *   put:
 *     tags: [admin]
 *     summary: Actualizar garantía
 */
// Estadisticas y alertas
router.get('/stats', guaranteeController.getStats);
router.get('/alerts', guaranteeController.getAlerts);
router.get('/report', guaranteeController.generateReport);

// Calcular garantia requerida
router.post('/calculate', guaranteeController.calculate);

// Buscar garantia adecuada
router.get('/find-suitable', guaranteeController.findSuitable);

// CRUD
router.get('/', guaranteeController.list);
router.post('/', puedeEscribir, guaranteeController.create);
router.get('/:id', guaranteeController.get);
router.put('/:id', puedeEscribir, guaranteeController.update);

// Movimientos
router.get('/:id/movements', guaranteeController.getMovements);

// Acciones de estado
router.post('/:id/activate', puedeEscribir, guaranteeController.activate);
router.post('/:id/renew', puedeEscribir, guaranteeController.renew);
router.post('/:id/suspend', puedeEscribir, guaranteeController.suspend);
router.post('/:id/cancel', puedeEscribir, guaranteeController.cancel);

// Consumo y liberacion
router.post('/:id/consume', puedeEscribir, guaranteeController.consume);
router.post('/:id/release', puedeEscribir, guaranteeController.release);

// Vinculacion con expedientes
router.post('/:id/link-expedition', puedeEscribir, guaranteeController.linkExpedition);
router.post('/:id/release-expedition', puedeEscribir, guaranteeController.releaseExpedition);

// Documentos
router.post('/:id/document', puedeEscribir, guaranteeController.addDocument);

// Alertas
router.post('/:id/alerts/:alertId/acknowledge', puedeEscribir, guaranteeController.acknowledgeAlert);

// ===========================================
// AI ENDPOINTS - LUCI Integration
// ===========================================

// Analizar necesidades de garantia para operacion
router.post('/ai/analyze-needs', guaranteeController.aiAnalyzeNeeds);

// Recomendar tipo de garantia optimo
router.post('/ai/recommend-type', guaranteeController.aiRecommendType);

// Optimizar uso de garantias existentes
router.post('/ai/optimize', guaranteeController.aiOptimize);

// Calcular importe optimo con IA
router.post('/ai/smart-calculate', guaranteeController.aiSmartCalculate);

// Analisis completo de garantias
router.post('/ai/full-analysis', guaranteeController.aiFullAnalysis);

// Obtener ultimo analisis
router.get('/ai/analysis', guaranteeController.getAiAnalysis);

module.exports = router;
