/**
 * Regulations Routes - BOE and EUR-Lex Search
 * Handles regulation search and LUCI analysis endpoints
 *
 * STRIX AI - LUCI Customs Agent
 */

const express = require('express');
const router = express.Router();
const regulationController = require('../controllers/regulationController');
const { auth } = require('../middleware/auth');
const { limitadorPorUsuario } = require('../utils/limitadorPorUsuario');

// Sin sesión, cualquiera podía gastar la IA de LUCI y usarla de proxy del BOE.
router.use(auth);

// Las tres rutas que llaman a la IA comparten el cupo de cada usuario.
const limiteIA = limitadorPorUsuario({
  prefijo: 'rl:regulations-ia:',
  max: 40,
  mensaje: 'Has hecho muchas consultas de normativa seguidas. Espera unos minutos y vuelve a intentarlo.'
});

// ============================================
// Search Endpoints
// ============================================

// GET /api/regulations/search - Combined search (BOE + EUR-Lex)
router.get('/search', regulationController.searchAll);

// GET /api/regulations/boe/search - Search BOE only
router.get('/boe/search', regulationController.searchBOE);

// GET /api/regulations/eurlex/search - Search EUR-Lex only
router.get('/eurlex/search', regulationController.searchEURLex);

// ============================================
// Catalog & Reference
// ============================================

// GET /api/regulations/cau/catalog - Get CAU regulations catalog
router.get('/cau/catalog', regulationController.getCAUCatalog);

// GET /api/regulations/boe/catalog - Get BOE regulations catalog
router.get('/boe/catalog', regulationController.getBOECatalog);

// ============================================
// Document Access
// ============================================

// GET /api/regulations/document - Get full document content
router.get('/document', regulationController.getDocument);

// GET /api/regulations/article - Search specific article
router.get('/article', regulationController.searchArticle);

// ============================================
// LUCI Analysis
// ============================================

// POST /api/regulations/analyze - Analyze regulation with LUCI
router.post('/analyze', limiteIA, regulationController.analyzeRegulation);

// POST /api/regulations/analyze-classification - Analyze TARIC classification
router.post('/analyze-classification', limiteIA, regulationController.analyzeClassification);

// POST /api/regulations/query - Quick query about regulations
router.post('/query', limiteIA, regulationController.queryRegulations);

module.exports = router;
