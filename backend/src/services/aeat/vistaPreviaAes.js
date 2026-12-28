/**
 * Vista previa del AES: el mismo CC515C que se enviaria a la AEAT.
 *
 * Antes se enseñaba otro XML (formato WCO de `aesGenerator`), con euros fijos,
 * el valor sin convertir, un codigo de estado inventado y nombre y direccion
 * junto al EORI: la agente revisaba algo distinto de lo que se presentaba.
 * Si faltan datos no hay XML que enseñar: se dice cuales faltan.
 */
const { expeditionToAesData } = require('./aesData');
const { exigenciasDeUnidadesAes } = require('./unidadesSuplementariasH1');
const { exigenciasDeforestacion } = require('../taric/deforestacion/exigencia');
const { buildAESExportXML } = require('./aesXmlBuilder');
const { escapeXML } = require('./xmlTemplate');
const { cambioDelExpediente } = require('../divisas/cambioDelExpediente');
const { ErrorValidacion } = require('../forms/identificadorAduanero');
const logger = require('../../config/logger');

/**
 * Cambio oficial de la divisa de la factura, o null si no hay: entonces
 * `aesData` pide el valor estadistico en euros.
 */
async function cambioParaAes(expedition) {
  try {
    return await cambioDelExpediente(expedition);
  } catch (error) {
    logger.warn(`AES sin tipo de cambio oficial: ${error.message}`);
    return null;
  }
}

function borradorIncompleto(lrn, faltan) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<BorradorAES LRN="${escapeXML(lrn || '')}">
  <Aviso>Faltan datos: todavía no hay declaración que presentar. Complétalos y guarda los datos del AES.</Aviso>${faltan.map((f) => `
  <Falta>${escapeXML(f)}</Falta>`).join('')}
</BorradorAES>`;
}

/**
 * @param {object} expedition expediente con su `declaration` ya actualizada
 * @param {{ tenant?: object }} ctx
 * @returns {Promise<{ xml: string, faltan: string[] }>}
 */
async function vistaPreviaAes(expedition, { tenant } = {}) {
  const exp = typeof expedition.toObject === 'function' ? expedition.toObject() : expedition;
  const isPRE = process.env.AEAT_ENVIRONMENT !== 'production';
  try {
    const datos = expeditionToAesData(exp, {
      tenant, isPRE,
      cambio: await cambioParaAes(exp),
      unidadesExigidas: await exigenciasDeUnidadesAes(exp),
      deforestacion: await exigenciasDeforestacion(exp)
    });
    return { xml: buildAESExportXML(datos), faltan: [] };
  } catch (error) {
    if (!(error instanceof ErrorValidacion)) throw error;
    const faltan = Array.isArray(error.faltan) ? error.faltan : [error.message];
    return { xml: borradorIncompleto(exp.declaration?.lrn, faltan), faltan };
  }
}

module.exports = { vistaPreviaAes, cambioParaAes };
