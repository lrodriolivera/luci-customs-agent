/**
 * Regimenes 42 y 63: importacion exenta de IVA porque la mercancia va a otro
 * Estado miembro (art. 143.1.d y 143.2 de la Directiva 2006/112/CE; art. 27.12.º
 * de la Ley 37/1992). La AEAT exige los numeros de IVA en
 * additionalFiscalReference (regla R0600; «Informacion complementaria H1» v3.26,
 * separata 22):
 *  - FR1 (importador) o FR3 (su representante fiscal), en la cabecera del envio;
 *  - FR2 (cliente en el otro Estado miembro), en cada partida.
 */
const { regimenDelExpediente } = require('../../config/regimenesH1');
// Region de destino: solo se exige en los paises de la tabla CSRDC142 (PRE, 28/12/2026:
// Francia sin region, error 50585; con ella, MRN 26ES002801I01CYRR3; Italia sin region, 26ES002801I01D0GR3).
const { paises: REGIONES_DE_DESTINO } = require('../../data/aeat/regionesUE.json');

const REGIMENES = new Set(['42', '63']);

// Estructura del numero de IVA por Estado miembro, con su prefijo (Grecia usa EL).
// Comision Europea, VIES, «Estructura del numero de identificacion a efectos del IVA».
const FORMATOS = Object.freeze({
  AT: /^ATU\d{8}$/, BE: /^BE[01]\d{9}$/, BG: /^BG\d{9,10}$/, CY: /^CY\d{8}[A-Z]$/, CZ: /^CZ\d{8,10}$/, DE: /^DE\d{9}$/,
  DK: /^DK\d{8}$/, EE: /^EE\d{9}$/, ES: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/, FI: /^FI\d{8}$/, FR: /^FR[A-Z0-9]{2}\d{9}$/, GR: /^EL\d{9}$/,
  HR: /^HR\d{11}$/, HU: /^HU\d{8}$/, IE: /^IE(\d{7}[A-Z]{1,2}|\d[A-Z0-9]\d{5}[A-Z])$/, IT: /^IT\d{11}$/, LT: /^LT(\d{9}|\d{12})$/,
  LU: /^LU\d{8}$/, LV: /^LV\d{11}$/, MT: /^MT\d{8}$/, NL: /^NL[A-Z0-9]{12}$/, PL: /^PL\d{10}$/, PT: /^PT\d{9}$/,
  RO: /^RO\d{2,10}$/, SE: /^SE\d{12}$/, SI: /^SI\d{8}$/, SK: /^SK\d{10}$/
});
const ESTADOS_DE_DESTINO = Object.freeze(Object.keys(FORMATOS).filter((p) => p !== 'ES'));

const limpiarIva = (v) => String(v || '').toUpperCase().replace(/[\s.\-/]/g, '');
const prefijoDe = (iva) => (iva.startsWith('EL') ? 'GR' : iva.slice(0, 2));
const esIvaValido = (iva) => !!FORMATOS[prefijoDe(iva)]?.test(iva);
/** Numero de IVA de otro Estado miembro. */
const esIvaDeOtroEstado = (iva) => esIvaValido(iva) && prefijoDe(iva) !== 'ES';

/** Si el IVA de la importacion queda exento por entrega a otro Estado miembro. */
const conEntregaExenta = (declaration) => REGIMENES.has(regimenDelExpediente(declaration).slice(0, 2));

/**
 * Referencias fiscales y destino de un 42 o 63; null con otro regimen.
 * Lo que falte o no cuadre se anota en `faltan`. El FR1 tiene que ser el del
 * propio importador (AEAT, error 14009, visto en PRE el 29/12/2026).
 *
 * @param {object} declaration
 * @param {string[]} faltan
 * @param {string|null} [idImportador] EORI o NIF del importador, con su pais
 * @returns {{ paisDestino: string|null, region: string|null, cabecera: object[], cliente: string }|null}
 */
function entregaExentaDe(declaration, faltan, idImportador = null) {
  if (!conEntregaExenta(declaration)) return null;
  const solicitado = regimenDelExpediente(declaration).slice(0, 2);
  const datos = declaration.datosRegimen || {};
  const importador = limpiarIva(datos.ivaImportador);
  const representante = limpiarIva(datos.ivaRepresentanteFiscal);
  const cliente = limpiarIva(datos.ivaCliente);
  const paisDestino = String(datos.paisDestino || '').trim().toUpperCase();

  if (!importador && !representante) faltan.push(`número de IVA español del importador (FR1) o de su representante fiscal (FR3): lo exige el régimen ${solicitado}`);
  if (importador && representante) faltan.push('un solo número de IVA español: el del importador (FR1) o el de su representante fiscal (FR3), no los dos');
  for (const [iva, quien] of [[importador, 'del importador (FR1)'], [representante, 'del representante fiscal (FR3)']]) {
    if (iva && !FORMATOS.ES.test(iva)) faltan.push(`número de IVA ${quien} español, con el prefijo ES: ${iva} no lo es`);
  }
  if (FORMATOS.ES.test(importador) && String(idImportador || '').startsWith('ES') && importador !== limpiarIva(idImportador)) {
    faltan.push(`número de IVA del importador (FR1): ${importador} no es el del importador del expediente (${idImportador}); si es de su representante fiscal, va como FR3`);
  }
  if (!ESTADOS_DE_DESTINO.includes(paisDestino)) faltan.push(`país de destino en otro Estado miembro: con el régimen ${solicitado} la mercancía no se queda en España`);
  const regiones = REGIONES_DE_DESTINO[paisDestino];
  const region = String(datos.regionDestino || '').trim().toUpperCase();
  if (regiones && !Object.hasOwn(regiones, region)) faltan.push(`región de destino en ${paisDestino}: la AEAT la exige para ese país`);
  return {
    paisDestino: paisDestino || null,
    region: regiones && region ? region : null,
    cabecera: [importador && { rol: 'FR1', iva: importador }, !importador && representante && { rol: 'FR3', iva: representante }].filter(Boolean),
    cliente
  };
}

/** FR2 de la partida: el cliente propio o, si no tiene, el del expediente. */
function clienteDeLaPartida(entrega, good, n, faltan) {
  if (!entrega) return [];
  const iva = limpiarIva(good.ivaCliente) || entrega.cliente;
  if (!iva) faltan.push(`número de IVA del cliente en el otro Estado miembro (FR2) de la partida ${n}`);
  else if (!esIvaDeOtroEstado(iva)) faltan.push(`número de IVA del cliente (FR2) de la partida ${n}: ${iva} no es de otro Estado miembro o no tiene el formato de su país`);
  return iva ? [{ rol: 'FR2', iva }] : [];
}

module.exports = { entregaExentaDe, clienteDeLaPartida, conEntregaExenta, limpiarIva, esIvaValido, esIvaDeOtroEstado, ESTADOS_DE_DESTINO, REGIONES_DE_DESTINO };
