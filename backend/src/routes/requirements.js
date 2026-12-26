/**
 * Requirements Routes
 * Rutas para gestion de requerimientos AEAT y paraduaneros
 */

const express = require('express');
const router = express.Router();
const requirementController = require('../controllers/requirementController');
const { auth, requireRole } = require('../middleware/auth');

const puedeEscribir = requireRole('admin', 'supervisor', 'agent');

// Todas las rutas requieren autenticacion
router.use(auth);

// GET /api/requirements - Listar requerimientos con filtros
router.get('/', requirementController.getRequirements);

// GET /api/requirements/stats - Estadisticas de requerimientos
router.get('/stats', requirementController.getStats);

// GET /api/requirements/expedition/:expeditionId - Requerimientos de un expediente
router.get('/expedition/:expeditionId', requirementController.getByExpedition);

// GET /api/requirements/:id - Obtener requerimiento por ID
router.get('/:id', requirementController.getRequirementById);

// POST /api/requirements - Crear nuevo requerimiento
router.post('/', puedeEscribir, requirementController.createRequirement);

// PUT /api/requirements/:id - Actualizar requerimiento
router.put('/:id', puedeEscribir, requirementController.updateRequirement);

// POST /api/requirements/:id/response - Agregar respuesta
router.post('/:id/response', puedeEscribir, requirementController.addResponse);

// POST /api/requirements/:id/submit - Enviar respuesta a AEAT
router.post('/:id/submit', puedeEscribir, requirementController.submitToAEAT);

// PUT /api/requirements/:id/items/:itemId/provided - Marcar item como proporcionado
router.put('/:id/items/:itemId/provided', puedeEscribir, requirementController.markItemProvided);

// POST /api/requirements/:id/inspection/schedule - Programar inspeccion (canal rojo)
router.post('/:id/inspection/schedule', puedeEscribir, requirementController.scheduleInspection);

// POST /api/requirements/:id/inspection/result - Registrar resultado de inspeccion
router.post('/:id/inspection/result', puedeEscribir, requirementController.recordInspectionResult);

// POST /api/requirements/:id/resolve - Resolver requerimiento
router.post('/:id/resolve', puedeEscribir, requirementController.resolveRequirement);

// POST /api/requirements/:id/ai-response - Generar respuesta con IA (básico)
router.post('/:id/ai-response', puedeEscribir, requirementController.generateAIResponse);

// ===========================================
// AI ENDPOINTS AVANZADOS - LUCI Integration
// ===========================================

// Analizar documentación solicitada
router.post('/:id/ai/analyze-documents', puedeEscribir, requirementController.aiAnalyzeDocuments);

// Sugerir argumentación legal
router.post('/:id/ai/suggest-arguments', puedeEscribir, requirementController.aiSuggestArguments);

// Analizar riesgo del requerimiento
router.post('/:id/ai/analyze-risk', puedeEscribir, requirementController.aiAnalyzeRisk);

// Análisis completo
router.post('/:id/ai/full-analysis', puedeEscribir, requirementController.aiFullAnalysis);

// Generar borrador de respuesta formal
router.post('/:id/ai/draft-response', puedeEscribir, requirementController.aiDraftResponse);

module.exports = router;
