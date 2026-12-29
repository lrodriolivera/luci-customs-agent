const express = require('express');
const router = express.Router();
const expeditionController = require('../controllers/expeditionController');
const { auth, requirePermission } = require('../middleware/auth');
const { expeditionValidators } = require('../middleware/validators');

// Todas las rutas requieren autenticacion
router.use(auth);

// Estadisticas (antes de :id para evitar conflicto)
router.get('/stats', expeditionController.getStats);

/**
 * @openapi
 * /api/expeditions:
 *   get:
 *     tags: [expeditions]
 *     summary: Listar expedientes (tenant-scoped, paginado)
 *     parameters:
 *       - { in: query, name: status, schema: { type: string } }
 *       - { in: query, name: country, schema: { type: string, enum: [ES, NL] } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20 } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *     responses:
 *       200: { description: Lista paginada }
 *   post:
 *     tags: [expeditions]
 *     summary: Crear expediente
 *     responses:
 *       201: { description: Creado }
 *
 * /api/expeditions/{id}:
 *   get:
 *     tags: [expeditions]
 *     summary: Obtener expediente (tenant-guarded)
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Expediente }
 *       404: { description: No encontrado o pertenece a otro tenant }
 *   put:
 *     tags: [expeditions]
 *     summary: Actualizar expediente
 *   delete:
 *     tags: [expeditions]
 *     summary: Eliminar expediente (soft-delete)
 */
router.get('/', expeditionValidators.list, expeditionController.list);
router.post('/', requirePermission('canCreateExpeditions'), expeditionValidators.create, expeditionController.create);
router.get('/:id', expeditionValidators.getById, expeditionController.getById);
router.put('/:id', expeditionValidators.update, expeditionController.update);
// Arancel e IVA de la partida segun el Arancel Integrado de la AEAT.
router.post('/:id/goods/:goodId/aeat-rates', expeditionValidators.getById, expeditionController.applyAeatRates);
// Documentos de la casilla 44 de la partida segun el Arancel Integrado de la AEAT.
router.put('/:id/goods/:goodId/documentos-c44', expeditionValidators.getById, expeditionController.setDocumentosC44);
// Certificado de deforestacion (EUDR) que exige cada partida y opciones para cumplirlo.
router.get('/:id/deforestacion', expeditionValidators.getById, expeditionController.getDeforestacion);
// Contingentes y derechos adicionales de cada partida, y el que elige la agente.
router.get('/:id/contingentes', expeditionValidators.getById, expeditionController.getContingentes);
router.put('/:id/goods/:goodId/contingente', expeditionValidators.getById, expeditionController.setContingente);
// Codigos adicionales TARIC (antidumping, antisubvencion, arancel, control) y los que elige la agente.
router.get('/:id/codigos-adicionales', expeditionValidators.getById, expeditionController.getCodigosAdicionales);
router.put('/:id/goods/:goodId/codigos-adicionales', expeditionValidators.getById, expeditionController.setCodigosAdicionales);
// Impuesto especial de la partida segun el Arancel Integrado de la AEAT.
router.post('/:id/goods/:goodId/impuesto-especial', expeditionValidators.getById, expeditionController.setImpuestoEspecial);
router.delete('/:id/goods/:goodId/impuesto-especial', expeditionValidators.getById, expeditionController.setImpuestoEspecial);
router.delete('/:id', requirePermission('canDeleteExpeditions'), expeditionValidators.getById, expeditionController.remove);

// Acciones especiales
router.get('/:id/checklist', expeditionValidators.getById, expeditionController.getChecklist);
router.post('/:id/checklist', expeditionValidators.getById, expeditionController.regenerateChecklist);
router.post('/:id/send-portal-link', expeditionValidators.getById, expeditionController.sendPortalLink);
// La agente envia al cliente el H1 admitido con los datos del modelo 031.
router.post('/:id/enviar-pago-031', expeditionValidators.getById, require('../controllers/pago031Controller').enviarPago031);

// ===========================================
// AI ENDPOINTS - LUCI Integration
// ===========================================

// Sugerir documentos faltantes
router.post('/:id/ai/suggest-documents', expeditionValidators.getById, expeditionController.aiSuggestDocuments);

// Análisis de riesgo
router.post('/:id/ai/analyze-risk', expeditionValidators.getById, expeditionController.aiAnalyzeRisk);

// Sugerir clasificación TARIC
router.post('/:id/ai/suggest-taric', expeditionValidators.getById, expeditionController.aiSuggestTaric);

// Detectar inconsistencias
router.post('/:id/ai/detect-inconsistencies', expeditionValidators.getById, expeditionController.aiDetectInconsistencies);

// Análisis completo (todos los anteriores combinados)
router.post('/:id/ai/full-analysis', expeditionValidators.getById, expeditionController.aiFullAnalysis);

// Obtener último análisis IA
// Analisis que hace el modelo de respaldo en segundo plano
router.get('/:id/ai/:analisis(suggest-documents|analyze-risk|detect-inconsistencies)/:trabajo', expeditionValidators.getById, expeditionController.leerAnalisisPendiente);

router.get('/:id/ai/analysis', expeditionValidators.getById, expeditionController.getAiAnalysis);

// Aplicar sugerencia de clasificación TARIC a un item
router.post('/:id/ai/apply-taric/:itemIndex', expeditionValidators.getById, expeditionController.applyTaricSuggestion);

module.exports = router;
