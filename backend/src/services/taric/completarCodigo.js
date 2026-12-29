/**
 * Código TARIC tal como lo escribe la agente -> código de 10 cifras.
 *
 * Con 8 cifras (nomenclatura combinada) se completa solo si el TARIC tiene un
 * único código declarable debajo: 14019000 -> 1401900000. Si hay varios no se
 * elige ninguno, porque el arancel puede cambiar de uno a otro.
 */
const { TaricCode } = require('../../models');
const { escapeRegex } = require('../../utils/escapeRegex');

const MAX_OPCIONES = 6;

/** Quita puntos, espacios y guiones: «1401.90.00 00» -> «1401900000». */
const limpiarCodigo = (codigo) => String(codigo ?? '').replace(/[\s.\-]/g, '');

/**
 * @param {string} codigo
 * @returns {Promise<{ codigo: string } | { error: string }>}
 */
async function completarCodigoTaric(codigo) {
  const limpio = limpiarCodigo(codigo);
  if (/^\d{10,14}$/.test(limpio)) return { codigo: limpio };
  if (!/^\d{8}$/.test(limpio)) {
    return { error: 'El código TARIC debe tener 10 cifras. Búscalo completo en Clasificación TARIC.' };
  }

  const hojas = await TaricCode.find({ code: new RegExp(`^${escapeRegex(limpio)}`), isActive: true, isLeaf: true })
    .select('code').sort({ code: 1 }).lean();
  if (hojas.length === 1) return { codigo: hojas[0].code };
  if (hojas.length === 0) {
    return { error: `El código ${limpio} no existe en el TARIC o no se puede declarar: escribe las 10 cifras.` };
  }
  const opciones = hojas.slice(0, MAX_OPCIONES).map((h) => h.code).join(', ');
  const resto = hojas.length > MAX_OPCIONES ? ` y ${hojas.length - MAX_OPCIONES} más` : '';
  return { error: `El código ${limpio} tiene varios códigos de 10 cifras: ${opciones}${resto}. Escribe el que corresponda.` };
}

module.exports = { completarCodigoTaric, limpiarCodigo };
