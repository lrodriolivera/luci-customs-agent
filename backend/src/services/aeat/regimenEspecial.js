/**
 * Regimenes especiales y precedentes en el H1: autorizacion, documentos 7016 y
 * 7017, aduana de supervision y declaracion anterior.
 *
 * Fuentes: AEAT, «Informacion complementaria H1 RR.EE.» v1.4 (separatas 1 a 10)
 * e «Informacion complementaria H1» v3.26 (documentos previos); tablas H1RE44,
 * H1RE51, H1RE53, H1RREE y H1RREEOB. Comprobado en la AEAT de pruebas el
 * 28/12/2026:
 *  - 53.00 con autorizacion simplificada: MRN 26ES002801I01D10R3, y su despacho
 *    a consumo 40.53 contra ese MRN: 26ES002801I01D11R2.
 *  - 61.21 con 7017 ESOPOI: 26ES002801I01D0LR8.
 *  - 51.00: pasa todas las validaciones salvo la garantia, que ha de cubrir la
 *    deuda potencial de regimenes especiales.
 */
const { regimenDelExpediente, conSupervision } = require('../../config/regimenesH1');
const { siglaDe } = require('./reglasDelRegimen');

// Exportacion previa: la mercancia vuelve por un recinto y la sumaria sigue siendo el documento previo.
const PRECEDENTES_DE_EXPORTACION = new Set(['10', '11', '21', '22', '23', '31']);
const PRECEDENTES_CON_FECHA = new Set(['51', '53']);
// Tipo de Authorisation (H1RREEOB) y, en Canarias, documento de la autorizacion fiscal.
const AUTORIZACION = { 46: ['C019', '1508'], 48: ['C019', '1508'], 51: ['C601', '1507'], 53: ['C516', '1509'] };
const CLASES_DE_PREVIO = Object.freeze(['DUA', 'DVD', 'IDA', 'RUN', 'TRS']);
const TIPOS_DESTINO_FINAL = Object.freeze(['N990', 'C990', 'D019']);
const MODOS_AUTORIZACION = Object.freeze(['simplificada', 'simplificadaFiscal', 'numero']);
const UNIDADES = Object.freeze(['KGM', 'NAR']);
const AUTORIZACION_SIMPLIFICADA = { codigo: '00100', texto: 'AUTORIZACION SIMPLIFICADA' };
const MRN = /^\d{2}[A-Z]{2}[A-Z0-9]{14}$/;

const limpio = (v) => String(v || '').toUpperCase().replace(/\s/g, '');

/**
 * Autorizacion elegida: el numero o, en el periodo transitorio (H1RREE, vigente),
 * las siglas de la simplificada (I, o L si es fiscal canaria).
 */
function autorizacionElegida({ modo, numero, sigla, para }, faltan) {
  if (modo === 'simplificada') return `ES${sigla}I`;
  if (modo === 'simplificadaFiscal') return `ES${sigla}L`;
  const valor = limpio(numero);
  if (modo !== 'numero' || !valor) {
    faltan.push(`autorización ${para}: la simplificada o el número de la concedida`);
    return null;
  }
  if (valor.slice(2, 5) !== sigla) {
    faltan.push(`número de autorización ${para} con la sigla ${sigla} tras el país (p. ej. ES${sigla}0…): ${valor} no la tiene`);
    return null;
  }
  return valor;
}

/** Destino final (44): solo con autorizacion concedida, de decisiones (EUS) o del censo espanol (ESDE, ESDS). */
function destinoFinal(datos, faltan) {
  const numero = limpio(datos.autorizacionNumero);
  if (!numero) return null;
  const tipo = limpio(datos.tipoDestinoFinal);
  if (!TIPOS_DESTINO_FINAL.includes(tipo)) faltan.push('tipo de destino final: N990, C990 (buques y plataformas) o D019 (antidumping)');
  if (/^ESD[ES]/.test(numero)) return { numero, simplificada: numero.startsWith('ESDS'), autorizaciones: [], informacion: [{ codigo: `A${tipo}`, texto: numero }] };
  if (numero.slice(2, 5) === 'EUS') return { numero, autorizaciones: [{ tipo, referencia: numero }], informacion: [] };
  faltan.push(`número de autorización de destino final que empiece por ESDE, ESDS o el país y EUS: ${numero} no es de ninguna`);
  return null;
}

function vinculacion(regimen, datos, faltan) {
  const solicitado = regimen.slice(0, 2);
  if (solicitado === '44') return destinoFinal(datos, faltan);
  const sigla = siglaDe(regimen, 'vincula');
  if (!sigla) return null;
  const numero = autorizacionElegida({ modo: datos.autorizacionModo, numero: datos.autorizacionNumero, sigla, para: `del régimen ${solicitado}` }, faltan);
  if (!numero) return null;
  const simplificada = datos.autorizacionModo !== 'numero';
  if (simplificada && siglaDe(regimen, 'desvincula')) faltan.push(`número de la autorización concedida: con el ${regimen} no vale la simplificada, porque también se ultima otro régimen`);
  const [tipo, documentoFiscal] = AUTORIZACION[solicitado];
  const fiscal = numero.startsWith(`ES${sigla}F`);
  return {
    numero, simplificada,
    autorizaciones: simplificada || fiscal ? [] : [{ tipo, referencia: numero }],
    documentos: fiscal ? [{ tipo: documentoFiscal, referencia: numero }] : [],
    informacion: [],
    conReferencia: solicitado !== '53'
  };
}

