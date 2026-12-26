/**
 * Derecho de terceros paises (medida 103, ERGA OMNES) de las frutas y hortalizas
 * con tipo o precio de entrada distinto segun la epoca del año.
 *
 * Fuente: Comision Europea, TARIC, «Duties Import 01-99.xlsx» (CIRCABC), ediciones de
 * febrero, mayo, julio, agosto, noviembre y diciembre de 2026, leidas el 26/12/2026.
 * Vigencia: los periodos de 2026 son iguales a los ya publicados para 2027.
 * La version anterior estaba escrita a mano y no coincidia: uvas de mesa al 8 % y al
 * 14,4 % en vez de 11,5 % y 14,1 %, sin precio de entrada; tomate de abril con un
 * precio de entrada de 72,60 en vez de 112,60; naranja con precio de entrada todo el año.
 *
 * Periodo: [desde, hasta, tipo %, precio de entrada EUR/100 kg | null, minimo EUR/100 kg]
 * El precio de entrada es el umbral mas alto: por debajo se suman derechos especificos.
 */
const UNIDAD_PRECIO_ENTRADA = 'EUR/100kg';

const TABLA_OFICIAL = {
  '0701905000': { description: 'Patatas tempranas', periods: [
    ['01-01', '05-15', 9.6],
    ['05-16', '06-30', 13.4]
  ] },
  '0702000000': { description: 'Tomates frescos o refrigerados', periods: [
    ['01-01', '03-31', 8.8, 84.6],
    ['04-01', '04-30', 8.8, 112.6],
    ['05-01', '05-14', 8.8, 72.6],
    ['05-15', '05-31', 14.4, 72.6],
    ['06-01', '09-30', 14.4, 52.6],
    ['10-01', '10-31', 14.4, 62.6],
    ['11-01', '12-20', 8.8, 62.6],
    ['12-21', '12-31', 8.8, 67.6]
  ] },
  '0706901000': { description: 'Apionabos frescos o refrigerados', periods: [
    ['01-01', '04-30', 13.6],
    ['05-01', '09-30', 10.4],
    ['10-01', '12-31', 13.6]
  ] },
  '0707000500': { description: 'Pepinos frescos o refrigerados', periods: [
    ['01-01', '02-28', 12.8, 67.5],
    ['03-01', '04-30', 12.8, 110.5],
    ['11-01', '11-10', 12.8, 68.3],
    ['11-11', '12-31', 12.8, 60.5]
  ] },
  '0707000590': { description: 'Pepinos frescos o refrigerados', periods: [
    ['05-01', '05-15', 12.8, 48.1],
    ['05-16', '09-30', 16, 48.1],
    ['10-01', '10-31', 16, 68.3]
  ] },
  '0707000599': { description: 'Pepinos frescos o refrigerados', periods: [
    ['05-01', '05-15', 12.8, 48.1],
    ['05-16', '09-30', 16, 48.1],
    ['10-01', '10-31', 16, 68.3]
  ] },
  '0708100000': { description: 'Guisantes frescos o refrigerados', periods: [
    ['01-01', '05-31', 8],
    ['06-01', '08-31', 13.6],
    ['09-01', '12-31', 8]
  ] },
  '0709910000': { description: 'Alcachofas frescas o refrigeradas', periods: [
    ['01-01', '05-31', 10.4, 82.6],
    ['06-01', '06-30', 10.4, 65.4],
    ['07-01', '10-31', 10.4],
    ['11-01', '12-31', 10.4, 94.3]
  ] },
  '0709931000': { description: 'Calabacines frescos o refrigerados', periods: [
    ['01-01', '01-31', 12.8, 48.8],
    ['02-01', '03-31', 12.8, 41.3],
    ['04-01', '05-31', 12.8, 69.2],
    ['06-01', '07-31', 12.8, 41.3],
    ['08-01', '12-31', 12.8, 48.8]
  ] },
  '0804400000': { description: 'Aguacates', periods: [
    ['01-01', '05-31', 4],
    ['06-01', '11-30', 5.1],
    ['12-01', '12-31', 4]
  ] },
  '0805102200': { description: 'Naranjas navel frescas', periods: [
    ['01-01', '03-31', 16, 35.4],
    ['04-01', '04-30', 10.4, 35.4],
    ['05-01', '05-15', 4.8, 35.4],
    ['05-16', '05-31', 3.2, 35.4],
    ['06-01', '10-15', 3.2],
    ['10-16', '11-30', 16],
    ['12-01', '12-31', 16, 35.4]
  ] },
  '0805102400': { description: 'Naranjas blancas frescas', periods: [
    ['01-01', '03-31', 16, 35.4],
    ['04-01', '04-30', 10.4, 35.4],
    ['05-01', '05-15', 4.8, 35.4],
    ['05-16', '05-31', 3.2, 35.4],
    ['06-01', '10-15', 3.2],
    ['10-16', '11-30', 16],
    ['12-01', '12-31', 16, 35.4]
  ] },
  '0805102800': { description: 'Naranjas dulces frescas, las demás', periods: [
    ['01-01', '03-31', 16, 35.4],
    ['04-01', '04-30', 10.4, 35.4],
    ['05-01', '05-15', 4.8, 35.4],
    ['05-16', '05-31', 3.2, 35.4],
    ['06-01', '10-15', 3.2],
    ['10-16', '11-30', 16],
    ['12-01', '12-31', 16, 35.4]
  ] },
  '0805108000': { description: 'Naranjas, las demás', periods: [
    ['01-01', '03-31', 16],
    ['04-01', '10-15', 12],
    ['10-16', '12-31', 16]
  ] },
  '0805211000': { description: 'Satsumas', periods: [
    ['01-01', '02-28', 16, 28.6],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, 28.6]
  ] },
  '0805219000': { description: 'Mandarinas y similares, las demás', periods: [
    ['01-01', '02-28', 16, 28.6],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, 28.6]
  ] },
  '0805220011': { description: 'Clementinas', periods: [
    ['01-01', '02-28', 16, 28.6],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, 28.6]
  ] },
  '0805220019': { description: 'Clementinas', periods: [
    ['01-01', '02-28', 16, 28.6],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, 28.6]
  ] },
  '0805220020': { description: 'Clementinas', periods: [
    ['01-01', '02-28', 16, 64.9],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, 64.9]
  ] },
  '0805220090': { description: 'Clementinas', periods: [
    ['01-01', '02-28', 16, 64.9],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, 64.9]
  ] },
  '0805290000': { description: 'Wilkings e híbridos similares', periods: [
    ['01-01', '02-28', 16, 28.6],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, 28.6]
  ] },
  '0805400000': { description: 'Toronjas y pomelos', periods: [
    ['01-01', '04-30', 1.5],
    ['05-01', '10-31', 2.4],
    ['11-01', '12-31', 1.5]
  ] },
  '0805501000': { description: 'Limones', periods: [
    ['01-01', '05-31', 6.4, 46.2],
    ['06-01', '10-31', 6.4, 55.8],
    ['11-01', '12-31', 6.4, 46.2]
  ] },
  '0806101005': { description: 'Uvas de mesa Emperor', periods: [
    ['01-01', '12-31', 8]
  ] },
  '0806101090': { description: 'Uvas de mesa', periods: [
    ['01-01', '07-14', 11.5],
    ['07-15', '07-20', 14.1],
    ['07-21', '10-31', 14.1, 54.6],
    ['11-01', '11-20', 11.5, 47.6],
    ['11-21', '12-31', 11.5]
  ] },
  '0806109000': { description: 'Uvas frescas, las demás', periods: [
    ['01-01', '07-14', 14.4],
    ['07-15', '10-31', 17.6],
    ['11-01', '12-31', 14.4]
  ] },
  '0808108000': { description: 'Manzanas frescas', periods: [
    ['01-01', '03-31', 4, 56.8],
    ['04-01', '06-30', 0, 56.8],
    ['07-01', '07-31', 0, 45.7],
    ['08-01', '12-31', 9, 45.7]
  ] },
  '0808309000': { description: 'Peras frescas', periods: [
    ['01-01', '01-31', 8, 51],
    ['02-01', '03-31', 5, 51],
    ['04-01', '04-30', 0, 51],
    ['05-01', '06-30', 2.5, null, 1],
    ['07-01', '07-15', 0, 46.5],
    ['07-16', '07-31', 5, 46.5],
    ['08-01', '10-31', 10.4, 38.8],
    ['11-01', '12-31', 10.4, 51]
  ] },
  '0809100000': { description: 'Albaricoques frescos', periods: [
    ['01-01', '05-31', 20],
    ['06-01', '06-20', 20, 107.1],
    ['06-21', '06-30', 20, 87.3],
    ['07-01', '07-31', 20, 77.1],
    ['08-01', '12-31', 20]
  ] },
  '0809210000': { description: 'Guindas frescas', periods: [
    ['01-01', '04-30', 12],
    ['05-01', '05-20', 12, null, 2.4],
    ['05-21', '05-31', 12, 149.4],
    ['06-01', '07-31', 12, 125.4],
    ['08-01', '08-10', 12, 91.6],
    ['08-11', '12-31', 12]
  ] },
  '0809290000': { description: 'Cerezas frescas', periods: [
    ['01-01', '04-30', 12],
    ['05-01', '05-20', 12, null, 2.4],
    ['05-21', '05-31', 12, 149.4],
    ['06-01', '06-15', 12, 125.4],
    ['06-16', '07-15', 6, 125.4],
    ['07-16', '07-31', 12, 125.4],
    ['08-01', '08-10', 12, 91.6],
    ['08-11', '12-31', 12]
  ] },
  '0809302000': { description: 'Melocotones y nectarinas', periods: [
    ['01-01', '06-10', 17.6],
    ['06-11', '06-20', 17.6, 88.3],
    ['06-21', '07-31', 17.6, 77.6],
    ['08-01', '09-30', 17.6, 60],
    ['10-01', '12-31', 17.6]
  ] },
  '0809303000': { description: 'Melocotones y nectarinas', periods: [
    ['01-01', '06-10', 17.6],
    ['06-11', '06-20', 17.6, 88.3],
    ['06-21', '07-31', 17.6, 77.6],
    ['08-01', '09-30', 17.6, 60],
    ['10-01', '12-31', 17.6]
  ] },
  '0809308000': { description: 'Melocotones y nectarinas', periods: [
    ['01-01', '06-10', 17.6],
    ['06-11', '06-20', 17.6, 88.3],
    ['06-21', '07-31', 17.6, 77.6],
    ['08-01', '09-30', 17.6, 60],
    ['10-01', '12-31', 17.6]
  ] },
  '0809400500': { description: 'Ciruelas frescas', periods: [
    ['01-01', '06-10', 6.4],
    ['06-11', '06-30', 6.4, 69.6],
    ['07-01', '09-30', 12, 69.6],
    ['10-01', '12-31', 6.4]
  ] },
  '0810100000': { description: 'Fresas frescas', periods: [
    ['01-01', '04-30', 11.2],
    ['05-01', '07-31', 12.8, null, 2.4],
    ['08-01', '12-31', 11.2]
  ] },
  '0810500000': { description: 'Kiwis', periods: [
    ['01-01', '05-14', 8.8],
    ['05-15', '11-15', 8],
    ['11-16', '12-31', 8.8]
  ] }
};

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const diaYMes = (mmdd) => `${Number(mmdd.slice(3))} ${MESES[Number(mmdd.slice(0, 2)) - 1]}`;
const enEspanol = (n) => n.toFixed(2).replace('.', ',');

