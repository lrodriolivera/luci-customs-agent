/**
 * Derechos convencionales de temporada de frutas y hortalizas frescas.
 *
 * Fuente: arancel aduanero comun, anexo I del Reglamento (CEE) 2658/87.
 * - 2026: Reglamento de Ejecucion (UE) 2025/1926, lista de productos con precio
 *   de entrada y notas al pie 81 a 84.
 *   https://publications.europa.eu/resource/celex/32025R1926
 * - 2027: Reglamento de Ejecucion (UE) 2026/2163, con los mismos derechos.
 *   https://publications.europa.eu/resource/celex/32026R2163
 * Consultadas el 26/12/2026. Las dos versiones se han comparado linea a linea.
 * Contrastada ademas dia a dia con la medida 103 del TARIC («Duties Import 01-99.xlsx»,
 * CIRCABC, ediciones de 2026): coinciden todos los tipos y precios comunes. Del TARIC
 * salen las subdivisiones de diez cifras (clementinas monreales y uva Emperador).
 *
 * Cada temporada: [desde, hasta, tipo %, { entrada, porDebajo, minimo }].
 * - `entrada`: el tipo vale si el precio por 100 kg netos es igual o superior.
 * - `porDebajo`: derecho del tramo mas bajo; los intermedios suman menos.
 * - `minimo`: derecho minimo en EUR/100 kg netos.
 * La clave es el codigo NC de ocho cifras seguido de 00, salvo las subdivisiones
 * TARIC con un derecho distinto del de su codigo NC.
 */

const VIGENCIA = { desde: 2026, hasta: 2027 }
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const fechaCorta = (mmdd) => `${Number(mmdd.slice(3))} ${MESES[Number(mmdd.slice(0, 2)) - 1]}`

/** El minimo va tambien en la etiqueta para que se vea junto al tipo. */
const etiqueta = (from, to, minimo) => `${fechaCorta(from)} - ${fechaCorta(to)}` +
  (minimo ? `, con un mínimo de ${minimo.toFixed(2).replace('.', ',')} EUR/100 kg` : '')

function temporadas(description, filas, nota) {
  const seasons = filas.map(([from, to, rate, { entrada = null, porDebajo = null, minimo = null } = {}]) => ({
    from, to, rate, label: etiqueta(from, to, minimo),
    ...(entrada ? { entryPrice: entrada, belowEntryPrice: porDebajo } : {}),
    ...(minimo ? { minimum: { amount: minimo, unit: 'EUR/100 kg' } } : {})
  }))
  return { description, entryPriceUnit: 'EUR/100 kg', hasEntryPrice: seasons.some((s) => s.entryPrice), seasons, ...(nota ? { note: nota } : {}) }
}

const TEMPORADAS_TOMATE = [
  ['01-01', '03-31', 8.8, { entrada: 84.6, porDebajo: '8,8 % + 29,8 EUR/100 kg' }],
  ['04-01', '04-30', 8.8, { entrada: 112.6, porDebajo: '8,8 % + 29,8 EUR/100 kg' }],
  ['05-01', '05-14', 8.8, { entrada: 72.6, porDebajo: '8,8 % + 29,8 EUR/100 kg' }],
  ['05-15', '05-31', 14.4, { entrada: 72.6, porDebajo: '14,4 % + 29,8 EUR/100 kg' }],
  ['06-01', '09-30', 14.4, { entrada: 52.6, porDebajo: '14,4 % + 29,8 EUR/100 kg' }],
  ['10-01', '10-31', 14.4, { entrada: 62.6, porDebajo: '14,4 % + 29,8 EUR/100 kg' }],
  ['11-01', '12-20', 8.8, { entrada: 62.6, porDebajo: '8,8 % + 29,8 EUR/100 kg' }],
  ['12-21', '12-31', 8.8, { entrada: 67.6, porDebajo: '8,8 % + 29,8 EUR/100 kg' }]
]

const TEMPORADAS_MONREALES = [
  ['01-01', '02-29', 16, { entrada: 28.6, porDebajo: '16 % + 10,6 EUR/100 kg' }],
  ['03-01', '10-31', 16],
  ['11-01', '12-31', 16, { entrada: 28.6, porDebajo: '16 % + 10,6 EUR/100 kg' }]
]

