/** Comparacion de codigos de nomenclatura por prefijo. */

const limpiar = (codigo) => String(codigo || '').replace(/\D/g, '');

/** true si el codigo cuelga de alguno de los prefijos. */
const empiezaPor = (codigo, prefijos) => prefijos.some((p) => limpiar(codigo).startsWith(p));

/** «2807000000» -> «2807»: una partida entera alcanza a todas sus subdivisiones. */
const sinCerosFinales = (codigo) => limpiar(codigo).replace(/(00)+$/, '');

/** Primera regla de `reglas` ({ prefijos, excepto }) en la que entra el codigo. */
const reglaDe = (codigo, reglas) => reglas.find((r) =>
  empiezaPor(codigo, r.prefijos) && !(r.excepto && empiezaPor(codigo, r.excepto))) || null;

module.exports = { limpiar, empiezaPor, sinCerosFinales, reglaDe };
