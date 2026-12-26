/**
 * Special Regimes Routes
 * Rutas para gestion de regimenes aduaneros especiales
 */

const express = require('express');
const router = express.Router();
const specialRegimeController = require('../controllers/specialRegimeController');
const { requireAuth, requireRole } = require('../middleware/auth');
const { limitadorPorUsuario } = require('../utils/limitadorPorUsuario');

// Un `viewer` consulta y calcula, pero no cambia regimenes.
const puedeEscribir = requireRole('admin', 'supervisor', 'agent');

// Las dos rutas del asistente comparten el cupo de cada usuario.
const limiteIA = limitadorPorUsuario({
  prefijo: 'rl:regimes-ia:',
  max: 40,
  mensaje: 'Has hecho muchas consultas al asistente seguidas. Espera unos minutos y vuelve a intentarlo.'
});

// Todas las rutas requieren autenticacion
router.use(requireAuth);

// === RUTAS PRINCIPALES ===

// Listar regimenes
router.get('/', specialRegimeController.list);

// Estadisticas
router.get('/stats', specialRegimeController.getStats);

// Regimenes por expirar
router.get('/expiring', specialRegimeController.getExpiring);

// Calcular derechos (simulacion)
router.post('/calculate-duties', specialRegimeController.calculateDuties);

// Asistente IA (van antes de las rutas con :id)
router.post('/ai/advise', limiteIA, specialRegimeController.aiAdvise);
router.post('/ai/validate-yield', limiteIA, specialRegimeController.aiValidateYield);

// Crear nuevo regimen
router.post('/', puedeEscribir, specialRegimeController.create);

// Obtener detalle
router.get('/:id', specialRegimeController.getById);

// Actualizar regimen
router.put('/:id', puedeEscribir, specialRegimeController.update);

// Eliminar regimen
router.delete('/:id', puedeEscribir, specialRegimeController.delete);

// === ACCIONES DE ESTADO ===

// Autorizar regimen
router.post('/:id/authorize', puedeEscribir, specialRegimeController.authorize);

// Activar regimen
router.post('/:id/activate', puedeEscribir, specialRegimeController.activate);

// Vincular garantia
router.post('/:id/link-guarantee', puedeEscribir, specialRegimeController.linkGuarantee);

// Solicitar prorroga
router.post('/:id/extension', puedeEscribir, specialRegimeController.requestExtension);

// Ultimar regimen
router.post('/:id/discharge', puedeEscribir, specialRegimeController.discharge);

// === OPERACIONES CON MERCANCIAS ===

// Anadir mercancia
router.post('/:id/goods', puedeEscribir, specialRegimeController.addGoods);

// Salida parcial (deposito)
router.post('/:id/partial-exit', puedeEscribir, specialRegimeController.partialExit);

// === TRANSITO ===

// Actualizar estado de transito
router.put('/:id/transit-status', puedeEscribir, specialRegimeController.updateTransitStatus);

module.exports = router;
