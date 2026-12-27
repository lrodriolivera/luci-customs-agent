/**
 * Lugar convenido del incoterm y su pais (H1 CAU, grupo DeliveryTerms: guia
 * tecnica de importacion CAU v3.20, pag. 52; regla C0596: sin UNLOCODE van
 * `location` y `country`, el pais del lugar de entrega).
 *
 * Con E y F el lugar esta en el pais de expedicion (FOB Shanghai -> CN); con C
 * y D, en el de destino (CIF Valencia, DAP Madrid -> ES). Fuente unica para el
 * mensaje CC415A y para la vista previa. Funcion pura.
 */
const INCOTERMS_EN_DESTINO = new Set(['CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP']);
const PAIS_DE_DESTINO = 'ES';

const sinAcentos = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const mismoLugar = (a, b) => Boolean(sinAcentos(a)) && sinAcentos(a) === sinAcentos(b);

const texto = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** El lugar escrito es el puerto de salida o la ciudad del exportador: esta en el pais de expedicion. */
const esLugarDeSalida = (expedition, lugar) => mismoLugar(lugar, expedition?.transport?.departurePort) ||
  // Hay ciudades con el mismo nombre (Cartagena): si es el puerto de llegada, es el destino.
  (mismoLugar(lugar, expedition?.exporter?.city) && !mismoLugar(lugar, expedition?.transport?.arrivalPort));

/**
 * Aviso (no impide presentar): con C y D el lugar que se declara es el puerto o
 * lugar de destino (Reglamento de Ejecucion (UE) 2015/2447, anexo B, titulo II,
 * E.D. 4/1, DO L 343 de 29.12.2015, pag. 787-788) y el escrito es el de salida.
 */
function avisoLugarDeEntrega(expedition) {
  const incoterm = expedition?.incoterm;
  const codigo = String(incoterm?.code || '').trim().toUpperCase();
  const lugar = texto(incoterm?.place);
  const deExpedicion = sinAcentos(expedition?.exporter?.country);
  if (!INCOTERMS_EN_DESTINO.has(codigo) || !esLugarDeSalida(expedition, lugar) || deExpedicion === PAIS_DE_DESTINO) return null;
  return {
    codigo: 'LUGAR_DEL_INCOTERM_EN_ORIGEN',
    texto: `Con ${codigo} el lugar que se declara es el de destino y el expediente lleva ${lugar}, que es el de salida: comprueba en la factura el lugar del incoterm antes de presentar.`
  };
}

/**
 * @param {object} expedition
 * @param {string|null} paisExpedicion  pais de expedicion ya resuelto (dos letras)
 * @returns {{ incoterm: string, lugar: string|null, pais: string|null }|null}  null sin incoterm
 */
function lugarDeEntrega(expedition, paisExpedicion) {
  const incoterm = typeof expedition?.incoterm === 'object' ? expedition.incoterm : { code: expedition?.incoterm };
  const codigo = texto(incoterm?.code);
  if (!codigo) return null;
  const enDestino = INCOTERMS_EN_DESTINO.has(codigo.toUpperCase());
  const lugar = texto(incoterm.place) || texto(enDestino ? expedition.transport?.arrivalPort : expedition.transport?.departurePort);
  const pais = texto(incoterm.country) || (enDestino && !esLugarDeSalida(expedition, texto(incoterm.place)) ? PAIS_DE_DESTINO : texto(paisExpedicion));
  return { incoterm: codigo.toUpperCase(), lugar: lugar ? lugar.slice(0, 35) : null, pais: pais ? pais.toUpperCase() : null };
}

module.exports = { lugarDeEntrega, avisoLugarDeEntrega, INCOTERMS_EN_DESTINO };
