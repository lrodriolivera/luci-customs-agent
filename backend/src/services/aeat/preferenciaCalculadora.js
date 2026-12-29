/**
 * Arancel, preferencia e IVA de la AEAT en la calculadora de derechos y en el
 * motor de reglas.
 *
 * Jenifer (UAT 17/11/2026): cerezas 0809290000 de Chile salian al 12 % (NMF)
 * aunque Chile tiene preferencia al 0 %. Se consulta el Arancel Integrado de la
 * AEAT (derecho general 103 y preferencias del origen). La preferencia exige
 * prueba de origen: se ofrece, pero nunca se aplica sola.
 */
const { consultarArancelIntegrado } = require('./arancelIntegrado');
const { tiposAeat, esPreferenciaDirecta } = require('./contrasteArancel');
const logger = require('../../config/logger');

const SIN_PREFERENCIA = '100';
const SPG = '200';
const ACUERDO = '300';
// Antidumping y compensatorios, provisionales y definitivos.
const DERECHO_ADICIONAL = /^55[1-4]/;
const redondear = (n) => Math.round(n * 100) / 100;

const mejorDe = (preferencias) => preferencias.reduce((min, p) => (min === null || p.tipo < min.tipo ? p : min), null);
const resumenDe = (p) => (p ? { preferencial: p.tipo, medida: p.codigo, codigoPreferencia: p.spg ? SPG : ACUERDO } : { preferencial: null, medida: null, codigoPreferencia: null });

/**
 * Tipos de la AEAT para el codigo y el origen.
 *
 * `general` es null si el derecho no es un porcentaje (por peso, precio de
 * entrada…); `derechoTexto` lleva entonces lo que publica la AEAT, si lo da.
 *
 * @returns {Promise<{ general: number|null, derechoTexto: string|null, preferencial: number|null, medida: string|null,
 *   codigoPreferencia: string|null, preferencias: object[], sinPorcentaje?: string[], iva: number|null, adicionales: { codigo: string, derecho: string|null }[] }|null>}
 *   null si el codigo no existe en la AEAT o faltan datos
 * @throws si la AEAT no responde
 */
async function consultarTipos(codigo, origen, fecha) {
  const cod = String(codigo || '').replace(/\D/g, '');
  const pais = String(origen || '').trim().toUpperCase();
  if (cod.length !== 10 || !/^[A-Z]{2}$/.test(pais)) return null;
  const resultado = await consultarArancelIntegrado({ codigo: cod, origen: pais, ...(fecha ? { fecha } : {}) });
  if (!resultado?.existe) return null;
  const { general, generalNoPorcentual, preferencias, sinPorcentaje, iva } = tiposAeat(resultado);
  const directas = preferencias.filter(esPreferenciaDirecta);
  const ivaVarios = new Set((resultado.medidas || []).filter((m) => m.tipo === 'iva').map((m) => m.derecho)).size > 1;
  const adicionales = (resultado.medidas || [])
    .filter((m) => DERECHO_ADICIONAL.test(m.codigo))
    .map((m) => ({ codigo: m.codigo, derecho: m.derecho || null }));
  return { general, derechoTexto: generalNoPorcentual || null, ...resumenDe(mejorDe(directas)), preferencias: directas, ...(sinPorcentaje ? { sinPorcentaje } : {}), iva, ...(ivaVarios ? { ivaVarios } : {}), adicionales };
}

/** Lo que usa la calculadora, en la fecha de importacion; null si no se puede saber. */
async function preferenciaAeatPara(codigo, origen, importDate) {
  const fecha = importDate ? new Date(importDate) : null;
  try {
    return await consultarTipos(codigo, origen, fecha && !Number.isNaN(fecha.getTime()) ? fecha : undefined);
  } catch (error) {
    logger.warn(`[Calculadora] Arancel Integrado AEAT no disponible para ${codigo}/${origen}: ${error.message}`);
    return null;
  }
}

/**
 * Con una preferencia elegida y un tipo preferencial de la AEAT menor, recalcula
 * derecho, base del IVA, IVA y totales. El antidumping se sigue pagando. No toca
 * un calculo con derechos por unidad o pendiente, salvo que solo falte el derecho
 * adicional del precio de entrada: ahi baja el porcentaje y sigue pendiente.
 * Devuelve un objeto nuevo.
 *
 * @param {object} datos - respuesta de la calculadora (data)
 * @param {{ general: number, preferencias: object[] }|null} pref
 * @param {string} preferencia - codigo elegido ('100' = sin preferencia, '2xx' = SPG)
 */
