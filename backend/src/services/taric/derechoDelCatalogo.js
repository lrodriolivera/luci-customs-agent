/**
 * Derecho de terceros paises de una mercancia segun los `duties` del catalogo
 * TARIC: porcentaje, importe por unidad, suma con minimo y maximo... Si no se
 * puede calcular con los datos que hay, lo dice; nunca devuelve un 0 en su lugar.
 */
const { importeDeDerecho, liquidarFormula, legibleTermino } = require('./liquidacionDerecho');

const conImporte = (x) => (x?.amount ? x : null);
const legible = (x) => legibleTermino({ amount: x.amount, unit: x.unit });

/** El derecho oficial no es un porcentaje unico (por peso, compuesto, con variantes...). */
function noEsPorcentajeSimple(duties) {
  return Boolean(duties && (duties.origen?.fuente === 'no_calculable' || duties.variantes?.length || duties.formula?.sumandos?.length
    || conImporte(duties.specific) || conImporte(duties.minimo) || conImporte(duties.maximo)));
}

/**
 * Porcentajes posibles de un derecho que depende del codigo adicional, si todas
 * las variantes son porcentajes simples; null si alguna es por peso o compuesta.
 */
function porcentajesDeLasVariantes(duties) {
  const variantes = duties?.variantes || [];
  const simple = (v) => typeof v.thirdCountry === 'number' && !conImporte(v.specific) && !conImporte(v.minimo) && !conImporte(v.maximo);
  return variantes.length > 0 && variantes.every(simple) ? [...new Set(variantes.map((v) => v.thirdCountry))] : null;
}

/** Texto del derecho para enseñarlo: el oficial si se guardo, o compuesto con sus partes. */
function textoDelDerecho(duties) {
  const guardado = duties.formula?.texto || duties.origen?.textoOficial;
  if (guardado) return guardado;
  if (duties.variantes?.length) return 'según el código adicional';
  const partes = [
    duties.thirdCountry ? `${String(duties.thirdCountry).replace('.', ',')} %` : null,
    conImporte(duties.specific) ? legible(duties.specific) : null
  ].filter(Boolean).join(duties.combinacion === 'suma' ? ' + ' : ' o ');
  return [partes, conImporte(duties.minimo) && `mín. ${legible(duties.minimo)}`, conImporte(duties.maximo) && `máx. ${legible(duties.maximo)}`]
    .filter(Boolean).join(', ') || 'no es un tipo único';
}

/**
 * @param {{ taricCode?: string, customsValue?: number, netWeight?: number, grossWeight?: number, quantity?: number }} good
 * @param {object|null|undefined} duties
 * @returns {{ importe: number|null, tipo: number|null, nota?: string }} importe null si no se puede calcular;
 *   `tipo` solo si el derecho es un porcentaje simple
 */
function derechoDelCatalogo(good, duties) {
  const codigo = good.taricCode || 'sin código';
  if (!duties) return { importe: null, tipo: null, nota: `El código ${codigo} no está en el catálogo TARIC: corrígelo para calcular el arancel.` };
  if (duties.origen?.fuente === 'no_calculable' || duties.variantes?.length) {
    return { importe: null, tipo: null, nota: `El derecho del código ${codigo} no es un tipo único: consúltalo en el TARIC.` };
  }
  const { customsValue, netWeight, grossWeight, quantity } = good;
  const mercancia = { customsValue, netWeight, grossWeight, quantity };
  const especifico = conImporte(duties.specific);
  if (!duties.formula?.sumandos?.length && typeof duties.thirdCountry !== 'number' && !especifico) {
    return { importe: null, tipo: null, nota: `El catálogo no tiene el arancel del código ${codigo}: consúltalo en el TARIC.` };
  }
  const combinado = duties.combinacion === 'suma' ? 'compound' : (duties.thirdCountry ? 'mixed' : 'specific');
  const liquidacion = duties.formula?.sumandos?.length
    ? liquidarFormula(duties.formula, mercancia)
    : importeDeDerecho({
      dutyRate: duties.thirdCountry || 0,
      dutyType: especifico ? combinado : 'ad_valorem',
      specificDuty: especifico,
      minimumDuty: conImporte(duties.minimo),
      maximumDuty: conImporte(duties.maximo)
    }, mercancia);
  if (liquidacion.avisos.length > 0) {
    return { importe: null, tipo: null, nota: `Falta el peso neto o la cantidad para calcular el arancel del código ${codigo}.` };
  }
  return { importe: liquidacion.totalDuty, tipo: noEsPorcentajeSimple(duties) ? null : duties.thirdCountry };
}

module.exports = { derechoDelCatalogo, noEsPorcentajeSimple, porcentajesDeLasVariantes, textoDelDerecho };
