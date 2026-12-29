/**
 * Estado de las conexiones de LUCI con los sistemas oficiales.
 */
const { SISTEMAS, CATALOGO } = require('./catalogo');

const ESTADO_AEAT = { connected: 'active', disconnected: 'error', unchecked: 'unchecked' };

/** La carga de la pantalla enseña la ultima prueba real de la AEAT, sin lanzar otra. */
function estadoAeat() {
  const { estado, lastCheck, environment } = require('../aeat/estadoConexion').estadoConexionAeat();
  return {
    status: ESTADO_AEAT[estado],
    environment,
    message: lastCheck ? `Última prueba: ${lastCheck}` : 'Conexión sin comprobar: pulse «Probar»',
    timestamp: lastCheck
  };
}

const estadoDe = (sistema) => (sistema.conectado
  ? estadoAeat()
  : { status: 'inactive', message: sistema.aviso });

function resumen(sistemas) {
  const contar = (estado) => sistemas.filter(s => s.status === estado).length;
  return {
    total: sistemas.length,
    active: contar('active'),
    error: contar('error'),
    unchecked: contar('unchecked'),
    inactive: contar('inactive')
  };
}

/** @returns {{ sistemas: Array, resumen: object, catalogo: object }} */
function listar() {
  const sistemas = SISTEMAS.map((sistema) => {
    const { code, name, description, category, country, conectado } = sistema;
    return { code, name, description, category, country, conectado, ...estadoDe(sistema) };
  });
  return { sistemas, resumen: resumen(sistemas), catalogo: CATALOGO };
}

/**
 * Prueba de verdad la conexion. Solo la AEAT la tiene.
 * @returns {Promise<object|null>} null si el sistema no existe
 */
async function probar(code) {
  const sistema = SISTEMAS.find(s => s.code === code);
  if (!sistema) return null;
  if (!sistema.conectado) return { code, success: false, ...estadoDe(sistema) };

  const r = await require('../aeat/aeatRealService').testConnectivity();
  return {
    code,
    success: r.success,
    status: r.success ? 'active' : 'error',
    environment: r.connectivity?.environment,
    message: r.luciAnalysis?.message || r.error,
    timestamp: r.connectivity?.lastCheck
  };
}

module.exports = { listar, probar };
