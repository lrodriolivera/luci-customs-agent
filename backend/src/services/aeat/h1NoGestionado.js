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
const { regimenDelExpediente } = require('../../config/regimenesH1');

const VENTA_A_DISTANCIA = ['F48', 'F49', 'F53'];
const ENTREGA_EXENTA_DE_IVA = ['42', '63'];
const REGIMENES_ESPECIALES = { 51: 'perfeccionamiento activo', 53: 'importación temporal', 71: 'depósito aduanero' };
const FUERA_DE_LUCI = 'presenta este H1 fuera de LUCI';

/** Importacion temporal: el adicional que dice en que supuesto se ampara (D01-D29 o D51). */
const ampliaImportacionTemporal = (adicional) => /^D(0[1-9]|1\d|2\d|51)$/.test(adicional);

function comprobarLoQueLuciNoDeclara(expedition, faltan) {
  const declaracion = expedition.declaration || {};
  const solicitado = regimenDelExpediente(declaracion).slice(0, 2);
  const adicional = String(declaracion.additionalProcedure || '').trim().toUpperCase();

  if (VENTA_A_DISTANCIA.includes(adicional)) {
    faltan.push(`datos de la venta a distancia (${adicional}): LUCI todavía no puede presentarla en un H1, porque faltan la preferencia 500, la referencia Y126 y la tasa de la Unión (F00); si el envío no supera 150 EUR, usa el H7`);
  }
  if (ENTREGA_EXENTA_DE_IVA.includes(solicitado)) {
    faltan.push(`números de IVA del régimen ${solicitado} (FR1 o FR3 del importador o su representante fiscal y FR2 del cliente en el otro Estado miembro): LUCI aún no los declara; ${FUERA_DE_LUCI}`);
  }
  if (REGIMENES_ESPECIALES[solicitado]) {
    const sinSupuesto = solicitado === '53' && !ampliaImportacionTemporal(adicional)
      ? ', y el régimen adicional que dice el supuesto (D01 a D29, o D51)' : '';
    faltan.push(`autorización y garantía del régimen ${solicitado} (${REGIMENES_ESPECIALES[solicitado]})${sinSupuesto}: LUCI aún no las declara; ${FUERA_DE_LUCI}`);
  }
  if (/^5G[ISPTAD]$/.test(adicional)) {
    faltan.push(`datos del tráfico con Gibraltar (adicional ${adicional}): LUCI aún no los declara; ${FUERA_DE_LUCI}`);
  }
}

module.exports = { comprobarLoQueLuciNoDeclara };
