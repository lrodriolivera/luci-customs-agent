/**
 * Porcentajes enteros que suman 100: los puntos que faltan van a los de mayor
 * resto. Redondear cada uno por su cuenta daba totales de 99 o 102.
 * @param {Object<string, number>} pesos no negativos, en cualquier escala
 */
function repartirEnPorcentajes(pesos) {
  const total = Object.values(pesos).reduce((a, b) => a + b, 0);
  if (!(total > 0)) return Object.fromEntries(Object.keys(pesos).map((k) => [k, 0]));
  const partes = Object.entries(pesos).map(([clave, peso]) => {
    const p = (peso / total) * 100;
    return { clave, entero: Math.floor(p), resto: p % 1 };
  });
  const faltan = 100 - partes.reduce((n, p) => n + p.entero, 0);
  const suben = new Set([...partes].sort((a, b) => b.resto - a.resto).slice(0, faltan).map((p) => p.clave));
  return Object.fromEntries(partes.map((p) => [p.clave, p.entero + (suben.has(p.clave) ? 1 : 0)]));
}

module.exports = { repartirEnPorcentajes };
