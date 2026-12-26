/**
 * Medidas de control del TARIC (Comision) para una partida, para decidir los
 * controles paraduaneros con el dato oficial y no solo con el capitulo.
 */
const mongoose = require('mongoose');
const logger = require('../../config/logger');
const { controlesPara } = require('../taric/controles/controlesOficiales');

/**
 * @returns {Promise<object|null>} consulta de controlesPara; null si no se puede
 *   saber (sin origen, sin base de datos o TARIC sin sincronizar). null no es
 *   «no hay medidas».
 */
async function medidasUeDe(good) {
  // Sin conexion a Mongo la consulta se quedaria esperando: se omite.
  if (!good?.taricCode || !good.originCountry || mongoose.connection.readyState !== 1) return null;
  try {
    const consulta = await controlesPara(good.taricCode, good.originCountry);
    return consulta?.fuente ? consulta : null;
  } catch (error) {
    logger.warn(`[TARIC] Sin medidas de control para ${good.taricCode}: ${error.message}`);
    return null;
  }
}

/** Codigos de certificado que cita una medida de ese tipo; null si no la hay. */
function certificadosDe(consulta, tipo) {
  const medidas = (consulta?.medidas || []).filter((m) => m.tipo === tipo);
  if (medidas.length === 0) return null;
  return [...new Set(medidas.flatMap((m) => m.condiciones.flatMap((c) => c.certificados.map((x) => x.codigo))))];
}

module.exports = { medidasUeDe, certificadosDe };
