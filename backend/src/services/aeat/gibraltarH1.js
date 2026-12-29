/**
 * Importaciones del Acuerdo UE-Reino Unido sobre Gibraltar en el H1.
 *
 * - «Hacia» (adicionales 5GI, 5GP, 5GT, 5GA y 5GD): mercancia no comunitaria con
 *   destino Gibraltar. Solo deuda aduanera, sin IVA ni impuestos especiales. Es
 *   el unico caso en que el 71 va en el H1 y no en el H2.
 * - «Desde»: mercancia expedida en Gibraltar que se importa en la Union.
 *
 * Fuentes: AEAT, «Informacion complementaria H1» v3.26, separata 39, y «Reglas y
 * Condiciones» v4.10 (ESRGI0001 a ESRGI0028); tablas TRGIESAP y EXUBIGIB.
 * Admitidos por la AEAT de pruebas el 28/12/2026: 40.00/5GI 26ES001167I000KWR3 y
 * 71.00/5GA 26ES001167I000L1R3. El 51.00/5GP y el 53.00/5GT pasan todas las
 * validaciones salvo la garantia, que ha de cubrir esos regimenes.
 */
const { aduanas: ADUANAS, ubicaciones: UBICACIONES } = require('../../data/aeat/gibraltar.json');

const GIBRALTAR = 'GI';
const HACIA = Object.freeze({ '5GI': '40', '5GP': '51', '5GT': '53', '5GA': '71', '5GD': '71' });
// H1PREFE4: con preferencia 400 y expedicion en Gibraltar se exige el 1240.
const PREFERENCIA_UNION_ADUANERA = '400';
const LIBRE_PRACTICA = new Set(['01', '07', '40', '42']);
const PRECEDENTES_DE_RETORNO = new Set(['10', '21', '22', '23']);
const DOCUMENTOS_DE_RETORNO = Object.freeze(['1241', '1242', '1243']);
const TIPOS_DE_DEPOSITO = Object.freeze(['C517', 'C518', 'C519']);
const DEPOSITO_PRIVADO = 'C517';
const DEPOSITO_PUBLICO_I = 'C518';
// 9ZZZ: solo con los modos de transporte 5, 7 y 9 (error 21126); el 9 lleva la nacionalidad del buque.
const MODO_FRONTERA_SIN_SUMARIA = '9';
const MRN_CON_PARTIDA = /^\d{2}[A-Z]{2}[A-Z0-9]{14}(\d{5})?$/;
const CARBURANTE = /^27/;
const texto = (v) => String(v || '').trim();

const adicionalDe = (declaration) => texto(declaration?.additionalProcedure).toUpperCase();
const vaHaciaGibraltar = (declaration) => Object.hasOwn(HACIA, adicionalDe(declaration));

/** Ubicacion en Gibraltar elegida (ES00 + recinto + codigo, ESRGI0028), o null si se presenta en el recinto espanol. */
function ubicacionEnGibraltar(declaration) {
  const codigo = texto(declaration?.datosRegimen?.ubicacionGibraltar);
  return vaHaciaGibraltar(declaration) && Object.hasOwn(UBICACIONES, codigo) ? `ES00${codigo}` : null;
}

function comprobarAduana(sentido, aduana, faltan) {
  if (!aduana || ADUANAS[aduana]?.[sentido]) return;
  const validas = Object.entries(ADUANAS).filter(([, a]) => a[sentido]).map(([codigo, a]) => `${codigo} (${a.nombre})`);
  faltan.push(`aduana del acuerdo de Gibraltar: con ${sentido === 'hacia' ? 'destino' : 'expedición en'} Gibraltar la AEAT solo admite ${validas.join(', ')}, y la de este expediente es ${aduana}`);
}

