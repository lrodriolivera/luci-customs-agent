/** El fichero oficial de la nomenclatura guarda los saltos de linea como <br>. */
const sinSaltosHtml = (texto) => String(texto || '').replace(/(?:\s*<br\s*\/?>\s*)+/gi, ' ').trim();

/**
 * Texto de una descripcion TARIC, que puede venir como string o como objeto
 * multiidioma ({ es, en, ... }). Devuelve el string si ya lo es; si no, es, luego
 * en, luego el primer valor string no vacio del objeto; si no hay nada, ''.
 * Nunca devuelve un objeto.
 */
function textoDescripcion(description) {
  if (typeof description === 'string') return sinSaltosHtml(description);
  if (!description || typeof description !== 'object') return '';
  if (typeof description.es === 'string' && description.es) return sinSaltosHtml(description.es);
  if (typeof description.en === 'string' && description.en) return sinSaltosHtml(description.en);
  const primero = Object.values(description).find(v => typeof v === 'string' && v);
  return sinSaltosHtml(primero);
}

module.exports = { textoDescripcion, sinSaltosHtml };