function aplicarPreferenciaAeat(datos, pref, preferencia) {
  if (!pref || preferencia === SIN_PREFERENCIA || (datos.totalPending && !datos.pendingEntryPrice)) return datos;
  // La de un acuerdo no vale si se ha elegido el SPG, ni al reves.
  const pideSpg = String(preferencia).startsWith('2');
  const elegida = mejorDe((pref.preferencias || []).filter((p) => Boolean(p.spg) === pideSpg));
  if (!elegida) return datos;

  const valor = Number(datos.customsValue);
  const antidumping = Number(datos.antidumpingDuty) || 0;
  const derechoAntes = Number(datos.dutyAmount) || 0;
  const derecho = redondear(valor * elegida.tipo / 100 + antidumping);
  if (Number(datos.specificDuty) > 0 || !(valor > 0) || !(derecho < derechoAntes)) return datos;

  const ivaAntes = Number(datos.vatAmount) || 0;
  const baseIva = redondear((Number(datos.vatBase) || valor + derechoAntes) - derechoAntes + derecho);
  const iva = redondear(baseIva * (Number(datos.vatRate) || 0) / 100);
  const delta = (derecho - derechoAntes) + (iva - ivaAntes);
  return {
    ...datos,
    dutyRate: elegida.tipo,
    dutyAmount: derecho,
    adValoremDuty: redondear(derecho - antidumping),
    vatBase: baseIva,
    vatAmount: iva,
    totalTaxes: redondear((Number(datos.totalTaxes) || 0) + delta),
    totalToPay: redondear((Number(datos.totalToPay) || 0) + delta),
    preferenceApplied: {
      agreement: `Preferencia arancelaria de la AEAT (medida ${elegida.codigo})`,
      certificate: 'Prueba de origen del acuerdo',
      reduction: redondear(Number(datos.dutyRate) - elegida.tipo)
    }
  };
}

const pct = (n) => `${String(n).replace('.', ',')} %`;

/**
 * Lo que la agente debe saber cuando el calculo no coincide con la AEAT: otro
 * tipo general o de IVA, antidumping sin sumar o una preferencia que no existe.
 * @param {object} datos - respuesta ya calculada (data)
 * @returns {string[]}
 */
function avisosAeat(datos, pref, preferencia) {
  if (!pref) return [];
  const avisos = [];
  const sinPreferencia = !datos.preferenceApplied;
  if (sinPreferencia && (!datos.totalPending || datos.pendingEntryPrice) && pref.general !== null && Number(datos.dutyRate) !== pref.general) {
    avisos.push(`El arancel de este cálculo es ${pct(datos.dutyRate)}, pero la AEAT publica ${pct(pref.general)} para este código y origen: compruébalo antes de declarar.`);
  }
  if (pref.iva !== null && Number(datos.vatRate) !== pref.iva) {
    avisos.push(`El IVA de este cálculo es ${pct(datos.vatRate)}, pero la AEAT publica ${pct(pref.iva)} para este código.`);
  }
  if (pref.adicionales.length > 0 && !(Number(datos.antidumpingDuty) > 0)) {
    const medidas = pref.adicionales.map((a) => [a.codigo, a.derecho].filter(Boolean).join(': ')).join('; ');
    avisos.push(`Hay derechos antidumping o compensatorios para este origen (${medidas}) que no están en el total: comprueba el que corresponde al fabricante.`);
  }
  if (preferencia !== SIN_PREFERENCIA && sinPreferencia && pref.sinPorcentaje && !String(preferencia).startsWith('2')) {
    avisos.push(`La preferencia elegida no se ha aplicado: la AEAT la recoge (medida ${pref.sinPorcentaje.join(', ')}), pero sin un porcentaje fijo, porque depende del precio de entrada, del peso o de un contingente. Compruébala en el TARIC.`);
  } else if (preferencia !== SIN_PREFERENCIA && sinPreferencia) {
    avisos.push(datos.totalPending && !datos.pendingEntryPrice
      ? 'La preferencia elegida no se ha aplicado: LUCI no ha podido calcular todo el derecho. Compruébala en el TARIC.'
      : 'La preferencia elegida no se ha aplicado: la AEAT no la recoge para este código y origen, o no mejora el arancel del cálculo.');
  }
  return avisos;
}

module.exports = { avisosAeat, consultarTipos, preferenciaAeatPara, aplicarPreferenciaAeat };