function hacia({ declaration, regimen, aduana, forma, titular, grn }, faltan) {
  const adicional = adicionalDe(declaration);
  const datos = declaration.datosRegimen || {};
  const solicitado = regimen.slice(0, 2);
  comprobarAduana('hacia', aduana, faltan);
  if (HACIA[adicional] !== solicitado) faltan.push(`régimen ${HACIA[adicional]}: es el del adicional ${adicional}, y el declarado es el ${solicitado}`);
  const ubicacion = ubicacionEnGibraltar(declaration);
  const sinPrecedente = regimen.endsWith('00');
  if (!sinPrecedente && solicitado === '40' && !ubicacion) faltan.push('ubicación de la mercancía en Gibraltar: sale de un régimen aduanero allí');
  const entrada = texto(datos.fechaEntradaGibraltar).replace(/\D/g, '');
  if (ubicacion && sinPrecedente && entrada.length !== 8) faltan.push('fecha de entrada de la mercancía en Gibraltar');
  const excepcional = Boolean(ubicacion) && sinPrecedente && ['51', '53'].includes(solicitado);
  const motivo = texto(datos.motivoGibraltar);
  if (excepcional && !motivo) faltan.push('circunstancias excepcionales que justifican la entrada directa por el puerto de Gibraltar (documento 1249)');
  const deposito = adicional === '5GD' ? depositoDe(datos, { forma, titular }, faltan) : null;
  return {
    sentido: 'hacia', regimen, grn, deposito,
    esDeposito: solicitado === '71', enGibraltar: Boolean(ubicacion),
    paisExpedicion: !sinPrecedente && solicitado === '40' ? GIBRALTAR : null,
    modoFrontera: ubicacion ? MODO_FRONTERA_SIN_SUMARIA : null,
    previos: ubicacion && sinPrecedente ? [{ tipo: '9ZZZ', referencia: entrada }] : null,
    documentos: excepcional ? [{ tipo: '1249', referencia: motivo }] : [],
    autorizaciones: deposito ? [deposito] : []
  };
}

function depositoDe(datos, { forma, titular }, faltan) {
  const tipo = texto(datos.depositoTipo);
  const referencia = texto(datos.autorizacionNumero).toUpperCase();
  if (!TIPOS_DE_DEPOSITO.includes(tipo) || !referencia) {
    faltan.push('tipo y número de la autorización del depósito aduanero en Gibraltar (C517, C518 o C519): los exige el adicional 5GD');
    return null;
  }
  if (tipo === DEPOSITO_PRIVADO && forma === '3') faltan.push('representación directa: el depósito aduanero privado (C517) no admite la indirecta');
  return { tipo, referencia, titular };
}

function desde({ declaration, regimen, aduana }, faltan) {
  const datos = declaration.datosRegimen || {};
  const [solicitado, precedente] = [regimen.slice(0, 2), regimen.slice(2, 4)];
  comprobarAduana('desde', aduana, faltan);
  const retorno = PRECEDENTES_DE_RETORNO.has(precedente);
  const libre = precedente === '00' && LIBRE_PRACTICA.has(solicitado);
  const especial = precedente === '00' && ['44', '51', '53'].includes(solicitado);
  if (especial && solicitado !== '51') {
    faltan.push(`otro régimen: con expedición en Gibraltar el ${solicitado} exige el adicional 5GS, y la tabla de la AEAT todavía no lo admite con él`);
  } else if (especial && adicionalDe(declaration) !== '5GS') faltan.push('régimen adicional 5GS: es obligatorio en el 51 con expedición en Gibraltar');
  const tipo = retorno ? texto(datos.documentoGibraltar) : '1240';
  const conDocumento = retorno || libre || especial;
  const mrn = texto(datos.mrnGibraltar).toUpperCase();
  if (retorno && !DOCUMENTOS_DE_RETORNO.includes(tipo)) faltan.push('régimen del que viene la mercancía en Gibraltar (documento 1241, 1242 o 1243)');
  if (conDocumento && !MRN_CON_PARTIDA.test(mrn)) faltan.push('MRN del tránsito T2GI de Gibraltar (18 caracteres, o 23 con la partida)');
  return {
    sentido: 'desde', regimen, preferenciaFija: libre ? PREFERENCIA_UNION_ADUANERA : null,
    previos: null, documentos: conDocumento ? [{ tipo, referencia: mrn }] : [], autorizaciones: []
  };
}

/**
 * Lo que el acuerdo aporta a la declaracion, o null si no va a Gibraltar ni viene de alli.
 *
 * @param {{ declaration: object, regimen: string, aduana: string, paisExpedicion: string, forma: string, titular: string, grn: string }} datos
 */
function gibraltarDe(datos, faltan) {
  if (vaHaciaGibraltar(datos.declaration)) return hacia(datos, faltan);
  return datos.paisExpedicion === GIBRALTAR ? desde(datos, faltan) : null;
}

