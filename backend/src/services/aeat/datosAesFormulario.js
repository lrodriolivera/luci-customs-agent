/**
 * Datos del AES que la agente completa en la ficha del expediente: aduanas,
 * ubicacion, contenedores y precintos, transporte interior, ruta y EORI del
 * transportista y del expedidor. Valida el formato; lo que falta lo dice
 * `aesData` al presentar.
 */
const { CODIGOS_IIEE_AES } = require('../../config/impuestosEspecialesAes');

const MODOS = new Set(['1', '2', '3', '4', '5', '7', '8', '9']); // CSRDA018
// ES_ctypes_v514.xsd de la AEAT (CC515C): TransportEquipment maxOccurs="9999".
const MAX_CONTENEDORES = 9999;

// Naturaleza de la transaccion que la AEAT admite con un particular: 2X o 99.
const NATURALEZAS_PARTICULAR = ['99', '21', '22', '23'];

const limpio = (v) => String(v ?? '').trim().toUpperCase();
const lista = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[\s,;]+/)).map(limpio).filter(Boolean);

/** @returns {{ aes: object, errores: string[] }} */
function normalizarAes(entrada = {}) {
  const errores = [];
  const aes = {
    inlandTransportMode: limpio(entrada.inlandTransportMode),
    inlandVehicleId: limpio(entrada.inlandVehicleId).replace(/\s+/g, ' '),
    inlandVehicleNationality: limpio(entrada.inlandVehicleNationality),
    routingCountries: lista(entrada.routingCountries),
    carrierEori: limpio(entrada.carrierEori).replace(/[\s.-]/g, ''),
    consignorEori: limpio(entrada.consignorEori).replace(/[\s.-]/g, ''),
    regimenIiee: limpio(entrada.regimenIiee),
    exportadorParticular: entrada.exportadorParticular === true,
    naturalezaTransaccion: entrada.exportadorParticular === true ? limpio(entrada.naturalezaTransaccion) || '99' : '',
    autorizacionDespacho: entrada.exportadorParticular === true ? limpio(entrada.autorizacionDespacho) : ''
  };
  if (aes.inlandTransportMode && !MODOS.has(aes.inlandTransportMode)) errores.push('El modo de transporte interior no es válido');
  if (aes.regimenIiee && !CODIGOS_IIEE_AES.includes(aes.regimenIiee)) errores.push(`El régimen adicional de impuestos especiales debe ser uno de estos: ${CODIGOS_IIEE_AES.join(', ')}`);
  if (aes.autorizacionDespacho && !['OCRE', 'OSRE'].includes(aes.autorizacionDespacho)) errores.push('La autorización de despacho por operación debe ser OCRE u OSRE');
  if (aes.naturalezaTransaccion && !NATURALEZAS_PARTICULAR.includes(aes.naturalezaTransaccion)) errores.push(`Con un exportador particular, la naturaleza de la transacción debe ser una de estas: ${NATURALEZAS_PARTICULAR.join(', ')}`);
  if (aes.inlandVehicleId.length > 35) errores.push('La identificación del medio de transporte interior admite 35 caracteres');
  if (aes.inlandVehicleNationality && !/^[A-Z]{2}$/.test(aes.inlandVehicleNationality)) errores.push('La nacionalidad del medio interior es un código de país de dos letras (p. ej. ES)');
  if (aes.routingCountries.some((p) => !/^[A-Z]{2}$/.test(p)) || aes.routingCountries.length > 99) errores.push('Los países de la ruta son códigos de dos letras separados por comas (p. ej. ES, MA, US)');
  [['carrierEori', 'transportista'], ['consignorEori', 'expedidor']].forEach(([campo, quien]) => {
    if (aes[campo] && !/^[A-Z]{2}[A-Z0-9]{1,15}$/.test(aes[campo])) errores.push(`El EORI del ${quien} empieza por el código del país (p. ej. ESB12345674)`);
  });
  return { aes, errores };
}

/**
 * Contenedores escritos en la ficha. Conserva tipo y peso de los que ya
 * estaban en el expediente (por numero).
 * @returns {{ containers: object[], errores: string[] }}
 */
function normalizarContenedores(entrada, actuales = []) {
  if (!Array.isArray(entrada) || entrada.length > MAX_CONTENEDORES) return { containers: [], errores: [`Los contenedores deben ser una lista (${MAX_CONTENEDORES} como máximo)`] };
  const errores = [];
  const containers = entrada.map((c) => {
    const number = limpio(c?.number).replace(/[\s-]/g, '');
    const precintos = String(c?.sealNumber ?? '').split(/[,;/\n]+/).map(limpio).filter(Boolean);
    const goodsItems = [...new Set(lista(c?.goodsItems).map(Number))];
    if (number && !/^[A-Z0-9]{1,17}$/.test(number)) errores.push(`El número de contenedor «${number}» no es válido`);
    if (precintos.some((p) => p.length > 20)) errores.push('Cada precinto admite hasta 20 caracteres; sepáralos con comas');
    if (goodsItems.some((n) => !Number.isInteger(n) || n < 1)) errores.push('Las partidas de cada contenedor son números separados por comas (p. ej. 1, 2)');
    const previo = actuales.find((a) => limpio(a.number) === number && number) || {};
    return {
      ...(previo.type ? { type: previo.type } : {}), ...(previo.grossWeight ? { grossWeight: previo.grossWeight } : {}),
      ...(number ? { number } : {}), sealNumber: precintos.join(', '), goodsItems
    };
  }).filter((c) => c.number || c.sealNumber);
  return { containers, errores };
}

module.exports = { normalizarAes, normalizarContenedores };
