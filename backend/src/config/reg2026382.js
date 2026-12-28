/**
 * Reglamento (UE) 2026/382 — supresión de la franquicia aduanera de 150 EUR.
 *
 * Aplicable desde 1/Jul/2026. Suprime el capítulo V del título II del Reg. (CE)
 * 1186/2009 (franquicia por umbral). Medida transitoria 1/Jul/2026 → 1/Jul/2028:
 * derecho de aduana fijo de 3 EUR/artículo en envíos cuyo valor intrínseco total
 * no supere 150 EUR cuando la importación esté exenta de IVA por IOSS o se trate
 * de «mercancías en envíos postales». Desde el Reglamento Delegado (UE) 2026/1022
 * (nuevo art. 1, punto 24, del Reglamento Delegado (UE) 2015/2446) ese término es
 * toda venta a distancia de hasta 150 EUR, la lleve quien la lleve: se aplica
 * igual por correo que por mensajería, con F48, F49 o F53.
 *
 * Ref: DOUE L de 18/02/2026; BOE DOUE-L-2026-80212.
 */
const { esVentaADistancia } = require('../services/aeat/h7Identificadores');

const REG_2026_382 = {
  fechaAplicacion: new Date('2026-07-01T00:00:00Z'),
  finTransitorio: new Date('2028-07-01T00:00:00Z'),
  derechoFijoPorArticulo: 3.00
};

/**
 * Determina si a un envío H7 le corresponde el derecho fijo transitorio de 3 EUR/artículo.
 * @param {object} declaration objeto con {totals, operationType, vatPrepaid, iossNumber}
 * @param {Date} [fecha] fecha de evaluación (por defecto, ahora)
 * @returns {boolean}
 */
function aplicaDerechoFijo2026(declaration, fecha = new Date()) {
  if (fecha < REG_2026_382.fechaAplicacion || fecha >= REG_2026_382.finTransitorio) return false;
  const valor = declaration.totals?.intrinsicValue ?? declaration.totals?.customsValue ?? 0;
  if (valor > 150) return false; // fuera del ámbito H7 / de la medida
  return esVentaADistancia(declaration);
}

module.exports = { REG_2026_382, aplicaDerechoFijo2026 };
