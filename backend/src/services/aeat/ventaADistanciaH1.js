/**
 * Ventas a distancia de bienes importados de hasta 150 EUR en el H1: adicional
 * F48 (IVA pagado por el regimen IOSS) o F53 (IVA en la importacion).
 *
 * Fuente: AEAT, «Informacion complementaria H1» v3.26, separata 38. Derecho fijo
 * de 3 EUR por linea (preferencia 500), tasa de la Union de 2 EUR por linea
 * (F00), que entra en la base del IVA, referencia Y126 en cabecera e
 * identificadores del producto (C127, C128 y C129 o Y081).
 *
 * Comprobado en la AEAT de pruebas el 28/12/2026: F53, 26ES002801I01D2PR3
 * (3 + 2 + 30,45 de IVA sobre 145); F48, 26ES002801I01D2RR1 (3 + 2, sin IVA).
 */
const { Y081_REF_NUM, normalizarGtin } = require('./h7Identificadores');

const CODIGOS = Object.freeze(['F48', 'F53']);
const LIMITE_EUR = 150;
const DERECHO_FIJO_EUR = 3;
const TASA_UNION_EUR = 2;
const PREFERENCIA_FIJA = '500';
const IOSS = /^IM\d{10}$/;
const redondear = (n) => Math.round(n * 100) / 100;
const texto = (v) => String(v || '').trim();

const esVentaADistanciaH1 = (declaration) => CODIGOS.includes(texto(declaration?.additionalProcedure).toUpperCase());

/** Tributo por linea: la base es la unidad (NAR) y el tipo, los euros. */
const porLinea = (euros) => ({ tipoImpositivo: euros, unidad: 'NAR', cantidad: 1, cuota: euros });

/** Valor intrinseco de una partida en euros: el que indique la agente (sin transporte) o el de la factura. */
const valorIntrinseco = (good, valorEuros) => (Number(good.regimen?.valorIntrinseco) > 0 ? Number(good.regimen.valorIntrinseco) : redondear(valorEuros));

/**
 * Lo que aporta a la cabecera, o null si no es una venta a distancia.
 *
 * @param {number[]} valores valor de factura de cada partida, en euros
 */
function ventaADistanciaDe(expedition, valores, faltan) {
  const declaration = expedition.declaration || {};
  if (!esVentaADistanciaH1(declaration)) return null;
  const adicional = texto(declaration.additionalProcedure).toUpperCase();
  if (!expedition.client?.esParticular) faltan.push(`importador particular: las ventas a distancia (${adicional}) son para particulares; márcalo en los datos del cliente`);
  const total = redondear((expedition.goods || []).reduce((s, g, i) => s + valorIntrinseco(g, valores[i]), 0));
  if (total > LIMITE_EUR) faltan.push(`valor intrínseco de hasta ${LIMITE_EUR} EUR: el envío suma ${total} EUR y con ${adicional} no se admite más`);
  const ioss = texto(declaration.datosRegimen?.ioss).toUpperCase();
  if (adicional === 'F48' && !IOSS.test(ioss)) faltan.push('número IOSS del vendedor (IM y 10 cifras): lo exige el régimen adicional F48');
  // Sin beneficio por origen, la preferencia es la 500; con F48, siempre.
  const conOrigen = adicional === 'F53' && /^[234]/.test(texto(declaration.preference));
  return {
    adicional, fijo: !conOrigen,
    referenciasFiscales: adicional === 'F48' ? [{ rol: 'FR5', iva: ioss }] : [],
    referenciasAdicionales: [{ tipo: 'Y126', referencia: 'VENTA A DISTANCIA' }]
  };
}

/** Documentos y referencias del producto de una partida. */
function identificadoresDe(good, n, faltan) {
  const { idComercial, refFabricante, gtin } = good.regimen || {};
  if (!texto(idComercial)) faltan.push(`identificador comercial del producto de la partida ${n} (C127: la referencia o SKU del vendedor)`);
  if (!texto(refFabricante)) faltan.push(`referencia del fabricante de la partida ${n} (C128)`);
  const normalizado = normalizarGtin(gtin);
  return {
    documentos: [
      { tipo: 'C127', referencia: texto(idComercial) }, { tipo: 'C128', referencia: texto(refFabricante) },
      ...(normalizado ? [{ tipo: 'C129', referencia: normalizado }] : [])
    ],
    referencias: normalizado ? [] : [{ tipo: 'Y081', referencia: Y081_REF_NUM }]
  };
}

/** Lo que aporta a una partida: vacio si no es una venta a distancia. */
function partidaDeVentaADistancia(venta, good, { n, valorEuros, medioDePago }, faltan) {
  if (!venta) return { documentos: [], referencias: [], tributos: [], tasa: 0 };
  const { documentos, referencias } = identificadoresDe(good, n, faltan);
  return {
    documentos: [...documentos, { tipo: '7007', referencia: 'VALOR INTRINSECO', divisa: 'EUR', importe: valorIntrinseco(good, valorEuros) }],
    referencias,
    tributos: [{ tipo: 'F00', medioDePago, bases: [porLinea(TASA_UNION_EUR)] }],
    tasa: TASA_UNION_EUR,
    ...(venta.fijo ? { preferencia: PREFERENCIA_FIJA, arancel: porLinea(DERECHO_FIJO_EUR) } : {})
  };
}

module.exports = { ventaADistanciaDe, partidaDeVentaADistancia, esVentaADistanciaH1, IOSS };
