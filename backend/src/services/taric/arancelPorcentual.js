/**
 * Arancel a terceros paises en porcentaje segun el catalogo, o undefined si no
 * consta. Los derechos que LUCI no sabe calcular (precio de entrada, por peso…)
 * se guardan con un 0 y `origen.fuente` 'no_calculable': ese 0 no es el arancel
 * (tomate 0702001007, H1-47).
 * @param {{ thirdCountry?: number, origen?: { fuente?: string } }} [duties]
 * @returns {number|undefined}
 */
function arancelPorcentual(duties) {
  const tipo = duties?.thirdCountry;
  if (typeof tipo !== 'number') return undefined;
  return tipo === 0 && duties.origen?.fuente === 'no_calculable' ? undefined : tipo;
}

module.exports = { arancelPorcentual };
