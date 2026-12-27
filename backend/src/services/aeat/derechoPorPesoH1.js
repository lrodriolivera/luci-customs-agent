/**
 * Derechos que no son un porcentaje (por peso, compuestos...) en el H1.
 *
 * La partida solo guarda un porcentaje (`dutyRate`), asi que un derecho de
 * 124,5 EUR/100 kg se liquidaba como 0 % = 0 EUR sin avisar (UAT 26/12/2026,
 * aceite de oliva 1509200010). LUCI todavia no declara bases por unidad en el
 * tributo A00: no se ha comprobado en PRE. Mientras tanto se dice en «Faltan
 * datos para presentar el H1» con el importe calculado, y no se presenta con 0.
 */
const mongoose = require('mongoose');
const TaricCode = require('../../models/TaricCode');
const logger = require('../../config/logger');
const { derechoDelCatalogo, noEsPorcentajeSimple, porcentajesDeLasVariantes, textoDelDerecho } = require('../taric/derechoDelCatalogo');

const CONECTADA = 1;
const PREFERENCIA_GENERAL = '100';
const codigoDe = (good) => String(good?.taricCode || '').replace(/\D/g, '');
const enEuros = (v) => v.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });

/**
 * Derechos del catalogo que no son un porcentaje simple.
 * @returns {Promise<Object<string, object>>} codigo -> `duties`
 */
async function derechosNoPorcentuales(goods = []) {
  const codigos = [...new Set(goods.map(codigoDe).filter((c) => c.length === 10))];
  if (codigos.length === 0 || mongoose.connection.readyState !== CONECTADA) return {};
  try {
    const filas = await TaricCode.find({ code: { $in: codigos } }).select('code duties').lean();
    return Object.fromEntries(filas.filter((f) => noEsPorcentajeSimple(f.duties)).map((f) => [f.code, f.duties]));
  } catch (error) {
    logger.warn(`[H1] No se pudo consultar el derecho del catalogo: ${error.message}`);
    return {};
  }
}

/** La agente ha elegido una preferencia del origen: el derecho general no se aplica. */
function conPreferencia(good, preferencia) {
  const medida = good.aeatTariff?.medidaArancel;
  return (medida && !medida.startsWith('103')) || String(preferencia || PREFERENCIA_GENERAL) !== PREFERENCIA_GENERAL;
}

const enPorcentaje = (v) => `${String(v).replace('.', ',')} %`;

/** El tipo de la partida es el general de la AEAT, aplicado desde el Arancel Integrado. */
function conTipoGeneralDeLaAeat(good) {
  const { medidaArancel, dutyRate } = good.aeatTariff || {};
  return /^103/.test(medidaArancel || '') && typeof dutyRate === 'number' && dutyRate === good.dutyRate;
}

const AVISO_DERECHO = 'arancel de la partida';

/** Hay partidas cuyo derecho LUCI no liquida: ni el arancel ni el IVA que depende de el se pueden dar por buenos. */
const hayDerechoSinLiquidar = (faltan) => faltan.some((aviso) => aviso.startsWith(AVISO_DERECHO));

/** Añade a `faltan` la partida cuyo derecho general no es un porcentaje. Dice si la ha añadido. */
function comprobarDerechoPorPeso(good, duties, { n, valorAduana, preferencia }, faltan) {
  if (!duties || conPreferencia(good, preferencia)) return false;
  // Varios porcentajes segun el codigo adicional: vale el que haya dado la AEAT.
  const porcentajes = porcentajesDeLasVariantes(duties);
  if (porcentajes) {
    if (conTipoGeneralDeLaAeat(good) && porcentajes.includes(good.dutyRate)) return false;
    faltan.push(`${AVISO_DERECHO} ${n}: el derecho de ${codigoDe(good)} depende del código adicional (${porcentajes.map(enPorcentaje).join(' o ')}); consulta el Arancel Integrado de la AEAT en la partida y aplica el que corresponda`);
    return true;
  }
  const { importe } = derechoDelCatalogo({
    taricCode: codigoDe(good), customsValue: valorAduana, netWeight: good.netWeight, grossWeight: good.grossWeight, quantity: good.quantity
  }, duties);
  const calculado = importe === null ? 'no se puede calcular con los datos de la partida' : `${enEuros(importe)} EUR`;
  faltan.push(`${AVISO_DERECHO} ${n}: el derecho de ${codigoDe(good)} no es un porcentaje (${textoDelDerecho(duties)}; ${calculado}) y LUCI aún no lo declara en el H1; aplica una preferencia con prueba de origen si la hay o presenta este H1 fuera de LUCI`);
  return true;
}

module.exports = { derechosNoPorcentuales, comprobarDerechoPorPeso, hayDerechoSinLiquidar };
