/**
 * Lo que la AEAT exige con algunos regimenes y LUCI todavia no declara en el H1:
 * se dice antes de enviar, con la salida que tiene la agente, en vez de esperar
 * el rechazo o presentar una declaracion incompleta.
 *
 * Fuentes (consultadas el 28/12/2026):
 * - AEAT, «Informacion complementaria H1» v3.26, separata 22 (Y040-Y042 ya no se
 *   admiten; FR1, FR2 y FR3 en additionalFiscalReference), y «RR.EE.» v1.4.
 *   https://sede.agenciatributaria.gob.es/static_files/Sede/Tema/Aduanas/adu_electronica/info/guias_tecnicas/InfCAUGENERAL.pdf
 * - Reglamento Delegado (UE) 2026/2152: tasa de gestion de la Union (F00).
 *   http://data.europa.eu/eli/reg_del/2026/2152/oj
 */
const { vaHaciaGibraltar } = require('./gibraltarH1');
const { regimenDelExpediente } = require('../../config/regimenesH1');

const FUERA_DE_LUCI = 'presenta este H1 fuera de LUCI';

/** Importacion temporal: el adicional que dice en que supuesto se ampara (D01-D29 o D51). */
const diceElSupuesto = (adicional) => /^D(0[1-9]|1\d|2\d|51)$/.test(adicional);

function comprobarLoQueLuciNoDeclara(expedition, faltan) {
  const declaracion = expedition.declaration || {};
  const solicitado = regimenDelExpediente(declaracion).slice(0, 2);
  const adicional = String(declaracion.additionalProcedure || '').trim().toUpperCase();

  if (solicitado === '53' && adicional !== '5GT' && !diceElSupuesto(adicional)) {
    faltan.push('régimen adicional que dice el supuesto de la importación temporal (D01 a D29, o D51)');
  }
  if (solicitado === '71' && !vaHaciaGibraltar(declaracion)) faltan.push(`depósito aduanero (71): en el H1 la AEAT solo lo admite con destino Gibraltar (adicionales 5GA y 5GD); en España se declara en el H2, y LUCI todavía no lo presenta: ${FUERA_DE_LUCI}`);
}

module.exports = { comprobarLoQueLuciNoDeclara };
