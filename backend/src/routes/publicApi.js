/**
 * Public API Routes
 * Phase 6.7: Portal Cliente Avanzado
 * REST API v1 for client ERP integrations
 */

const express = require('express');
const router = express.Router();
const publicApiController = require('../controllers/publicApiController');
const { authenticateApiKey, requirePermission } = require('../middleware/apiKeyAuth');
const { auth: jwtAuth, requireRole } = require('../middleware/auth');
const { ClientApiKey } = require('../models');
const logger = require('../config/logger');

// ==================== API Key Management (JWT Auth) ====================

/**
 * @route POST /api/v1/keys
 * @desc Generate a new API key (requires JWT login, not API key)
 * @access JWT Authenticated (admin)
 */
// El (admin) de la cabecera estaba documentado pero no implementado: solo se
// aplicaba jwtAuth. Una API key no caduca con la sesion -- sobrevive al cambio
// de contrasena y a la baja del empleado -- y por defecto lleva permisos de
// escritura, asi que emitirla es un acto administrativo. Mismo rol que
// POST /api/portal/api-keys, que emite el mismo recurso.
router.post('/keys', jwtAuth, requireRole('admin'), async (req, res) => {
  try {
    const { name, permissions, ipWhitelist, expiresInDays } = req.body;

    const { key, prefix, hash } = ClientApiKey.generateKey();

    const apiKeyDoc = new ClientApiKey({
      name: name || 'API Key',
      keyPrefix: prefix,
      keyHash: hash,
      organizationId: req.user.tenantId || req.user._id,
      createdBy: req.user._id,
      permissions: permissions || [
        'classification:read', 'classification:write',
        'calculation:read',
        'expeditions:read',
        'stats:read'
      ],
      ipWhitelist: ipWhitelist || [],
      expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000) : null,
      rateLimit: { requestsPerMinute: 60, requestsPerDay: 5000 }
    });

    await apiKeyDoc.save();

    logger.info(`API key created: ${prefix} by user ${req.user.email}`);

    res.status(201).json({
      success: true,
      data: {
        apiKey: key,
        prefix,
        name: apiKeyDoc.name,
        permissions: apiKeyDoc.permissions,
        expiresAt: apiKeyDoc.expiresAt,
        rateLimit: apiKeyDoc.rateLimit,
        warning: 'Guarda esta API key de forma segura. No se puede recuperar.'
      }
    });
  } catch (error) {
    logger.error('Error creating API key:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * @route GET /api/v1/keys
 * @desc List API keys for current organization
 * @access JWT Authenticated
 */
router.get('/keys', jwtAuth, async (req, res) => {
  try {
    const keys = await ClientApiKey.find({
      organizationId: req.user.tenantId || req.user._id,
      status: 'active'
    }).select('-keyHash').sort({ createdAt: -1 });

    res.json({ success: true, data: keys });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * @route DELETE /api/v1/keys/:keyId
 * @desc Revoke an API key
 * @access JWT Authenticated
 */
router.delete('/keys/:keyId', jwtAuth, async (req, res) => {
  try {
    const key = await ClientApiKey.findOneAndUpdate(
      { _id: req.params.keyId, organizationId: req.user.tenantId || req.user._id },
      { status: 'revoked' },
      { new: true }
    );
    if (!key) return res.status(404).json({ success: false, error: 'API key not found' });
    res.json({ success: true, data: { message: 'API key revoked' } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================== Public API (API Key Auth) ====================

// All routes below require API key authentication
router.use(authenticateApiKey);

// ==================== Expeditions ====================

/**
 * @route GET /api/v1/expeditions
 * @desc List expeditions
 * @access API Key (expeditions:read)
 */
router.get(
  '/expeditions',
  requirePermission('expeditions:read'),
  publicApiController.listExpeditions
);

/**
 * @route GET /api/v1/expeditions/:expeditionId
 * @desc Get expedition details
 * @access API Key (expeditions:read)
 */
router.get(
  '/expeditions/:expeditionId',
  requirePermission('expeditions:read'),
  publicApiController.getExpedition
);

/**
 * @route POST /api/v1/expeditions
 * @desc Create new expedition
 * @access API Key (expeditions:create)
 */
router.post(
  '/expeditions',
  requirePermission('expeditions:create'),
  publicApiController.createExpedition
);

/**
 * @route PUT /api/v1/expeditions/:expeditionId
 * @desc Update expedition
 * @access API Key (expeditions:write)
 */
router.put(
  '/expeditions/:expeditionId',
  requirePermission('expeditions:write'),
  publicApiController.updateExpedition
);

/**
 * @route GET /api/v1/expeditions/:expeditionId/status
 * @desc Get expedition status
 * @access API Key (expeditions:read)
 */
router.get(
  '/expeditions/:expeditionId/status',
  requirePermission('expeditions:read'),
  publicApiController.getExpeditionStatus
);

// ==================== Documents ====================

/**
 * @route GET /api/v1/expeditions/:expeditionId/documents
 * @desc List documents for expedition
 * @access API Key (documents:read)
 */
router.get(
  '/expeditions/:expeditionId/documents',
  requirePermission('documents:read'),
  publicApiController.listDocuments
);

// ==================== Declarations ====================

/**
 * @route GET /api/v1/expeditions/:expeditionId/declaration
 * @desc Get declaration info
 * @access API Key (declarations:read)
 */
router.get(
  '/expeditions/:expeditionId/declaration',
  requirePermission('declarations:read'),
  publicApiController.getDeclaration
);

// ==================== Payments ====================

/**
 * @route GET /api/v1/payments
 * @desc List payments
 * @access API Key (payments:read)
 */
router.get(
  '/payments',
  requirePermission('payments:read'),
  publicApiController.listPayments
);

/**
 * @route GET /api/v1/payments/:paymentId
 * @desc Get payment details
 * @access API Key (payments:read)
 */
router.get(
  '/payments/:paymentId',
  requirePermission('payments:read'),
  publicApiController.getPayment
);

// ==================== Statistics ====================

/**
 * @route GET /api/v1/stats
 * @desc Get organization statistics
 * @access API Key (stats:read)
 */
router.get(
  '/stats',
  requirePermission('stats:read'),
  publicApiController.getStats
);

// ==================== TARIC Classification ====================

const classificationController = require('../controllers/classificationController');
const aiService = require('../services/aiService');
const { TaricCode } = require('../models');

/**
 * @route GET /api/v1/taric/:code
 * @desc Get TARIC code information
 * @access API Key (classification:read)
 */
router.get(
  '/taric/:code',
  requirePermission('classification:read'),
  async (req, res) => {
    try {
      const code = req.params.code.replace(/[\s.]/g, '').padEnd(10, '0').substring(0, 10);

      // Try DB first
      const taricCode = await TaricCode.findOne({ code, isActive: true }).lean();
      if (taricCode) {
        return res.json({
          success: true,
          data: {
            code: taricCode.code,
            description: taricCode.description?.es || '',
            chapter: taricCode.breakdown?.chapter,
            heading: taricCode.breakdown?.heading,
            duties: taricCode.duties,
            vat: taricCode.vat,
            measures: taricCode.measures || [],
            source: 'database'
          }
        });
      }

      // Fallback to AI
      const aiInfo = await aiService.getTaricCodeInfo(code);
      res.json({
        success: true,
        data: {
          code,
          description: aiInfo.description_es || aiInfo.description || '',
          chapter: aiInfo.chapter,
          heading: aiInfo.heading,
          dutyRate: aiInfo.dutyRate,
          notes: aiInfo.notes,
          hierarchy: aiInfo.hierarchy,
          source: 'ai'
        }
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  }
);

/**
 * @route GET /api/v1/taric/tree/:parent
 * @desc Get TARIC tree children for a parent code
 * @access API Key (classification:read)
 */
router.get(
  '/taric/tree/:parent',
  requirePermission('classification:read'),
  async (req, res) => {
    // Delegate to classification controller's getTreeData
    req.query.parent = req.params.parent;
    return classificationController.getTreeData(req, res);
  }
);

const { iniciarTrabajo, responderTrabajo, conPlazo } = require('../services/trabajosRespaldo');
const claveDe = (req) => `clave:${req.apiKey._id}`;
const datosPublicos = (result) => ({
  suggestions: result.suggestions || [],
  warnings: result.warnings || [],
  additionalInfoNeeded: result.additionalInfoNeeded || [],
  ...(result.respaldoLocal ? { respaldoLocal: true } : {})
});

/**
 * @route POST /api/v1/classify
 * @desc Classify a product description using AI. If the main AI is down and there
 *   is a fallback model, answers 202 with `trabajo`: poll GET /api/v1/classify/:trabajo
 *   every 10 s (it is dropped after 3 min without polling)
 * @access API Key (classification:write)
 */
router.post(
  '/classify',
  requirePermission('classification:write'),
  async (req, res) => {
    try {
      const { description, material, use, origin } = req.body;

      if (!description) {
        return res.status(400).json({ success: false, error: 'description is required' });
      }

      const peticion = { description, additionalInfo: { material, use, origin } };
      try {
        // Sin conAvisos classifyProduct devuelve solo la lista y la respuesta salia vacia.
        const principal = aiService.classifyProduct({ ...peticion, conAvisos: true });
        const result = await (aiService.modeloRespaldo ? conPlazo(principal) : principal);
        return res.json({ success: true, data: datosPublicos(result) });
      } catch (error) {
        if (!aiService.modeloRespaldo) throw error;
        logger.warn(`API publica: la IA principal fallo (${error.message}); se encola el modelo de respaldo`);
      }
      const trabajo = iniciarTrabajo(claveDe(req), async () => datosPublicos(await aiService.clasificarConRespaldo(peticion)));
      if (!trabajo) return res.status(503).json({ success: false, error: 'El modelo de respaldo está ocupado. Inténtalo dentro de unos minutos.' });
      return res.status(202).json({ success: true, data: { pendiente: true, trabajo } });
    } catch (error) {
      logger.error('API publica: error al clasificar:', error);
      return res.status(500).json({ success: false, error: 'No se pudo clasificar el producto' });
    }
  }
);

/**
 * @route GET /api/v1/classify/:trabajo
 * @desc Result of a fallback classification (202 while it works)
 * @access API Key (classification:write)
 */
router.get(
  '/classify/:trabajo',
  requirePermission('classification:write'),
  responderTrabajo('El modelo de respaldo no pudo clasificar el producto', claveDe)
);

// ==================== Duty Calculation ====================

const dutyCalculationService = require('../services/dutyCalculationService');

/**
 * @route POST /api/v1/calculate
 * @desc Calculate duties, VAT and total taxes for an import
 * @access API Key (calculation:read)
 */
router.post(
  '/calculate',
  requirePermission('calculation:read'),
  async (req, res) => {
    try {
      const { taricCode, countryOfOrigin, customsValue, currency, preference, date, netWeight } = req.body;

      if (!taricCode || !countryOfOrigin || !customsValue) {
        return res.status(400).json({
          success: false,
          error: 'Required fields: taricCode, countryOfOrigin, customsValue'
        });
      }

      if (date && Number.isNaN(Date.parse(date))) {
        return res.status(400).json({ success: false, error: 'Invalid date: use YYYY-MM-DD' });
      }

      const result = await dutyCalculationService.calculateDutiesWithAI({
        taricCode,
        origin: countryOfOrigin,
        customsValue: parseFloat(customsValue),
        currency: currency || 'EUR',
        preference: preference || '100',
        importDate: date || undefined,
        // El precio de entrada se compara en euros: sin convertir la divisa, mejor pendiente que mal.
        netWeight: netWeight && String(currency || 'EUR').toUpperCase() === 'EUR' ? parseFloat(netWeight) : undefined
      });

      res.json({ success: true, data: result });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  }
);

/**
 * @route GET /api/v1/countries
 * @desc List available countries with ISO codes
 * @access API Key (calculation:read)
 */
router.get(
  '/countries',
  requirePermission('calculation:read'),
  async (req, res) => {
    try {
      const countries = require('../data/countries') || [];
      res.json({ success: true, data: countries });
    } catch (error) {
      // Return basic list if catalog not available
      res.json({ success: true, data: [] });
    }
  }
);

module.exports = router;