/** El minimo no se calcula aqui: va en la etiqueta para que se vea junto al tipo. */
const etiqueta = (from, to, minimo) => `${diaYMes(from)} - ${diaYMes(to)}` +
  (minimo ? `, con un mínimo de ${enEspanol(minimo)} EUR/100 kg` : '');

const SEASONAL_TARIFFS = Object.fromEntries(Object.entries(TABLA_OFICIAL).map(([codigo, { description, periods }]) => {
  const seasons = periods.map(([from, to, rate, entryPrice, minimo]) => ({
    from, to, rate, ...(entryPrice ? { entryPrice } : {}), label: etiqueta(from, to, minimo)
  }));
  const hasEntryPrice = seasons.some((s) => s.entryPrice);
  return [codigo, { description, hasEntryPrice, ...(hasEntryPrice ? { entryPriceUnit: UNIDAD_PRECIO_ENTRADA } : {}), seasons }];
}));

/** Entradas de la tabla para un codigo: la suya y las de sus niveles superiores. */
function entradasDe(taricCode) {
  const codigo = String(taricCode || '');
  const claves = [codigo, ...[8, 6, 4].map((n) => codigo.substring(0, n).padEnd(10, '0'))];
  return [...new Set(claves)].map((c) => SEASONAL_TARIFFS[c]).filter(Boolean);
}

