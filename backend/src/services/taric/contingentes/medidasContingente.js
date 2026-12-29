/**
 * Lectura de los contingentes y derechos adicionales del TARIC en los ficheros
 * mensuales de la Comision Europea («Duties Import 01-99», «Measure exclusions»
 * y «Measure conditions»). Solo calculo puro.
 */
const { fechaOrdenable, hoyOrdenable, prefijoDe } = require('../controles/medidasControl');

const CONTINGENTES = new Set(['122', '123', '143', '146', '147']);
const ADICIONALES = new Set(['695', '696']);
const TERCEROS_PAISES = '103';
// Derechos antidumping y antisubvencion (551-555): se liquidan con o sin codigo adicional.
const DEFENSA = new Set(['551', '552', '553', '554', '555']);
// Medidas que solo interesan aqui si llevan codigo adicional (casilla 33): ver `codigosAdicionales/exigencia.js`.
const SOLO_CON_CODIGO = new Set(['105', '415', '464', '465', '474', '475', '566', '707', '714', '762']);
const TIPOS = new Set([...CONTINGENTES, ...ADICIONALES, TERCEROS_PAISES, ...DEFENSA, ...SOLO_CON_CODIGO]);
// Acciones de una condicion: la medida se aplica (27) o no se aplica (07, 08).
const SE_APLICA = new Set(['01', '27']);
const NO_SE_APLICA = new Set(['07', '08']);

const texto = (v) => (v != null ? String(v).trim() : '');

/** Lector de una hoja por el nombre de sus columnas; falla si falta alguna. */
function lector(filas, columnas, fichero) {
  const cabecera = (filas[0] || []).map(texto);
  const indices = Object.fromEntries(Object.entries(columnas).map(([k, nombre]) => [k, cabecera.indexOf(nombre)]));
  const faltan = Object.keys(columnas).filter((k) => indices[k] < 0);
  if (faltan.length > 0) throw new Error(`El fichero ${fichero} no tiene las columnas esperadas: ${faltan.map((k) => columnas[k]).join(', ')}`);
  return (fila) => Object.fromEntries(Object.entries(indices).map(([k, i]) => [k, texto(fila[i])]));
}

const CLAVE = { codigo: 'Goods code', codigoAdicional: 'Add code', orden: 'Order No.', origen: 'Origin code', tipo: 'Meas. type code' };
const claveDe = (m) => [m.codigo, m.codigoAdicional, m.orden, m.origen, m.tipo].join('|');

/** «10.000 %» -> 10; cualquier otra forma -> null. */
function porcentajeDe(derecho) {
  const m = /^(\d+(?:\.\d+)?)\s*%$/.exec(texto(derecho));
  return m ? Number(m[1]) : null;
}

/** { clave de medida: [paises excluidos] }. El numero de orden forma parte de la clave. */
function leerExclusionesDeContingente(filas) {
  const leer = lector(filas, { ...CLAVE, pais: 'Excluded country' }, 'de exclusiones');
  const exclusiones = {};
  for (const fila of filas.slice(1)) {
    const f = leer(fila);
    if (!TIPOS.has(f.tipo) || !f.pais) continue;
    (exclusiones[claveDe(f)] = exclusiones[claveDe(f)] || []).push(f.pais);
  }
  return exclusiones;
}

/**
 * { clave de medida: [{ grupo, codigos }] } con los certificados sin los que el
 * contingente no se aplica (p. ej. E024 en los hibridos de China). Un grupo que
 * tambien se cumple sin certificado, o por cantidad, no exige nada.
 */
function leerCertificadosDeContingente(filas) {
  const leer = lector(filas, { ...CLAVE, grupo: 'Meas. cond', certificado: 'Certificate', cantidad: 'Cond. amount', accion: 'Meas. action' }, 'de condiciones');
  const medidas = {};
  for (const fila of filas.slice(1)) {
    const f = leer(fila);
    if (!CONTINGENTES.has(f.tipo)) continue;
    const grupos = (medidas[claveDe(f)] = medidas[claveDe(f)] || {});
    const g = (grupos[f.grupo] = grupos[f.grupo] || { codigos: new Set(), sinElNoSeAplica: false, hayOtraVia: false });
    if (f.certificado && SE_APLICA.has(f.accion)) g.codigos.add(f.certificado);
    else if (!f.certificado && !f.cantidad && NO_SE_APLICA.has(f.accion)) g.sinElNoSeAplica = true;
    else if (!f.certificado && SE_APLICA.has(f.accion)) g.hayOtraVia = true;
  }
  return Object.fromEntries(Object.entries(medidas).map(([clave, grupos]) => [clave, Object.entries(grupos)
    .filter(([, g]) => g.codigos.size > 0 && g.sinElNoSeAplica && !g.hayOtraVia)
    .map(([grupo, g]) => ({ grupo, codigos: [...g.codigos].sort() }))]).filter(([, exigidos]) => exigidos.length > 0));
}

/** Medidas vigentes o futuras, con sus exclusiones y certificados. */
function leerMedidasContingente(filas, { fecha = new Date(), exclusiones = {}, certificados = {} } = {}) {
  const leer = lector(filas, { ...CLAVE, desde: 'Start date', hasta: 'End date', origenNombre: 'Origin', baseLegal: 'Legal base', derecho: 'Duty' }, 'de derechos');
  const hoy = hoyOrdenable(fecha);
  return filas.slice(1).map(leer)
    .filter((f) => TIPOS.has(f.tipo) && (!CONTINGENTES.has(f.tipo) || f.orden) && (!SOLO_CON_CODIGO.has(f.tipo) || f.codigoAdicional))
    .map((f) => ({
      ...f, desde: fechaOrdenable(f.desde), hasta: fechaOrdenable(f.hasta), prefijo: prefijoDe(f.codigo), porcentaje: porcentajeDe(f.derecho),
      excluidos: exclusiones[claveDe(f)] || [], certificados: certificados[claveDe(f)] || []
    }))
    .filter((m) => !m.hasta || m.hasta >= hoy);
}

module.exports = {
  CONTINGENTES, ADICIONALES, TERCEROS_PAISES, DEFENSA, porcentajeDe,
  leerMedidasContingente, leerExclusionesDeContingente, leerCertificadosDeContingente
};
