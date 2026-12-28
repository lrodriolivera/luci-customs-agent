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
const { tiposAeat } = require('./contrasteArancel');
const logger = require('../../config/logger');

const SIN_PREFERENCIA = '100';
const SPG = '200';
const ACUERDO = '300';
// Union aduanera y preferencias sin contingente ni destino especial: las demas
// (143, 145…) dependen de un saldo o de una autorizacion que aqui no se comprueba.
const PREFERENCIA_DIRECTA = /^(106|142)/;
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
 *   codigoPreferencia: string|null, preferencias: object[], iva: number|null, adicionales: { codigo: string, derecho: string|null }[] }|null>}
 *   null si el codigo no existe en la AEAT o faltan datos
 * @throws si la AEAT no responde
 */
async function consultarTipos(codigo, origen) {
  const cod = String(codigo || '').replace(/\D/g, '');
  const pais = String(origen || '').trim().toUpperCase();
  if (cod.length !== 10 || !/^[A-Z]{2}$/.test(pais)) return null;
  const resultado = await consultarArancelIntegrado({ codigo: cod, origen: pais });
  if (!resultado?.existe) return null;
  const { general, generalNoPorcentual, preferencias, iva } = tiposAeat(resultado);
  const directas = preferencias.filter((p) => PREFERENCIA_DIRECTA.test(p.codigo));
  const adicionales = (resultado.medidas || [])
    .filter((m) => DERECHO_ADICIONAL.test(m.codigo))
    .map((m) => ({ codigo: m.codigo, derecho: m.derecho || null }));
  return { general, derechoTexto: generalNoPorcentual || null, ...resumenDe(mejorDe(directas)), preferencias: directas, iva, adicionales };
}

/** Lo que usa la calculadora; null si no se puede saber o el derecho no es un porcentaje. */
async function preferenciaAeatPara(codigo, origen) {
  try {
    const tipos = await consultarTipos(codigo, origen);
    if (!tipos || tipos.general === null) return null;
    const { general, preferencial, medida, codigoPreferencia, preferencias } = tipos;
    return { general, preferencial, medida, codigoPreferencia, preferencias };
  } catch (error) {
    logger.warn(`[Calculadora] Arancel Integrado AEAT no disponible para ${codigo}/${origen}: ${error.message}`);
    return null;
  }
}

/**
 * Con una preferencia elegida y un tipo preferencial de la AEAT menor, recalcula
 * derecho, base del IVA, IVA y totales. El antidumping se sigue pagando. No toca
 * un calculo con derechos por unidad o pendiente. Devuelve un objeto nuevo.
 *
 * @param {object} datos - respuesta de la calculadora (data)
 * @param {{ general: number, preferencias: object[] }|null} pref
 * @param {string} preferencia - codigo elegido ('100' = sin preferencia, '2xx' = SPG)
 */
function aplicarPreferenciaAeat(datos, pref, preferencia) {
  if (!pref || preferencia === SIN_PREFERENCIA || datos.totalPending) return datos;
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

module.exports = { consultarTipos, preferenciaAeatPara, aplicarPreferenciaAeat };