/** Con destino Gibraltar, preferencia 100 y sin contingentes (ESRGI0009 y ESRGI0010). */
function comprobarPreferencia(gibraltar, { preferencia, origen, contingente }, n, faltan) {
  if (gibraltar?.sentido !== 'hacia') return;
  if (contingente) faltan.push(`partida ${n} sin contingente: con destino Gibraltar no se admiten`);
  const deReinoUnido = gibraltar.regimen === '4000' && origen === 'GB' && preferencia.startsWith('3');
  if (preferencia !== '100' && !deReinoUnido) faltan.push(`preferencia 100 en la partida ${n}: con destino Gibraltar es la única que se admite, salvo la 3xx con origen Reino Unido y régimen 40`);
}

/** Documentos de la partida: los del acuerdo y, en el 71, la deuda y la masa neta. */
function documentosDeGibraltar(gibraltar, good, { n, arancel }, faltan) {
  if (!gibraltar) return [];
  if (!gibraltar.esDeposito) return gibraltar.documentos;
  if (gibraltar.enGibraltar && !CARBURANTE.test(String(good.taricCode || ''))) {
    faltan.push(`carburante (capítulo 27) en la partida ${n}: por el puerto de Gibraltar el depósito 71 solo admite carburante`);
  }
  // Con un deposito publico de tipo I la deuda es 0 (error 14426).
  const deuda = gibraltar.deposito?.tipo === DEPOSITO_PUBLICO_I ? 0 : arancel;
  if (deuda > 0 && !texto(gibraltar.grn)) faltan.push('número de garantía (GRN): el depósito en Gibraltar la exige porque hay deuda aduanera');
  return [
    ...gibraltar.documentos,
    { tipo: '7018', referencia: 'DEUDA ADUANERA', divisa: 'EUR', importe: deuda },
    { tipo: '7025', referencia: 'MASA NETA', unidad: 'KGM', cantidad: good.netWeight }
  ];
}

/** En el 71 no se declaran factura, valoracion ni tributos (errores 50505, 50540, 50208 y 50416). */
function partidaDeGibraltar(gibraltar, partida) {
  if (gibraltar?.sentido !== 'hacia') return partida;
  const regimen = { ...partida.regimen, adicionales: partida.regimen.adicionales.slice(0, 1) };
  if (!gibraltar.esDeposito) return { ...partida, regimen, tributos: partida.tributos.filter((t) => t.tipo.startsWith('A')) };
  const { importeFactura, valoracion, indicadoresValoracion, ...resto } = partida;
  return { ...resto, regimen, tributos: [] };
}

function envioDeGibraltar(gibraltar, envio) {
  if (gibraltar?.sentido !== 'hacia') return envio;
  const destino = { pais: GIBRALTAR, region: null };
  if (!gibraltar.esDeposito) return { ...envio, destino };
  // La garantia de la deuda va en la cabecera (error 10002 en la partida).
  const conDeuda = envio.partidas.some((p) => p.documentosJustificativos.some((d) => d.tipo === '7018' && d.importe > 0));
  const documentosJustificativos = [...envio.documentosJustificativos, ...(conDeuda ? [{ tipo: '9018', referencia: texto(gibraltar.grn) }] : [])];
  return { ...envio, destino, documentosJustificativos, divisa: null, exportador: null, expedicion: { ...envio.expedicion, nacionalidadMedioActivo: null } };
}

/** Catalogo para la pantalla. */
const catalogoGibraltar = () => ({
  hacia: Object.keys(HACIA),
  aduanas: Object.entries(ADUANAS).map(([codigo, a]) => ({ codigo, ...a })),
  ubicaciones: Object.entries(UBICACIONES).map(([codigo, u]) => ({ codigo, ...u })),
  depositos: TIPOS_DE_DEPOSITO, documentosDeRetorno: DOCUMENTOS_DE_RETORNO
});

module.exports = {
  gibraltarDe, vaHaciaGibraltar, ubicacionEnGibraltar, comprobarPreferencia, documentosDeGibraltar, partidaDeGibraltar, envioDeGibraltar, catalogoGibraltar,
  UBICACIONES, TIPOS_DE_DEPOSITO, DOCUMENTOS_DE_RETORNO, MRN_CON_PARTIDA
};