/**
 * Obtener arancel estacional para un codigo TARIC en una fecha determinada
 * @param {string} taricCode - Codigo TARIC (10 digitos)
 * @param {Date} date - Fecha de importacion
 * @returns {object|null} Informacion del arancel estacional, o null si el codigo no
 *   tiene tipo de temporada en esa fecha (no se toma el de otra epoca)
 */
function getSeasonalTariff(taricCode, date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const dateStr = `${month}-${day}`;
  // El 29 de febrero sigue al periodo que acaba el 28.
  const fecha = dateStr === '02-29' ? '02-28' : dateStr;

  for (const tariff of entradasDe(taricCode)) {
    const currentSeason = tariff.seasons.find((s) => fecha >= s.from && fecha <= s.to);
    if (!currentSeason) continue;
    return {
      description: tariff.description,
      hasEntryPrice: tariff.hasEntryPrice,
      entryPriceUnit: tariff.entryPriceUnit,
      currentRate: currentSeason.rate,
      currentEntryPrice: currentSeason.entryPrice || null,
      currentSeason,
      allSeasons: tariff.seasons,
      isSeasonal: true,
      periodLabel: currentSeason.label
    };
  }
  return null;
}

/**
 * Verificar si un codigo TARIC tiene aranceles estacionales
 */
function hasSeasonalTariff(taricCode) {
  return entradasDe(taricCode).length > 0;
}

/**
 * Obtener todos los codigos con aranceles estacionales
 */
function getAllSeasonalCodes() {
  return Object.keys(SEASONAL_TARIFFS);
}

module.exports = {
  SEASONAL_TARIFFS,
  getSeasonalTariff,
  hasSeasonalTariff,
  getAllSeasonalCodes
};
