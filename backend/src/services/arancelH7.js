/**
 * Arancel normal de una H7 a la que no le toca el derecho fijo de 3 EUR por
 * articulo: las que se presenten desde el 1/Jul/2028, cuando acaba la medida
 * transitoria. Se debe el derecho de terceros paises de cada partida.
 * Se calcula con el catalogo TARIC; si algun articulo no se puede calcular,
 * queda `pending` y la ficha dice que el total va sin el arancel.
 */
const TaricCode = require('../models/TaricCode');
const { derechoDelCatalogo } = require('./taric/derechoDelCatalogo');
const { aplicaDerechoFijo2026 } = require('../config/reg2026382');
const { esVentaADistancia } = require('./aeat/h7Identificadores');

const redondear = (v) => Math.round(v * 100) / 100;
const codigoDeDiez = (codigo) => {
  const cifras = String(codigo || '').replace(/\D/g, '');
  return cifras.length === 8 ? cifras.padEnd(10, '0') : cifras;
};

async function _arancelDe(items, valorAduana) {
  const codigos = [...new Set(items.map((i) => codigoDeDiez(i.taricCode)).filter((c) => c.length === 10))];
  const fichas = codigos.length ? await TaricCode.find({ code: { $in: codigos } }).select('code duties').lean() : [];
  const derechos = new Map(fichas.map((f) => [f.code, f.duties]));
  const valorDe = (i) => i.totalValue || 0;
  const total = items.reduce((s, i) => s + valorDe(i), 0);
  // El porte y el seguro se reparten entre los articulos segun su valor.
  const partes = items.map((i) => derechoDelCatalogo({
    taricCode: i.taricCode, quantity: i.quantity, netWeight: i.netWeight, grossWeight: i.grossWeight,
    customsValue: total > 0 ? valorAduana * (valorDe(i) / total) : 0
  }, derechos.get(codigoDeDiez(i.taricCode))));
  if (!partes.length || partes.some((p) => p.importe === null)) return { rate: 0, amount: 0, pending: true };
  const [tipo] = partes.map((p) => p.tipo);
  const unico = tipo !== null && partes.every((p) => p.tipo === tipo);
  return { rate: unico ? tipo : 0, amount: redondear(partes.reduce((s, p) => s + p.importe, 0)), pending: false };
}

/**
 * @param {object} calculado resultado de h7Service.calculateValues
 * @returns {Promise<object>} el mismo calculo con el arancel de las partidas, su IVA y el total
 */
async function conArancelDelCatalogo(calculado, fecha = new Date()) {
  // Entre particulares (C08) hay franquicia: ni arancel ni IVA.
  if (!esVentaADistancia(calculado) || aplicaDerechoFijo2026(calculado, fecha)) return calculado;
  const { duties, totals } = calculado;
  const tariff = await _arancelDe(calculado.items || [], totals.customsValue);
  const tasa = duties.unionHandlingFee || 0;
  const vatAmount = duties.vat.prepaid ? 0 : redondear((totals.customsValue + tariff.amount + tasa) * (duties.vat.rate / 100));
  return {
    ...calculado,
    duties: { ...duties, tariff, vat: { ...duties.vat, amount: vatAmount }, totalDue: redondear(tariff.amount + tasa + vatAmount + (duties.handlingFee || 0)) }
  };
}

module.exports = { conArancelDelCatalogo };
