/**
 * Estado de la conexion con la AEAT segun la ultima prueba REAL. Lo usan el
 * panel de administracion y el de Integraciones: antes uno lo sacaba de un
 * ajuste («Conectado») y el otro de que faltara un servicio («inactive»).
 */
const aeatRealService = require('./aeatRealService');

function estadoConexionAeat() {
  const { lastCheck = null, isConnected = false, environment } = aeatRealService.connectionStatus || {};
  const estado = !lastCheck ? 'unchecked' : (isConnected ? 'connected' : 'disconnected');
  return { estado, lastCheck, environment };
}

module.exports = { estadoConexionAeat };