const SEASONAL_TARIFFS = {
  '0701905000': temporadas('Patatas tempranas', [['01-01', '05-15', 9.6], ['05-16', '06-30', 13.4]]),
  '0702000000': temporadas('Tomates frescos o refrigerados', TEMPORADAS_TOMATE),
  '0702001000': temporadas('Tomates enteros de diámetro inferior a 47 mm', TEMPORADAS_TOMATE),
  '0702009100': temporadas('Tomates en racimos', TEMPORADAS_TOMATE),
  '0702009900': temporadas('Los demás tomates', TEMPORADAS_TOMATE),
  '0706901000': temporadas('Apionabos', [['01-01', '04-30', 13.6], ['05-01', '09-30', 10.4], ['10-01', '12-31', 13.6]]),
  '0707000500': temporadas('Pepinos', [
    ['01-01', '02-29', 12.8, { entrada: 67.5, porDebajo: '12,8 % + 37,8 EUR/100 kg' }],
    ['03-01', '04-30', 12.8, { entrada: 110.5, porDebajo: '12,8 % + 37,8 EUR/100 kg' }],
    ['05-01', '05-15', 12.8, { entrada: 48.1, porDebajo: '12,8 % + 37,8 EUR/100 kg' }],
    ['05-16', '09-30', 16, { entrada: 48.1, porDebajo: '16 % + 37,8 EUR/100 kg' }],
    ['10-01', '10-31', 16, { entrada: 68.3, porDebajo: '16 % + 37,8 EUR/100 kg' }],
    ['11-01', '11-10', 12.8, { entrada: 68.3, porDebajo: '12,8 % + 37,8 EUR/100 kg' }],
    ['11-11', '12-31', 12.8, { entrada: 60.5, porDebajo: '12,8 % + 37,8 EUR/100 kg' }]
  ], 'Los pepinos para transformación tienen otro derecho del 1 de mayo al 31 de octubre.'),
  '0708100000': temporadas('Guisantes', [['01-01', '05-31', 8], ['06-01', '08-31', 13.6], ['09-01', '12-31', 8]]),
  '0709910000': temporadas('Alcachofas', [
    ['01-01', '05-31', 10.4, { entrada: 82.6, porDebajo: '10,4 % + 22,9 EUR/100 kg' }],
    ['06-01', '06-30', 10.4, { entrada: 65.4, porDebajo: '10,4 % + 22,9 EUR/100 kg' }],
    ['07-01', '10-31', 10.4],
    ['11-01', '12-31', 10.4, { entrada: 94.3, porDebajo: '10,4 % + 22,9 EUR/100 kg' }]
  ]),
  '0709931000': temporadas('Calabacines', [
    ['01-01', '01-31', 12.8, { entrada: 48.8, porDebajo: '12,8 % + 15,2 EUR/100 kg' }],
    ['02-01', '03-31', 12.8, { entrada: 41.3, porDebajo: '12,8 % + 15,2 EUR/100 kg' }],
    ['04-01', '05-31', 12.8, { entrada: 69.2, porDebajo: '12,8 % + 15,2 EUR/100 kg' }],
    ['06-01', '07-31', 12.8, { entrada: 41.3, porDebajo: '12,8 % + 15,2 EUR/100 kg' }],
    ['08-01', '12-31', 12.8, { entrada: 48.8, porDebajo: '12,8 % + 15,2 EUR/100 kg' }]
  ]),
  '0804400000': temporadas('Aguacates', [['01-01', '05-31', 4], ['06-01', '11-30', 5.1], ['12-01', '12-31', 4]]),
  '0805102200': temporadas('Naranjas navel', [
    ['01-01', '03-31', 16, { entrada: 35.4, porDebajo: '16 % + 7,1 EUR/100 kg' }],
    ['04-01', '04-30', 10.4, { entrada: 35.4, porDebajo: '10,4 % + 7,1 EUR/100 kg' }],
    ['05-01', '05-15', 4.8, { entrada: 35.4, porDebajo: '4,8 % + 7,1 EUR/100 kg' }],
    ['05-16', '05-31', 3.2, { entrada: 35.4, porDebajo: '3,2 % + 7,1 EUR/100 kg' }],
    ['06-01', '10-15', 3.2],
    ['10-16', '11-30', 16],
    ['12-01', '12-31', 16, { entrada: 35.4, porDebajo: '16 % + 7,1 EUR/100 kg' }]
  ]),
  '0805102400': temporadas('Naranjas blancas', [
    ['01-01', '03-31', 16, { entrada: 35.4, porDebajo: '16 % + 7,1 EUR/100 kg' }],
    ['04-01', '04-30', 10.4, { entrada: 35.4, porDebajo: '10,4 % + 7,1 EUR/100 kg' }],
    ['05-01', '05-15', 4.8, { entrada: 35.4, porDebajo: '4,8 % + 7,1 EUR/100 kg' }],
    ['05-16', '05-31', 3.2, { entrada: 35.4, porDebajo: '3,2 % + 7,1 EUR/100 kg' }],
    ['06-01', '10-15', 3.2],
    ['10-16', '11-30', 16],
    ['12-01', '12-31', 16, { entrada: 35.4, porDebajo: '16 % + 7,1 EUR/100 kg' }]
  ]),
  '0805102800': temporadas('Las demás naranjas dulces', [
    ['01-01', '03-31', 16, { entrada: 35.4, porDebajo: '16 % + 7,1 EUR/100 kg' }],
    ['04-01', '04-30', 10.4, { entrada: 35.4, porDebajo: '10,4 % + 7,1 EUR/100 kg' }],
    ['05-01', '05-15', 4.8, { entrada: 35.4, porDebajo: '4,8 % + 7,1 EUR/100 kg' }],
    ['05-16', '05-31', 3.2, { entrada: 35.4, porDebajo: '3,2 % + 7,1 EUR/100 kg' }],
    ['06-01', '10-15', 3.2],
    ['10-16', '11-30', 16],
    ['12-01', '12-31', 16, { entrada: 35.4, porDebajo: '16 % + 7,1 EUR/100 kg' }]
  ]),
  '0805211000': temporadas('Satsumas', [
    ['01-01', '02-29', 16, { entrada: 28.6, porDebajo: '16 % + 10,6 EUR/100 kg' }],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, { entrada: 28.6, porDebajo: '16 % + 10,6 EUR/100 kg' }]
  ]),
  '0805219000': temporadas('Las demás mandarinas', [
    ['01-01', '02-29', 16, { entrada: 28.6, porDebajo: '16 % + 10,6 EUR/100 kg' }],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, { entrada: 28.6, porDebajo: '16 % + 10,6 EUR/100 kg' }]
  ]),
  '0805220000': temporadas('Clementinas', [
    ['01-01', '02-29', 16, { entrada: 64.9, porDebajo: '16 % + 10,6 EUR/100 kg' }],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, { entrada: 64.9, porDebajo: '16 % + 10,6 EUR/100 kg' }]
  ], 'Precio de entrada de 28,6 EUR/100 kg si son monreales.'),
  '0805220011': temporadas('Clementinas monreales', TEMPORADAS_MONREALES),
  '0805220019': temporadas('Clementinas monreales', TEMPORADAS_MONREALES),
  '0805290000': temporadas('Wilkings y similares', [
    ['01-01', '02-29', 16, { entrada: 28.6, porDebajo: '16 % + 10,6 EUR/100 kg' }],
    ['03-01', '10-31', 16],
    ['11-01', '12-31', 16, { entrada: 28.6, porDebajo: '16 % + 10,6 EUR/100 kg' }]
  ]),
  '0805501000': temporadas('Limones', [
    ['01-01', '04-30', 6.4, { entrada: 46.2, porDebajo: '6,4 % + 25,6 EUR/100 kg' }],
    ['05-01', '05-31', 6.4, { entrada: 46.2, porDebajo: '6,4 % + 25,6 EUR/100 kg' }],
    ['06-01', '07-31', 6.4, { entrada: 55.8, porDebajo: '6,4 % + 25,6 EUR/100 kg' }],
    ['08-01', '08-15', 6.4, { entrada: 55.8, porDebajo: '6,4 % + 25,6 EUR/100 kg' }],
    ['08-16', '10-31', 6.4, { entrada: 55.8, porDebajo: '6,4 % + 25,6 EUR/100 kg' }],
    ['11-01', '12-31', 6.4, { entrada: 46.2, porDebajo: '6,4 % + 25,6 EUR/100 kg' }]
  ]),
  '0806101000': temporadas('Uvas de mesa', [
    ['01-01', '07-14', 11.5],
    ['07-15', '07-20', 14.1],
    ['07-21', '10-31', 14.1, { entrada: 54.6, porDebajo: '17,6 % + 9,6 EUR/100 kg' }],
    ['11-01', '11-20', 11.5, { entrada: 47.6, porDebajo: '14,4 % + 9,6 EUR/100 kg' }],
    ['11-21', '12-31', 11.5]
  ], 'La variedad Emperador lleva el 8 % en enero y en diciembre.'),
  // Solo en enero y diciembre; el resto del año, el derecho de las demas uvas de mesa.
  '0806101005': temporadas('Uvas de mesa de la variedad Emperador', [['01-01', '01-31', 8], ['12-01', '12-31', 8]]),
  '0808108000': temporadas('Manzanas', [
    ['01-01', '02-14', 4, { entrada: 56.8, porDebajo: '6,4 % + 23,8 EUR/100 kg' }],
    ['02-15', '03-31', 4, { entrada: 56.8, porDebajo: '6,4 % + 23,8 EUR/100 kg' }],
    ['04-01', '06-30', 0, { entrada: 56.8, porDebajo: '4,8 % + 23,8 EUR/100 kg' }],
    ['07-01', '07-15', 0, { entrada: 45.7, porDebajo: '4,8 % + 23,8 EUR/100 kg' }],
    ['07-16', '07-31', 0, { entrada: 45.7, porDebajo: '4,8 % + 23,8 EUR/100 kg' }],
    ['08-01', '12-31', 9, { entrada: 45.7, porDebajo: '11,2 % + 23,8 EUR/100 kg' }]
  ]),
  '0808309000': temporadas('Peras', [
    ['01-01', '01-31', 8, { entrada: 51, porDebajo: '8 % + 23,8 EUR/100 kg' }],
    ['02-01', '03-31', 5, { entrada: 51, porDebajo: '8 % + 23,8 EUR/100 kg' }],
    ['04-01', '04-30', 0, { entrada: 51, porDebajo: '4 % + 23,8 EUR/100 kg' }],
    ['05-01', '06-30', 2.5, { minimo: 1 }],
    ['07-01', '07-15', 0, { entrada: 46.5, porDebajo: '4 % + 23,8 EUR/100 kg' }],
    ['07-16', '07-31', 5, { entrada: 46.5, porDebajo: '8 % + 23,8 EUR/100 kg' }],
    ['08-01', '10-31', 10.4, { entrada: 38.8, porDebajo: '10,4 % + 23,8 EUR/100 kg' }],
    ['11-01', '12-31', 10.4, { entrada: 51, porDebajo: '10,4 % + 23,8 EUR/100 kg' }]
  ]),
  '0809100000': temporadas('Albaricoques', [
    ['01-01', '05-31', 20],
    ['06-01', '06-20', 20, { entrada: 107.1, porDebajo: '20 % + 22,7 EUR/100 kg' }],
    ['06-21', '06-30', 20, { entrada: 87.3, porDebajo: '20 % + 22,7 EUR/100 kg' }],
    ['07-01', '07-31', 20, { entrada: 77.1, porDebajo: '20 % + 22,7 EUR/100 kg' }],
    ['08-01', '12-31', 20]
  ]),
  '0809210000': temporadas('Guindas', [
    ['01-01', '04-30', 12],
    ['05-01', '05-20', 12, { minimo: 2.4 }],
    ['05-21', '05-31', 12, { entrada: 149.4, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['06-01', '07-15', 12, { entrada: 125.4, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['07-16', '07-31', 12, { entrada: 125.4, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['08-01', '08-10', 12, { entrada: 91.6, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['08-11', '12-31', 12]
  ]),
  '0809290000': temporadas('Cerezas', [
    ['01-01', '04-30', 12],
    ['05-01', '05-20', 12, { minimo: 2.4 }],
    ['05-21', '05-31', 12, { entrada: 149.4, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['06-01', '06-15', 12, { entrada: 125.4, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['06-16', '07-15', 6, { entrada: 125.4, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['07-16', '07-31', 12, { entrada: 125.4, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['08-01', '08-10', 12, { entrada: 91.6, porDebajo: '12 % + 27,4 EUR/100 kg' }],
    ['08-11', '12-31', 12]
  ]),
  '0809302000': temporadas('Melocotones y nectarinas planos', [
    ['01-01', '06-10', 17.6],
    ['06-11', '06-20', 17.6, { entrada: 88.3, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['06-21', '07-31', 17.6, { entrada: 77.6, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['08-01', '09-30', 17.6, { entrada: 60, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['10-01', '12-31', 17.6]
  ]),
  '0809303000': temporadas('Nectarinas', [
    ['01-01', '06-10', 17.6],
    ['06-11', '06-20', 17.6, { entrada: 88.3, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['06-21', '07-31', 17.6, { entrada: 77.6, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['08-01', '09-30', 17.6, { entrada: 60, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['10-01', '12-31', 17.6]
  ]),
  '0809308000': temporadas('Melocotones', [
    ['01-01', '06-10', 17.6],
    ['06-11', '06-20', 17.6, { entrada: 88.3, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['06-21', '07-31', 17.6, { entrada: 77.6, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['08-01', '09-30', 17.6, { entrada: 60, porDebajo: '17,6 % + 13 EUR/100 kg' }],
    ['10-01', '12-31', 17.6]
  ]),
  '0809400500': temporadas('Ciruelas', [
    ['01-01', '06-10', 6.4],
    ['06-11', '06-30', 6.4, { entrada: 69.6, porDebajo: '6,4 % + 10,3 EUR/100 kg' }],
    ['07-01', '09-30', 12, { entrada: 69.6, porDebajo: '12 % + 10,3 EUR/100 kg' }],
    ['10-01', '12-31', 6.4]
  ]),
  '0805108000': temporadas('Naranjas distintas de las dulces', [['01-01', '03-31', 16], ['04-01', '10-15', 12], ['10-16', '12-31', 16]]),
  '0805400000': temporadas('Toronjas y pomelos', [['01-01', '04-30', 1.5], ['05-01', '10-31', 2.4], ['11-01', '12-31', 1.5]]),
  '0806109000': temporadas('Uvas frescas que no son de mesa', [['01-01', '07-14', 14.4], ['07-15', '10-31', 17.6], ['11-01', '12-31', 14.4]]),
  '0810100000': temporadas('Fresas', [['01-01', '04-30', 11.2], ['05-01', '07-31', 12.8, { minimo: 2.4 }], ['08-01', '12-31', 11.2]]),
  '0810500000': temporadas('Kiwis', [['01-01', '05-14', 8.8], ['05-15', '11-15', 8], ['11-16', '12-31', 8.8]])
}

/** Entradas de la tabla para un codigo: la suya y las de sus niveles superiores. */
function entradasDe(taricCode) {
  const codigo = String(taricCode || '')
  const claves = [codigo, ...[8, 6, 4].map((n) => codigo.substring(0, n).padEnd(10, '0'))]
  return [...new Set(claves)].map((c) => SEASONAL_TARIFFS[c]).filter(Boolean)
}

/**
 * Obtener arancel estacional para un codigo TARIC en una fecha determinada
 * @param {string} taricCode - Codigo TARIC (10 digitos)
 * @param {Date} date - Fecha de importacion
 * @returns {object|null} Informacion del arancel estacional, o null si el codigo no
 *   tiene tipo de temporada en esa fecha (no se toma el de otra epoca)
 */
function getSeasonalTariff(taricCode, date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const fecha = `${month}-${day}`
  const year = date.getFullYear()

  for (const tariff of entradasDe(taricCode)) {
    const currentSeason = tariff.seasons.find((s) => fecha >= s.from && fecha <= s.to)
    if (!currentSeason) continue
    return {
      description: tariff.description,
      // Solo si en esa fecha rige el precio de entrada, no en otra temporada.
      hasEntryPrice: Boolean(currentSeason.entryPrice),
      entryPriceUnit: tariff.entryPriceUnit,
      currentRate: currentSeason.rate,
      currentEntryPrice: currentSeason.entryPrice || null,
      belowEntryPrice: currentSeason.belowEntryPrice || null,
      minimumDuty: currentSeason.minimum || null,
      currentSeason,
      allSeasons: tariff.seasons,
      isSeasonal: true,
      periodLabel: currentSeason.label,
      note: tariff.note || null,
      outOfDate: year < VIGENCIA.desde || year > VIGENCIA.hasta
    }
  }
  return null
}

/**
 * Verificar si un codigo TARIC tiene aranceles estacionales
 */
function hasSeasonalTariff(taricCode) {
  return entradasDe(taricCode).length > 0
}

/**
 * Obtener todos los codigos con aranceles estacionales
 */
function getAllSeasonalCodes() {
  return Object.keys(SEASONAL_TARIFFS)
}

module.exports = {
  SEASONAL_TARIFFS,
  getSeasonalTariff,
  hasSeasonalTariff,
  getAllSeasonalCodes
}
