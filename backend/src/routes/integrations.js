/**
 * Integraciones con sistemas oficiales. Las operaciones simuladas de VUA, TRACES y NCTS
 * se retiraron: declaraciones y transitos van por los modulos conectados a la AEAT.
 */
const express = require('express');
const router = express.Router();
const integrationController = require('../controllers/integrationController');
const { auth } = require('../middleware/auth');

router.use(auth);

router.get('/', integrationController.listar);
router.get('/:code/test', integrationController.probar);

module.exports = router;