function ultimacion(regimen, datos, faltan) {
  const sigla = siglaDe(regimen, 'desvincula');
  if (!sigla) return null;
  const numero = autorizacionElegida({ modo: datos.ultimacionModo, numero: datos.ultimacionNumero, sigla, para: `del régimen que se ultima (${sigla})` }, faltan);
  if (!numero) return null;
  // 51.11: no se vincula nada, pero al pedir un 51 hay que declarar la autorizacion concedida (error 20725).
  const deLoSolicitado = AUTORIZACION[regimen.slice(0, 2)];
  const sinVinculo = Boolean(deLoSolicitado) && !siglaDe(regimen, 'vincula');
  if (sinVinculo && datos.ultimacionModo !== 'numero') faltan.push(`número de la autorización concedida: el régimen ${regimen} no admite la simplificada`);
  return { numero, conReferencia: sigla !== 'TEA', autorizaciones: sinVinculo ? [{ tipo: deLoSolicitado[0], referencia: numero }] : [] };
}

/**
 * Lo que el regimen aporta a toda la declaracion.
 *
 * @returns {{ regimen: string, aduanaSupervision: string|null, autorizaciones: object[], informacion: object[], vincula: object|null, ultima: object|null, datos: object }}
 */
function regimenEspecialDe(declaration, { aduanaDespacho, titular }, faltan) {
  const regimen = regimenDelExpediente(declaration);
  const datos = declaration?.datosRegimen || {};
  const vincula = vinculacion(regimen, datos, faltan);
  const ultima = ultimacion(regimen, datos, faltan);
  return {
    regimen, datos, vincula, ultima,
    aduanaSupervision: conSupervision(regimen) ? limpio(datos.aduanaSupervision) || aduanaDespacho : null,
    autorizaciones: [...(vincula?.autorizaciones || []), ...(ultima?.autorizaciones || [])].map((a) => ({ ...a, titular })),
    informacion: vincula?.simplificada ? [AUTORIZACION_SIMPLIFICADA] : []
  };
}

/** Cantidad que entra o sale del regimen, en la unidad de la autorizacion. */
function cantidadControlada(especial, good, n, faltan) {
  if (especial.datos.unidadRegimen !== 'NAR') return { unidad: 'KGM', cantidad: good.netWeight };
  if (!(good.supplementaryUnits > 0)) faltan.push(`número de unidades de la partida ${n}: la autorización se controla por unidades`);
  return { unidad: 'NAR', cantidad: good.supplementaryUnits };
}

/** Documentos 7016 y 7017 (y el de la autorizacion fiscal) de una partida. */
function documentosDelRegimen(especial, good, n, faltan) {
  const { vincula, ultima } = especial;
  if (!vincula && !ultima) return [];
  const medida = cantidadControlada(especial, good, n, faltan);
  const documento = (tipo, { numero, conReferencia }) => {
    const referencia = String(good.regimen?.referenciaMercancia || '').trim();
    if (conReferencia && !referencia) faltan.push(`referencia de la mercancía de la partida ${n}: la usa la aduana para llevar las existencias del régimen`);
    return { tipo, referencia: `${numero}:${conReferencia ? referencia : ''}`, ...medida };
  };
  return [
    ...(vincula?.documentos || []),
    ...(vincula ? [documento('7016', vincula)] : []),
    ...(ultima ? [documento('7017', ultima)] : [])
  ];
}

/** Si la mercancia viene de un regimen que se declara con su MRN en vez de con la sumaria. */
const vieneDeOtroRegimen = (regimen) => regimen.slice(2, 4) !== '00' && !PRECEDENTES_DE_EXPORTACION.has(regimen.slice(2, 4));

/** Documento previo NMRN con la declaracion del regimen precedente (errores 21104, 21121, 21155 y 21166). */
function documentoDelPrecedente(especial, good, n, faltan) {
  const precedente = especial.regimen.slice(2, 4);
  const { datos } = especial;
  const clase = CLASES_DE_PREVIO.includes(datos.previoClase) ? datos.previoClase : precedente === '71' ? 'DVD' : 'DUA';
  const mrn = limpio(good.regimen?.previoMrn) || limpio(datos.previoMrn);
  if (!MRN.test(mrn)) { faltan.push(`MRN de la declaración del régimen precedente ${precedente} de la partida ${n} (18 caracteres)`); return []; }
  const conFecha = clase === 'DUA' && PRECEDENTES_CON_FECHA.has(precedente);
  const fecha = String(datos.previoFechaFin || '').replace(/\D/g, '');
  if (conFecha && fecha.length !== 8) { faltan.push(`fecha en que termina el plazo del régimen precedente ${precedente}`); return []; }
  return [{
    tipo: 'NMRN', referencia: `${clase}${mrn}${conFecha ? fecha : ''}`, unidad: 'KGMG', cantidad: good.grossWeight,
    partida: Number(good.regimen?.previoPartida) || n
  }];
}

/** MRN de la exportacion de una mercancia que retorna, si se conoce: acompana a la sumaria. Solo con el 61 y el 63 (error 21378). */
function exportacionPrevia(especial, good, n) {
  const mrn = limpio(good.regimen?.previoMrn) || limpio(especial.datos.previoMrn);
  if (!['61', '63'].includes(especial.regimen.slice(0, 2)) || !PRECEDENTES_DE_EXPORTACION.has(especial.regimen.slice(2, 4)) || !MRN.test(mrn)) return [];
  return [{ tipo: 'NMRN', referencia: `DUE${mrn}`, partida: Number(good.regimen?.previoPartida) || n }];
}

module.exports = {
  regimenEspecialDe, documentosDelRegimen, documentoDelPrecedente, exportacionPrevia, vieneDeOtroRegimen,
  CLASES_DE_PREVIO, TIPOS_DESTINO_FINAL, MODOS_AUTORIZACION, UNIDADES, MRN
};
