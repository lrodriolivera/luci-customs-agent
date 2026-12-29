/**
 * Pantalla de Integraciones: que sistemas oficiales tiene LUCI conectados y cuales no.
 */
const integrationManager = require('../services/integrations/integrationManager');
const logger = require('../config/logger');

exports.listar = (req, res) => {
  try {
    res.json({ success: true, data: integrationManager.listar() });
  } catch (error) {
    logger.error(`Error obteniendo el estado de las integraciones: ${error.message}`);
    res.status(500).json({ success: false, error: 'No se pudo obtener el estado de las integraciones' });
  }
};

exports.probar = async (req, res) => {
  try {
    const data = await integrationManager.probar(req.params.code);
    if (!data) return res.status(404).json({ success: false, error: 'Integración no encontrada' });
    return res.json({ success: true, data });
  } catch (error) {
    logger.error(`Error probando la conexión con ${req.params.code}: ${error.message}`);
    return res.status(500).json({ success: false, error: 'No se pudo probar la conexión' });
  }
};
