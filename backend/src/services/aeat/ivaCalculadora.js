/**
 * IVA que publica la AEAT, en la calculadora de derechos.
 *
 * La tabla de IVA de LUCI va por capítulos del arancel y no distingue dentro de
 * ellos: el mimbre de Chile (1401900000) salía al 10 % como alimento y la AEAT
 * publica el 21 % (Patricia y Jenifer, 29/12/2026). Si la AEAT da un único tipo
 * para el código, manda ese.
 */
const TIPOS = { 4: 'super_reduced', 10: 'reduced', 21: 'standard' };
const redondear = (n) => Math.round(n * 100) / 100;

/**
 * Recalcula el IVA y los totales con el tipo de la AEAT. No toca nada si la AEAT
 * no responde, coincide o publica varios tipos (el que toca depende del
 * producto). Devuelve un objeto nuevo.
 *
 * @param {object} datos - respuesta de la calculadora (data)
 * @param {{ iva: number|null, ivaVarios?: boolean }|null} aeat
 */
function aplicarIvaAeat(datos, aeat) {
  const tipo = aeat?.iva;
  if (typeof tipo !== 'number' || aeat.ivaVarios || Number(datos.vatRate) === tipo) return datos;
  const base = Number(datos.vatBase);
  if (!Number.isFinite(base)) return datos;

  const cuota = redondear(base * tipo / 100);
  const delta = cuota - (Number(datos.vatAmount) || 0);
  return {
    ...datos,
    vatRate: tipo,
    vatType: TIPOS[tipo] || 'standard',
    vatDescription: `IVA ${String(tipo).replace('.', ',')} % según el Arancel Integrado de la AEAT`,
    vatAmount: cuota,
    totalTaxes: redondear((Number(datos.totalTaxes) || 0) + delta),
    totalToPay: redondear((Number(datos.totalToPay) || 0) + delta)
  };
}

module.exports = { aplicarIvaAeat };
