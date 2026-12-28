/**
 * Preferencias arancelarias de las partidas de una importacion segun la AEAT,
 * en texto para la IA.
 *
 * Sin este dato el modelo contestaba de memoria: en unas judias de Kenia (0 %
 * por acuerdo) dijo que no habia preferencia y que se podia descartar el EUR.1
 * (prueba H1-44, 28/12/2026).
 */
const { consultarTipos } = require('./preferenciaCalculadora');
const logger = require('../../config/logger');

const MAX_PARTIDAS = 5;
const ESPERA_MS = 20000;
const SIN_DATO = 'no se ha podido consultar la AEAT: no afirmes que hay o que no hay preferencia, di que se compruebe';

const pct = (n) => `${String(n).replace('.', ',')} %`;

function describir(tipos) {
  if (!tipos) return SIN_DATO;
  const general = tipos.general === null ? (tipos.derechoTexto || 'no es un porcentaje') : pct(tipos.general);
  const condicionada = tipos.sinPorcentaje
    ? `la AEAT recoge preferencia para este origen (medida ${tipos.sinPorcentaje.join(', ')}), con prueba de origen, pero sin porcentaje fijo: depende del precio de entrada, del peso o de un contingente, y hay que comprobarla en el TARIC`
    : '';
  if (tipos.preferencias.length === 0 && condicionada) return `derecho general ${general}; ${condicionada}`;
  if (tipos.preferencias.length === 0) return `derecho general ${general}; la AEAT no recoge preferencia directa para este origen`;
  const preferencias = tipos.preferencias
    .map((p) => `${pct(p.tipo)} (${p.spg ? 'SPG' : 'acuerdo'}, medida ${p.codigo})`)
    .join(' o ');
  return `derecho general ${general}; con prueba de origen, ${preferencias}${condicionada && `; además, ${condicionada}`}`;
}

async function consultarPartidas(partidas) {
  const lineas = [];
  let caida = false;
  for (const { taricCode, originCountry } of partidas) {
    let tipos = null;
    try {
      tipos = caida ? null : await consultarTipos(taricCode, originCountry);
    } catch (error) {
      caida = true;
      logger.warn(`[IA documentos] Arancel Integrado AEAT no disponible para ${taricCode}/${originCountry}: ${error.message}`);
    }
    lineas.push(`- ${taricCode}, origen ${originCountry}: ${describir(tipos)}`);
  }
  return lineas;
}

/** Bloque para la peticion a la IA; vacio en una exportacion o sin partidas clasificadas. */
async function preferenciasDelExpediente(expedition) {
  if (expedition?.operationType !== 'import') return '';
  const partidas = (expedition.goods || []).filter((g) => g.taricCode && g.originCountry).slice(0, MAX_PARTIDAS);
  if (partidas.length === 0) return '';

  let reloj;
  const limite = new Promise((resolve) => {
    reloj = setTimeout(() => resolve([`- ${SIN_DATO}`]), ESPERA_MS);
  });
  const lineas = await Promise.race([consultarPartidas(partidas), limite]);
  clearTimeout(reloj);
  return `\nPREFERENCIAS ARANCELARIAS SEGÚN LA AEAT (dato oficial de hoy: úsalo y no lo contradigas; el documento de origen que vale lo fija cada acuerdo):\n${lineas.join('\n')}\n`;
}

module.exports = { preferenciasDelExpediente };
