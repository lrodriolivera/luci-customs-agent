/**
 * Que le falta a un transito para poder presentar el CC015C.
 *
 * Reglas de la guia de la AEAT «Servicios Web de Transito NCTS6» v1.21
 * (28/10/2026), mensaje CC015C:
 * https://sede.agenciatributaria.gob.es/static_files/Sede/Tema/Aduanas/adu_electronica/info/guias_tecnicas/Guia_Serv_Web_Transi_NCTS5V115.pdf
 *
 * `faltan` impide el envio; `avisos` son datos que dependen de algo que LUCI no
 * sabe, o que en preproduccion se cubren con los de prueba de la AEAT.
 */
const { matriculaIso6346 } = require('./documentos/datosTransporte');

const ADUANA = /^[A-Z]{2}[A-Z0-9]{6}$/;
const EORI = /^[A-Z]{2}(?=[A-Z0-9]*\d)[A-Z0-9]{1,15}$/;
const UBICACION = /^[A-Z0-9]{10}$/;
const CONTENEDOR = /^[A-Z]{3}[UJZ]\d{7}$/;
const TIPO_BULTO = /^[A-Z0-9]{2}$/;
const MAX_DESCRIPCION = 512;
// Sin embalar: las marcas son opcionales.
const SIN_EMBALAR = ['NE', 'NF', 'NG'];
// Longitud del GRN por tipo de garantia; los tipos 5, 6, 8 y B no lo llevan.
const LONGITUD_GRN = { 0: 17, 1: 17, 2: 17, 3: 17, 4: 24 };

const texto = (v) => String(v ?? '').trim();
const vacio = (v) => v === undefined || v === null || v === '';

function _partida(item, i) {
  const donde = `Partida ${item.itemNumber || i + 1}`;
  const faltan = [];
  const descripcion = texto(item.description);
  if (!descripcion) faltan.push(`${donde}: descripcion de la mercancia requerida`);
  else if (descripcion.length > MAX_DESCRIPCION) {
    faltan.push(`${donde}: la descripción tiene ${descripcion.length} caracteres y el máximo es ${MAX_DESCRIPCION}; acórtela`);
  }
  if (!texto(item.taricCode)) faltan.push(`${donde}: codigo TARIC requerido`);
  const bruto = Number(item.grossWeight);
  const neto = Number(item.netWeight);
  if (!(bruto > 0)) faltan.push(`${donde}: peso bruto debe ser mayor que 0`);
  if (!(neto > 0)) faltan.push(`${donde}: peso neto requerido`);
  else if (bruto > 0 && neto > bruto) faltan.push(`${donde}: el peso neto no puede ser mayor que el bruto`);

  const bultos = item.packages || {};
  const clase = texto(bultos.packageType).toUpperCase();
  if (vacio(bultos.count) || !(Number(bultos.count) >= 0)) faltan.push(`${donde}: número de bultos requerido`);
  if (!TIPO_BULTO.test(clase)) faltan.push(`${donde}: clase de bulto requerida (código de 2 letras)`);
  else if (!SIN_EMBALAR.includes(clase) && !texto(bultos.marks)) {
    faltan.push(`${donde}: marcas de los bultos requeridas (si no llevan, escriba «S/M»)`);
  }
  return faltan;
}

function _garantia(transit, isPRE) {
  const faltan = [];
  const avisos = [];
  const { type, grn, amount } = transit.guarantee || {};
  if (!type) {
    if (transit.transitType === 'T1') faltan.push('Garantia requerida para transito T1');
    return { faltan, avisos };
  }
  const longitud = LONGITUD_GRN[type];
  if (!longitud) return { faltan, avisos };
  const limpio = texto(grn);
  if (!limpio && isPRE) avisos.push('Sin GRN: en preproducción se enviará la garantía de pruebas de la AEAT');
  else if (!limpio) faltan.push('Número de referencia de la garantía (GRN) requerido');
  else if (limpio.length !== longitud) faltan.push(`El GRN de una garantía de tipo ${type} tiene ${longitud} caracteres y este tiene ${limpio.length}`);
  if (!(Number(amount) > 0)) faltan.push('Importe a cubrir por la garantía requerido (derechos y demás gravámenes de importación)');
  return { faltan, avisos };
}

