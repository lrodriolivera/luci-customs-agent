/** Respuesta del servicio DVDH2V1, con la misma forma que la del H1 (ver h1CauResponse.js). */
const { DOMParser } = require('@xmldom/xmldom');
const { CIRCUITOS } = require('./h1CauResponse');

// CodigoOperacion: 0 y 3 son DVD admitido; 1 y 2, predeclaracion pendiente de que se active la sumaria.
const OPERACIONES = Object.freeze({
  0: 'Vinculación admitida (DVD)', 1: 'Predeclaración registrada: se activará con la sumaria', 2: 'Predeclaración modificada', 3: 'Vinculación admitida (DVD)'
});
const PREDECLARACIONES = new Set(['1', '2']);

const todos = (nodo, nombre) => Array.from(nodo?.getElementsByTagNameNS?.('*', nombre) || []);
const texto = (nodo, nombre) => todos(nodo, nombre)[0]?.textContent?.trim() || null;
const numero = (nodo, nombre) => { const v = texto(nodo, nombre); return v === null || Number.isNaN(Number(v)) ? null : Number(v); };
/** «20261228» y «234942» -> «2026-12-28T23:49:42», sin zona, como las fechas del H1. */
const fechaDe = (dia, hora = '000000') => (/^\d{8}$/.test(dia || '')
  ? `${dia.slice(0, 4)}-${dia.slice(4, 6)}-${dia.slice(6)}T${(hora || '000000').replace(/(\d\d)(\d\d)(\d\d)/, '$1:$2:$3')}` : null);

function erroresDe(salida) {
  return todos(salida, 'Error').map((e) => ({
    codigo: texto(e, 'CodigoError'), motivo: texto(e, 'DescripcionError'), puntero: texto(e, 'EtiquetaConError'),
    valor: texto(e, 'ValorErroneo'), partida: texto(e, 'NumeroOrdenPartidaConError')
  }));
}

function admitida(respuesta, base) {
  const operacion = texto(respuesta, 'CodigoOperacion');
  const circuito = PREDECLARACIONES.has(operacion) ? null : texto(respuesta, 'Circuito');
  const levante = fechaDe(texto(respuesta, 'FechaLevante'), texto(respuesta, 'HoraLevante'));
  return {
    ...base, success: true, tipo: 'admitida', mrn: texto(respuesta, 'MRN'), csv: texto(respuesta, 'CSV_DeclaracionElectronica'),
    operacionRegistrada: operacion, operacionRegistradaTexto: OPERACIONES[operacion] || null, estado: OPERACIONES[operacion] || 'Admitida',
    fechaAdmision: fechaDe(texto(respuesta, 'FechaAdmision'), texto(respuesta, 'HoraAdmision')) || fechaDe(texto(respuesta, 'FechaPresentacion'), texto(respuesta, 'HoraPresentacion')),
    circuito, channel: CIRCUITOS[circuito] || null,
    // En deposito no se paga nada: la deuda queda en suspenso y solo se garantiza.
    liquidacion: {
      totalAPagar: 0, totalAGarantizar: numero(respuesta, 'TotalAgarantizar'),
      partidas: todos(respuesta, 'Partida').map((p) => ({
        numero: numero(p, 'ED_1_6_NumeroPartida'), preferencia: null, tributos: [],
        aGarantizar: numero(p, 'CBimporteAGarantizarCalculado'), arancel: numero(p, 'CBimporteArancelCalculado'), iva: numero(p, 'CBimporteIVACalculado')
      }))
    },
    levante: levante ? { fecha: levante, csv: texto(respuesta, 'CSV_Levante') } : null
  };
}

function interpretarRespuestaH2(xml) {
  const cuerpo = typeof xml === 'string' ? xml : '';
  const base = {
    success: false, servicio: 'DVDH2V1', tipo: 'desconocida', mrn: null, lrn: null, csv: null, channel: null, circuito: null,
    liquidacion: null, certificados: null, errores: [], error: null, rawResponse: cuerpo
  };
  if (!cuerpo.trim()) return { ...base, error: 'La AEAT respondió sin contenido' };
  const fallos = [];
  const documento = new DOMParser({ errorHandler: { warning: () => {}, error: (m) => fallos.push(m), fatalError: (m) => fallos.push(m) } }).parseFromString(cuerpo, 'text/xml');
  if (!documento?.documentElement || fallos.length > 0) return { ...base, error: 'La respuesta de la AEAT no es un XML válido' };

  const [fault] = todos(documento, 'Fault');
  if (fault) {
    return { ...base, tipo: 'fault', reintentable: /Server/i.test(texto(fault, 'faultcode') || ''), error: texto(fault, 'faultstring') || 'La AEAT devolvió un fallo sin descripción' };
  }
  const [salida] = todos(documento, 'DVDH2V1Sal');
  const [respuesta] = todos(salida, 'Respuesta');
  if (!respuesta) return { ...base, error: 'La respuesta no es del servicio DVDH2V1' };
  const conLrn = { ...base, lrn: texto(respuesta, 'ED_2_5_NRL') };
  if (texto(respuesta, 'CodigoRespuesta') === 'A') return admitida(respuesta, conLrn);
  const errores = erroresDe(salida);
  const frases = errores.map((e) => [e.motivo, e.partida && `partida ${e.partida}`, e.puntero && `(${e.puntero})`].filter(Boolean).join(' '));
  return { ...conLrn, tipo: 'error_funcional', errores, error: frases.filter(Boolean).join(' | ') || 'La AEAT rechazó la declaración sin indicar el motivo' };
}

module.exports = { interpretarRespuestaH2 };
