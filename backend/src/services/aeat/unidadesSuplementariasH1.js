/**
 * Unidades suplementarias de la partida del H1 (D.E. 18 02 000 000,
 * GoodsMeasure/supplementaryUnits).
 *
 * La AEAT las exige cuando el codigo lo pide para el origen (error 50928 en
 * PRE el 17/11/2026 con 8471300000, portatiles: «debe declarar cantidad de
 * unidades suplementarias segun lo exige el codigo de mercancia»; con 480
 * unidades se admitio, MRN 26ES002801I01BTGR0). El catalogo TARIC de LUCI
 * guarda la exigencia en `supplementaryUnit { required, type, description }`.
 *
 * Si el codigo pide «numero de articulos» (p/st) y la cantidad de la partida
 * esta en piezas o unidades, se usa esa cantidad. Si no se puede deducir, se
 * pide en «Faltan datos para presentar el H1».
 */
const mongoose = require('mongoose');
const TaricCode = require('../../models/TaricCode');

const CONECTADA = 1;
const logger = require('../../config/logger');

const { consultarArancelIntegrado } = require('./arancelIntegrado');

const PIEZAS = 'p/st';
// Medida 109 del Arancel Integrado: «U.Supl. - Nal.: UN / UE: NAR».
const MEDIDA_UNIDAD = '109';
const UNIDAD_UE = /UE:\s*([A-Z]{3})/;
const NOMBRE_UNIDAD_UE = {
  NAR: 'número de artículos', NPR: 'número de pares', CEN: 'centenares', MIL: 'millares', MTR: 'metros', MTK: 'metros cuadrados', MTQ: 'metros cúbicos',
  LTR: 'litros', HLT: 'hectolitros', LPA: 'litros de alcohol puro', KGM: 'kilogramos netos', GRM: 'gramos', CTM: 'quilates',
  KNI: 'kilogramos de nitrógeno', KPO: 'kilogramos de óxido de potasio', KPP: 'kilogramos de pentaóxido de difósforo', KSD: 'kilogramos de materia seca al 90 %'
};
const UNIDADES_DE_PIEZAS = new Set(['PCS', 'PCE', 'PC', 'UN', 'UND', 'UNIT', 'UNITS', 'U', 'NAR', 'C62', 'PIEZA', 'PIEZAS', 'UNIDAD', 'UNIDADES']);

const codigoDe = (good) => String(good?.taricCode || '').replace(/\D/g, '');

/** Exigencia segun la medida 109 de la AEAT, o null si el codigo no la lleva. */
function exigenciaSegunAeat(resultado) {
  const medida = (resultado?.medidas || []).find((m) => String(m.codigo).startsWith(MEDIDA_UNIDAD));
  if (!medida) return null;
  const unidad = (UNIDAD_UE.exec(`${medida.derecho || ''} ${medida.descripcion || ''}`) || [])[1];
  return { tipo: unidad === 'NAR' ? PIEZAS : (unidad || ''), descripcion: NOMBRE_UNIDAD_UE[unidad] || (unidad ? `unidad ${unidad}` : 'la unidad de la medida 109') };
}

/**
 * Lo que el catalogo no marca se mira en el Arancel Integrado (en cache todo el
 * dia). Si la sede no responde no se bloquea: la AEAT dira si faltan.
 */
async function exigenciasDeLaAeat(goods, codigos, consultar) {
  const pares = await Promise.all(codigos.map(async (codigo) => {
    try {
      const origen = goods.find((g) => codigoDe(g) === codigo)?.originCountry;
      return [codigo, exigenciaSegunAeat(await consultar({ codigo, origen }))];
    } catch (error) {
      logger.warn(`[H1] Unidad suplementaria sin contrastar con la AEAT (${codigo}): ${error.message}`);
      return [codigo, null];
    }
  }));
  return Object.fromEntries(pares.filter(([, exigencia]) => exigencia));
}

/**
 * Exigencia de unidades suplementarias de cada codigo de las partidas.
 * @param {Array<object>} goods
 * @returns {Promise<Object<string, { tipo: string, descripcion: string }>>} solo los codigos que las exigen
 */
async function exigenciasDeUnidades(goods = [], { consultar = consultarArancelIntegrado } = {}) {
  const codigos = [...new Set(goods.map(codigoDe).filter((c) => c.length === 10))];
  // Sin conexion a la base de datos (p. ej. al preparar el H1 en pruebas) no se
  // espera a que llegue: sin catalogo, la AEAT dira si faltan.
  if (codigos.length === 0 || mongoose.connection.readyState !== CONECTADA) return {};
  try {
    const filas = await TaricCode.find({ code: { $in: codigos }, 'supplementaryUnit.required': true })
      .select('code supplementaryUnit').lean();
    const delCatalogo = Object.fromEntries(filas.map((f) => [f.code, {
      tipo: f.supplementaryUnit?.type || '',
      descripcion: f.supplementaryUnit?.description || ''
    }]));
    // Con las unidades ya escritas en todas las partidas del codigo no hace falta preguntar.
    const pendientes = codigos.filter((c) => !delCatalogo[c] && goods.some((g) => codigoDe(g) === c && !(Number(g.supplementaryUnits) > 0)));
    return { ...delCatalogo, ...await exigenciasDeLaAeat(goods, pendientes, consultar) };
  } catch (error) {
    // Sin catalogo no se bloquea: la AEAT lo dira si faltan.
    logger.warn(`[H1] No se pudo consultar la exigencia de unidades suplementarias: ${error.message}`);
    return {};
  }
}

/**
 * Exigencia por codigo (10 cifras) para una exportacion: el pais de la consulta
 * es el de destino y un codigo de 8 cifras (NC) se completa con «00».
 */
function exigenciasDeUnidadesAes(expedition) {
  const destino = expedition?.consignee?.address?.country || expedition?.consignee?.country;
  return exigenciasDeUnidades((expedition?.goods || []).map((g) => ({
    taricCode: codigoAes(g), originCountry: destino, supplementaryUnits: g.supplementaryUnits
  })));
}

const codigoAes = (good) => (codigoDe(good).length === 8 ? `${codigoDe(good)}00` : codigoDe(good));

/**
 * Unidades suplementarias a declarar en la partida (o null).
 * @param {object} good
 * @param {{ tipo: string, descripcion: string }|undefined} exigencia
 * @param {number} n - numero de partida
 * @param {string[]} faltan
 * @returns {number|null}
 */
function unidadesDeLaPartida(good, exigencia, n, faltan) {
  const escritas = Number(good?.supplementaryUnits);
  if (escritas > 0) return escritas;
  if (!exigencia) return null;
  const cantidad = Number(good?.quantity);
  const enPiezas = UNIDADES_DE_PIEZAS.has(String(good?.unit || '').trim().toUpperCase());
  if (exigencia.tipo === PIEZAS && enPiezas && cantidad > 0) return cantidad;
  const que = exigencia.descripcion || exigencia.tipo || 'las que indica el TARIC';
  faltan.push(`unidades suplementarias de la partida ${n} (${codigoDe(good)} las exige: ${que})`);
  return null;
}

module.exports = { exigenciasDeUnidades, exigenciasDeUnidadesAes, codigoAes, exigenciaSegunAeat, unidadesDeLaPartida };