function _equipo(transit) {
  const contenedores = (transit.transport?.containers || []).filter(c => texto(c.number));
  const precintos = (transit.transport?.seals || []).map(s => texto(s.number)).filter(Boolean);
  const faltan = contenedores.filter(c => !CONTENEDOR.test(c.number))
    .map(c => `El contenedor «${c.number}» no es válido: son 4 letras y 7 cifras`);
  const avisos = contenedores.filter(c => CONTENEDOR.test(c.number) && !matriculaIso6346(c.number)?.digitoCorrecto)
    .map(c => `El dígito de control del contenedor ${c.number} no cuadra: compruébelo en el documento de transporte`);
  if (new Set(precintos).size !== precintos.length) faltan.push('Hay precintos repetidos');
  if (precintos.some(p => p.length > 20)) faltan.push('Un precinto tiene como máximo 20 caracteres');
  if (contenedores.length > 1 && precintos.length) faltan.push('Con varios contenedores hay que saber qué precinto lleva cada uno: presente un tránsito por contenedor');
  return { faltan, avisos };
}

function revisarTransito(transit, { isPRE = process.env.AEAT_ENVIRONMENT !== 'production' } = {}) {
  const faltan = [];
  const avisos = [];
  const aduana = (codigo, nombre) => {
    if (!texto(codigo)) faltan.push(`Aduana de ${nombre} requerida`);
    else if (!ADUANA.test(texto(codigo))) faltan.push(`Aduana de ${nombre} «${codigo}» no válida: son 8 caracteres, país (2) y código (6), p. ej. ES002801`);
  };

  if (!transit.transitType) faltan.push('Tipo de transito requerido');
  aduana(transit.departureOffice?.code, 'partida');
  aduana(transit.destinationOffice?.code, 'destino');
  (transit.transitOffices || []).forEach(o => aduana(o.code, 'paso'));

  const eori = texto(transit.principal?.eori);
  if (!eori) faltan.push('EORI del principal obligado requerido');
  else if (!EORI.test(eori)) faltan.push(`EORI del principal obligado «${eori}» no válido: país (2 letras) y hasta 15 caracteres, p. ej. ESB12345674`);
  if (!transit.transport?.mode) faltan.push('Modo de transporte requerido');

  const garantia = _garantia(transit, isPRE);
  const equipo = _equipo(transit);
  faltan.push(...garantia.faltan, ...equipo.faltan);
  avisos.push(...garantia.avisos, ...equipo.avisos);

  const ubicacion = texto(transit.locationAuthorisationNumber);
  if (ubicacion && !UBICACION.test(ubicacion)) faltan.push('La ubicación de la mercancía tiene 10 caracteres: recinto (4) y ubicación (6)');
  else if (!ubicacion && isPRE) avisos.push('Sin ubicación de la mercancía: en preproducción se enviará la de pruebas de la AEAT');
  else if (!ubicacion && transit.additionalDeclarationType !== 'D') faltan.push('Ubicación de la mercancía en la aduana de partida requerida');

  const ciudad = texto(transit.principal?.address?.city);
  if (!texto(transit.placeOfLoading?.location)) {
    if (ciudad) avisos.push(`Sin lugar de carga: se declarará la ciudad del principal obligado (${ciudad})`);
    else if (isPRE) avisos.push('Sin lugar de carga: en preproducción se enviará «Valencia», que es un valor de prueba');
    else faltan.push('Lugar de carga de la mercancía requerido');
  }

  if (!transit.goodsItems?.length) faltan.push('Debe incluir al menos una mercancia');
  (transit.goodsItems || []).forEach((item, i) => {
    faltan.push(..._partida(item, i));
    if (transit.transitType !== 'T2' && !item.previousDocuments?.some(d => texto(d.type) && texto(d.reference))) {
      avisos.push(`Partida ${item.itemNumber || i + 1}: sin documento previo; la AEAT lo exige si la ubicación obliga a datar la sumaria`);
    }
  });
  if (!texto(transit.consigneeEORI) && !texto(transit.consigneeName)) avisos.push('Sin destinatario: se declarará al principal obligado como destinatario');

  return { faltan, avisos };
}

module.exports = { revisarTransito };
