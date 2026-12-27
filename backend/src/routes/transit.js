/**
 * Transit Routes (NCTS)
 * Rutas para gestion de operaciones de transito T1/T2/TIR
 */

const express = require('express');
const router = express.Router();
const transitController = require('../controllers/transitController');
const { requireAuth, requireRole } = require('../middleware/auth');

// Escribir en un transito o presentar algo ante la AEAT en nombre del tenant:
// no un `viewer`. Las consultas a la IA que no guardan nada quedan abiertas.
const puedeEscribir = requireRole('admin', 'supervisor', 'agent');

// Todas las rutas requieren autenticacion
router.use(requireAuth);

// === RUTAS PRINCIPALES ===

/**
 * @openapi
 * /api/transit:
 *   get:
 *     tags: [declarations]
 *     summary: Listar operaciones de tránsito T1/T2/TIR (NCTS)
 *   post:
 *     tags: [declarations]
 *     summary: Crear operación de tránsito
 */
// Listar transitos
router.get('/', transitController.list);

/**
 * @openapi
 * /api/transit/stats:
 *   get:
 *     tags: [declarations]
 *     summary: KPIs tránsitos (activos, vencidos)
 */
router.get('/stats', transitController.getStats);

/**
 * @openapi
 * /api/transit/overdue:
 *   get:
 *     tags: [declarations]
 *     summary: Tránsitos con plazo vencido
 */
router.get('/overdue', transitController.getOverdue);

router.post('/', puedeEscribir, transitController.create);

/**
 * @openapi
 * /api/transit/{id}:
 *   get:
 *     tags: [declarations]
 *     summary: Detalle de tránsito (tenant-guarded)
 */
router.get('/:id', transitController.getById);

// Actualizar transito
router.put('/:id', puedeEscribir, transitController.update);

// Eliminar transito
router.delete('/:id', puedeEscribir, transitController.delete);

// === FLUJO NCTS ===

// Enviar declaracion a NCTS (IE015)
router.post('/:id/submit', puedeEscribir, transitController.submit);

// Mensajes del operador en la aduana de partida (guia NCTS6 v1.21, tabla 4.3):
// presentacion de la predeclaracion (CC170C, solo PA), modificacion (CC013C,
// solo PA) y anulacion (CC014C, PA o PG).
router.post('/:id/present', puedeEscribir, transitController.presentGoods);
router.post('/:id/amend', puedeEscribir, transitController.amend);
router.post('/:id/invalidate', puedeEscribir, transitController.invalidate);

// Liberar mercancias en partida (IE029)
router.post('/:id/release-departure', puedeEscribir, transitController.releaseAtDeparture);

// Iniciar transito
router.post('/:id/start', puedeEscribir, transitController.startTransit);

// Registrar paso por aduana de transito
router.post('/:id/transit-office', puedeEscribir, transitController.recordTransitOfficePassage);

// Registrar una incidencia del transporte (registro interno)
router.post('/:id/incidents', puedeEscribir, transitController.recordIncident);

// Notificar llegada a destino (IE160)
router.post('/:id/arrival', puedeEscribir, transitController.notifyArrival);

// Registrar resultado de control (IE143)
router.post('/:id/control', puedeEscribir, transitController.recordControlResult);

// Liberar mercancias en destino
router.post('/:id/release-goods', puedeEscribir, transitController.releaseGoods);

// Completar transito
router.post('/:id/complete', puedeEscribir, transitController.complete);

// === PROCEDIMIENTOS ESPECIALES ===

// Iniciar procedimiento de busqueda (IE118)
router.post('/:id/enquiry', puedeEscribir, transitController.initiateEnquiry);

// ===========================================
// AI ENDPOINTS - LUCI Integration
// ===========================================

// Auto-completar datos de tránsito desde expediente
router.post('/ai/auto-complete', transitController.aiAutoComplete);

// Validar y optimizar ruta de tránsito
router.post('/:id/ai/validate-route', transitController.aiValidateRoute);

// Predecir incidencias potenciales
router.post('/:id/ai/predict-incidents', transitController.aiPredictIncidents);

// Sugerir garantía óptima para tránsito
router.post('/:id/ai/suggest-guarantee', transitController.aiSuggestGuarantee);

// Análisis completo de tránsito
router.post('/:id/ai/full-analysis', transitController.aiFullAnalysis);

// Aplicar sugerencia de auto-completado
router.post('/:id/ai/apply-suggestion', puedeEscribir, transitController.aiApplySuggestion);

// === PDF ===
const { isValidObjectId } = require('mongoose');
const pdfGenerator = require('../services/pdfGenerator');
const { Transit } = require('../models');
const { ensureSameTenant } = require('../utils/tenantGuard');

router.get('/:id/pdf', async (req, res) => {
  try {
    // Solo su propietario, como el resto de rutas de transito.
    const transit = isValidObjectId(req.params.id)
      ? await Transit.findOne({ _id: req.params.id, owner: req.user._id }).lean()
      : null;
    if (!ensureSameTenant(transit, req, res, { resource: 'Tránsito' })) return;
    const isDraft = req.query.preview === 'true';
    const pdfBuffer = await pdfGenerator.generateNCTSPDF(transit, { draft: isDraft });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="NCTS_${transit.reference || transit._id}.pdf"`);
    res.send(pdfBuffer);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// === NCTS LIFECYCLE ===

// Observaciones de descarga (CC044)
router.post('/:id/unloading', puedeEscribir, transitController.notifyUnloading);

module.exports = router;
