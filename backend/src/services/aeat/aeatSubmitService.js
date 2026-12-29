/**
 * AEAT Submit Service
 * Puente entre los controllers de la app y los XML builders + aeatRealService.
 * Cada metodo: genera XML con el builder correcto -> envia a AEAT -> procesa respuesta
 */

const logger = require('../../config/logger');
const { escapeRegex } = require('../../utils/escapeRegex');
const aeatRealService = require('./aeatRealService');
const aeatTransport = require('./aeatTransport');
const { buildH1ImportXML, expeditionToH1Data } = require('./h1XmlBuilder');
const { cambioDelExpediente } = require('../divisas/cambioDelExpediente');
const { cambioParaAes } = require('./vistaPreviaAes');
const { cambiosDeLosGastos } = require('../forms/gastosHastaLaFrontera');
const { expeditionToH1CauData, partes: partesH1Cau } = require('./h1CauData');
const { exigenciasDeUnidades, exigenciasDeUnidadesAes } = require('./unidadesSuplementariasH1');
const { derechosNoPorcentuales } = require('./derechoPorPesoH1');
const { exigenciasDeforestacion } = require('../taric/deforestacion/exigencia');
const { exigenciasContingente } = require('../taric/contingentes/exigencia');
const { exigenciasCodigoAdicional } = require('../taric/codigosAdicionales/exigencia');
const { buildAnulacionH1CauXML, interpretarAnulacionH1Cau, ENDPOINT_CC414A } = require('./h1CauAnulacion');
const { buildActivacionH1CauXML, datosDeActivacion, ENDPOINT_CC432A } = require('./h1CauActivacion');
const { buildH1CauXML, ENDPOINT_CC415A } = require('./h1CauXmlBuilder');
const { interpretarRespuestaH1Cau } = require('./h1CauResponse');
const { buildConsultaH1CauXML, interpretarConsultaH1Cau, ENDPOINT_CONSULTA } = require('./h1CauConsulta');
const { buildAltaH7V1XML } = require('./h7XmlBuilder');
const { codigoAdicionalH7, exigeDespachoEntreParticulares, validarPartidasH7ParaAeat } = require('./h7Identificadores');
const { interpretarLiquidacionH7 } = require('./h7Liquidacion');
const { aplicaDerechoFijo2026 } = require('../../config/reg2026382');
const { buildAESExportXML } = require('./aesXmlBuilder');
const { expeditionToAesData } = require('./aesData');
const { buildNCTSTransitXML, buildCC013AmendmentXML } = require('./nctsXmlBuilder');
const { buildCC014InvalidationXML } = require('./cc014XmlBuilder');
const { buildCC170PresentationXML } = require('./cc170XmlBuilder');
const { esDepositoH2, expeditionToH2Data } = require('./depositoH2');
const { buildH2XML, esMensajeH2, ENDPOINT_H2 } = require('./h2XmlBuilder');
const { interpretarRespuestaH2 } = require('./h2Response');
const { interpretarRespuestaNcts, ENDPOINTS_NCTS } = require('./nctsRespuesta');
const { buildENSDeclarationXML } = require('./ensXmlBuilder');
const { buildSOIVREAltaXML } = require('./soivreXmlBuilder');
const { buildH1CancelXML } = require('./h1CancelXmlBuilder');
const { buildCC007ArrivalXML } = require('./cc007XmlBuilder');
const { buildCC044UnloadingXML } = require('./cc044XmlBuilder');
const { buildIE313AmendmentXML } = require('./ie313XmlBuilder');
const { buildIE314CancelXML } = require('./ie314XmlBuilder');
const { buildQueryImportXML } = require('./queryXmlBuilder');
const { buildDSDTConsXML, parseDSDTConsResponse, ENDPOINT: ENDPOINT_DSDT_CONS } = require('./dsdtConsXmlBuilder');
const {
  eoriDe, exigirEori, declarantePara, representanteDelTenant, ErrorValidacion
} = require('../forms/identificadorAduanero');

/**
 * Tenant al que pertenece el documento: lo pasa quien llama o se carga por
 * `tenantId`. De el salen el declarante y su EORI; no hay literales de respaldo.
 */
async function _tenantDe(doc, ctx = {}) {
  if (ctx.tenant) return ctx.tenant;
  if (!doc?.tenantId) return null;
  const Tenant = require('../../models/Tenant');
  return Tenant.findById(doc.tenantId).lean();
}

/** EORI y nombre del tenant como remitente/declarante que firma (422 si faltan). */
function _firmanteDelTenant(tenant) {
  const rep = representanteDelTenant(tenant);
  return { eori: exigirEori(rep.eori, 'representante'), nombre: rep.companyName };
}

/**
 * El tenant solo sustituye a la parte (exportador, titular) cuando el tenant ES
 * esa parte; un agente de aduanas no es el titular de la operacion de su cliente.
 */
function _tenantEsLaParte(tenant) {
  return !!tenant && (tenant.businessInfo?.type || 'customs_agent') !== 'customs_agent';
}

/**
 * Errores de una AltaH7V1Sal rechazada: [{ code, message, field? }] literales de la AEAT.
 * Admite respuestas antiguas con solo <errorReason> (sin codigo).
 */
function _erroresAltaH7(body) {
  // Admite prefijo de namespace y atributos (<h7:Error xmlns:h7="...">), como el resto del parser.
  const ETIQUETAS = {
    errorCode: /<(?:\w+:)?errorCode\b[^>]*>([^<]+)</,
    errorReason: /<(?:\w+:)?errorReason\b[^>]*>([^<]+)</,
    errorPointerTag: /<(?:\w+:)?errorPointerTag\b[^>]*>([^<]+)</,
    errorPointer: /<(?:\w+:)?errorPointer\b[^>]*>([^<]+)</
  };
  const etiqueta = (b, nombre) => {
    const m = b.match(ETIQUETAS[nombre]);
    return m ? _decodificarEntidades(m[1]) : undefined;
  };
  const bloques = [...body.matchAll(/<(?:\w+:)?Error\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Error>/g)].map(m => m[1]);
  return bloques.map((b) => {
    const code = etiqueta(b, 'errorCode');
    const message = etiqueta(b, 'errorReason');
    const field = etiqueta(b, 'errorPointerTag') || etiqueta(b, 'errorPointer');
    if (!code && !message) return null;
    return { ...(code ? { code } : {}), message: message || '', ...(field ? { field } : {}) };
  }).filter(Boolean);
}

function _decodificarEntidades(texto) {
  return texto.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** "1040: motivo (campo) | 301: motivo" con los textos tal cual. */
function _textoErroresAltaH7(errores) {
  return errores.map((e) => {
    const cabeza = e.code ? `${e.code}: ${e.message}` : e.message;
    return e.field ? `${cabeza} (${e.field})` : cabeza;
  }).join(' | ') || null;
}

/** Errores de AES uno a uno, con la forma que pinta la ficha (RechazoAeat). */
function _erroresFuncionales(bloques) {
  const leer = (bloque, etiqueta) => _decodificarEntidades((bloque.match(new RegExp(`<${escapeRegex(etiqueta)}>([^<]+)<`)) || [])[1] || '');
  return bloques.map((b) => ({
    codigo: leer(b, 'errorCode'),
    motivo: leer(b, 'errorReason') || leer(b, 'errorCode'),
    observaciones: [leer(b, 'errorPointer'), leer(b, 'errorDescription')].filter(Boolean).join(': '),
    valor: leer(b, 'originalAttributeValue') || undefined
  }));
}

// Helper: parsear respuesta SOAP de la AEAT
function _parseAEATResponse(responseData) {
  const body = typeof responseData === 'string' ? responseData : '';
  const code = (body.match(/<CodigoRespuesta>(\d+)</) || [])[1];
  const mrn = (body.match(/<MRN>([^<]+)</)
    || body.match(/<NumeroDeReferenciaAsignado>([^<]+)</)
    || body.match(/<NumeroReferenciaDUA>([^<]+)</)
    || body.match(/<DocNumHEA5>([^<]+)</) || [])[1];
  // OJO: aqui NO se busca <errorDescription>. Esa etiqueta la traen los bloques
  // <FunctionalError> de AES/NCTS, que se parsean mas abajo con su errorPointer;
  // incluirla aqui hacia que este match unico (no global) ganase la precedencia y
  // se perdiesen todos los errores menos el primero, ademas del campo infractor.
  const error = (body.match(/<DescripcionError>([^<]+)</) || body.match(/<DescripcionRespuesta>([^<]+)</) || [])[1];
  const fault = (body.match(/<faultstring>([^<]+)</) || [])[1];
  const csv = (body.match(/<CSV>([^<]+)</) || body.match(/Código Seguro de Verificación ([A-Z0-9]+)/) || [])[1];
  const circuito = (body.match(/<Circuito>([^<]+)</) || body.match(/<circuito>([^<]+)</) || [])[1];
  const estado = (body.match(/<EstadoDespacho>([^<]+)</) || [])[1];
  const xmlError = (body.match(/<errorText>([^<]+)</) || [])[1];
  // ENS legacy: extraer TODOS los errores FUNERRER1. Se parsea bloque a bloque
  // porque cada uno describe UN error con campos complementarios: ErrPoiER12 es el
  // campo infractor y OriAttValER14 el valor rechazado. Un CC316A real solo trae el
  // valor ('ES001101'), y devolverlo suelto deja un mensaje que no dice que esta mal.
  // El `[^>]*` admite la declaracion de namespace que AEAT repite en cada hijo del
  // body: sin el, el parseo bloque-a-bloque no casaba y el mensaje caia al
  // fallback plano, perdiendo el emparejamiento campo->valor.
  const ensBlocks = [...body.matchAll(/<FUNERRER1[^>]*>([\s\S]*?)<\/FUNERRER1>/g)].map(m => m[1]);
  const _campo = (b) => (b.match(/<ErrPoiER12>([^<]+)</) || [])[1];
  const _valor = (b) => (b.match(/<OriAttValER14>([^<]+)</) || [])[1];
  const _razon = (b) => (b.match(/<ErrReaER13>([^<]+)</) || [])[1];
  const _describeError = (bloque) => {
    const partes = [_campo(bloque), _valor(bloque) || _razon(bloque)].filter(Boolean);
    return partes.length > 1 ? partes.join(': ') : partes[0];
  };
  const ensDetallados = ensBlocks.map(_describeError).filter(Boolean);
  // Fallback para respuestas sin envoltorio FUNERRER1 (algunos mocks y variantes).
  const ensErrors = [...body.matchAll(/<OriAttValER14>([^<]+)</g)].map(m => m[1]);
  const ensReasons = [...body.matchAll(/<ErrReaER13>([^<]+)</g)].map(m => m[1]);
  const ensPointers = [...body.matchAll(/<ErrPoiER12>([^<]+)</g)].map(m => m[1]);
  const ensError = ensDetallados.length > 0
    ? ensDetallados.join(' | ')
    : (ensErrors.length > 0
      ? ensErrors.join(' | ')
      : (ensPointers.length > 0 ? ensPointers.map((p, i) => p + (ensReasons[i] ? ':' + ensReasons[i] : '')).join(' | ') : null));
  // AES/NCTS: cada <FunctionalError> describe UN error de regla de negocio con su
  // errorPointer (la ruta del campo infractor). Se parsea bloque a bloque para no
  // separar la descripcion de su campo: "Debe ser 'B'" a secas no dice donde.
  const funcBlocks = [...body.matchAll(/<FunctionalError[^>]*>([\s\S]*?)<\/FunctionalError>/g)].map(m => m[1]);
  const _describeFuncError = (bloque) => {
    const descripcion = (bloque.match(/<errorDescription>([^<]+)</) || [])[1];
    const puntero = (bloque.match(/<errorPointer>([^<]+)</) || [])[1];
    if (!descripcion) return null;
    return puntero ? `${puntero}: ${descripcion}` : descripcion;
  };
  const funcDetallados = funcBlocks.map(_describeFuncError).filter(Boolean);
  // Fallback para respuestas sin envoltorio <FunctionalError> (mocks y variantes).
  const funcErrors = [...body.matchAll(/<errorDescription>([^<]+)</g)].map(m => m[1]);
  const funcError = funcDetallados.length > 0
    ? funcDetallados.join(' | ')
    : (funcErrors.length > 0 ? funcErrors.join(' | ') : null);

  // Canal ENS (enswsv5): un CD917B rechaza el mensaje por FORMATO XML y el motivo
  // vive en <XMLERR805>, no en FUNERRER1 ni en DescripcionError. Sin parsearlo, el
  // rechazo llegaba sin una palabra de explicacion (verificado contra PRE el
  // 8/Ago/2026 con una rectificacion de ENS). Se incluye la localizacion
  // (mensaje/linea/columna) porque es lo unico que situa el defecto en el XML.
  // El `[^>]*` NO es decorativo: AEAT repite la declaracion de namespace en cada
  // hijo del body (<XMLERR805 xmlns:ie="...IE917V5Sal.xsd">), asi que exigir la
  // etiqueta desnuda hacia que el parser no casara nunca en produccion.
  const xmlErrBlocks = [...body.matchAll(/<XMLERR805[^>]*>([\s\S]*?)<\/XMLERR805>/g)].map(m => m[1]);
  const _describeXmlError = (bloque) => {
    const razon = (bloque.match(/<ErrReaXMLER802>([^<]+)</) || [])[1];
    const valor = (bloque.match(/<OriAttValXMLER804>([^<]+)</) || [])[1];
    const donde = (bloque.match(/<ErrLocXMLER803>([^<]+)</) || [])[1];
    const linea = (bloque.match(/<ErrLinNumXMLER800>([^<]+)</) || [])[1];
    const columna = (bloque.match(/<ErrColNumXMLER801>([^<]+)</) || [])[1];
    const cabeza = [razon, valor].filter(Boolean).join(': ');
    if (!cabeza) return null;
    const sitio = [donde, linea ? `linea ${linea}` : null, columna ? `columna ${columna}` : null]
      .filter(Boolean).join(', ');
    return sitio ? `${cabeza} (${sitio})` : cabeza;
  };
  const xmlFormatError = xmlErrBlocks.map(_describeXmlError).filter(Boolean).join(' | ') || null;

  // Detectar tipo de mensaje (para AES/NCTS/ENS que usan formato diferente)
  const msgType = (body.match(/<MesTypMES20>([^<]+)</) || body.match(/<messageType>([^<]+)</) || [])[1];
  const tipoResp = (body.match(/<tipoRespuesta>([^<]+)</) || [])[1];
  // AES: circuitoAEAT + estadoAES estan en <DatosRespuestaCorrecta>
  const circuitoAES = (body.match(/<circuitoAEAT>([^<]+)</) || [])[1];
  const estadoAES = (body.match(/<estadoAES>([^<]+)</) || [])[1];

  const channelMap = { V: 'green', N: 'orange', R: 'red', verde: 'green', naranja: 'orange', rojo: 'red' };

  // H7 esquema oficial AltaH7V1Sal: <Response><responseCode>A|R</responseCode> + <MRN> + <Error><errorReason>.
  // A = aceptada, R = rechazada. El canal/documentacion se indica en documentationRequired.
  const altaH7Response = (body.match(/<Response>[\s\S]*?<responseCode>([^<]+)<\/responseCode>/) || [])[1];
  const isAltaH7 = /AltaH7V1Sal/.test(body);
  if (isAltaH7) {
    const aceptada = altaH7Response === 'A';
    // Cada <Error> trae su codigo (1040, 301...), el motivo literal y el campo.
    // Se conservan todos tal cual los da la AEAT: el usuario los necesita para corregir.
    const errores = aceptada ? [] : _erroresAltaH7(body);
    const documentacion = (body.match(/<documentationRequired>([^<]+)</) || [])[1];
    return {
      success: aceptada,
      code: altaH7Response,
      mrn: aceptada ? (mrn || null) : null,
      csv: aceptada ? ((body.match(/<edeclarationCSVId>([^<]+)</) || [])[1] || null) : null,
      // documentationRequired 'S' -> canal que exige documentacion (naranja); 'N' -> verde.
      // Sin el dato, o si la AEAT rechaza, no hay circuito: no se supone verde.
      channel: aceptada ? ({ S: 'orange', N: 'green' }[documentacion] || null) : null,
      estado: aceptada ? 'Aceptada' : 'Rechazada',
      error: aceptada ? null : (_textoErroresAltaH7(errores) || fault || 'Declaracion H7 rechazada por AEAT'),
      errores,
      // Tributos que liquida la AEAT (A00, F00 tasa UHF, B00...). En la entrada no se declaran.
      liquidacion: aceptada ? interpretarLiquidacionH7(body) : null,
      rawResponse: body
    };
  }

  // Exito: H1/H7 usan CodigoRespuesta 0/1/2, ENS usa CC328A (alta) y CC304A
  // (rectificacion), AES usa RE515C/CC528C, NCTS usa CC028C. AES real tambien
  // marca <tipoRespuesta>OK</tipoRespuesta>.
  //
  // CC304A es el ACUSE DE ACEPTACION del IE313, verificado contra PRE el
  // 10/Ago/2026: trae <AmeAccDatTimHEA111> (fecha/hora en que la aduana ACEPTA la
  // rectificacion) y el CSV de presentacion. Al no estar en esta lista, toda
  // rectificacion aceptada se respondia como fallida —y sin motivo, porque un
  // CC304A no trae ninguno—, dejando la declaracion sin marcar como rectificada
  // mientras AEAT ya habia registrado el cambio. El rechazo es el CC305A, que si
  // trae sus FUNERRER1 con las reglas incumplidas.
  // Un RE515C con tipoRespuesta EF (error funcional) o EX (XML) es un RECHAZO: el
  // tipo de mensaje es el mismo que el de la admision, asi que manda tipoRespuesta.
  const rechazoExpreso = tipoResp === 'EF' || tipoResp === 'EX';
  const isSuccess = !rechazoExpreso && (code === '0' || code === '1' || code === '2' || code === '0000'
    || msgType === 'CC328A' || msgType === 'CC304A' || msgType === 'CC528C'
    || msgType === 'CC028C' || msgType === 'RE515C'
    || tipoResp === 'OK');

  return {
    success: isSuccess,
    code: code || tipoResp || msgType,
    mrn: mrn || null,
    csv: csv || null,
    channel: channelMap[circuito] || channelMap[circuito?.toLowerCase()] || channelMap[circuitoAES] || null,
    estado: estado || estadoAES || null,
    error: isSuccess ? null : (error || xmlError || ensError || funcError || xmlFormatError || fault || null),
    ...(rechazoExpreso ? { errores: _erroresFuncionales(funcBlocks) } : {}),
    rawResponse: body
  };
}

// Helper: enviar SOAP directo (sin firma XAdES por ahora, para simplificar)
// El transporte (mTLS + axios) vive en aeatTransport para que los tests del
// mapeo de datos puedan mockearlo sin certificado ni red.
async function _sendToAEAT(soapXML, endpoint) {
  const response = await aeatTransport.sendSoap(soapXML, endpoint);
  // `requestXML` viaja de vuelta al llamante porque el XML enviado es la prueba
  // de QUE se declaro: sin el, una declaracion con MRN real no tiene constancia
  // documental, y un rechazo no se puede diagnosticar. Se devuelve tanto en
  // exito como en error, que es cuando mas falta hace.
  return { ..._parseAEATResponse(response.data), requestXML: soapXML };
}

// ==================== METODOS PUBLICOS ====================

/**
 * Consultar en la AEAT una partida de declaracion sumaria (DSDT).
 *
 * Solo lectura. El entorno es el de siempre: PRE salvo AEAT_ENVIRONMENT=production.
 * En PRE no existen las sumarias reales de los operadores, asi que una sumaria
 * de verdad saldra como no encontrada.
 *
 * @param {object} expedition  expediente (para resolver el declarante/remitente)
 * @param {{ clave?: string, mrn?: string, partida: string|number, ubicacion?: string }} referencia
 * @param {{ tenant?: object }} [ctx]
 * @returns {Promise<object>} respuesta interpretada (ver parseDSDTConsResponse)
 */
async function consultarSumaria(expedition, referencia, ctx = {}) {
  const tenant = await _tenantDe(expedition, ctx);
  const declarante = declarantePara(expedition, tenant);
  const soapXML = buildDSDTConsXML({ ...referencia, sender: declarante.eori });
  logger.info(`[AEAT] Consulta DSDT: ${referencia.clave || referencia.mrn} partida ${referencia.partida}`);
  const response = await aeatTransport.sendSoap(soapXML, ENDPOINT_DSDT_CONS);
  return parseDSDTConsResponse(response.data);
}


/**
 * Enviar declaracion H1 de importacion
 */
async function submitH1(expedition, ctx = {}) {
  const tenant = await _tenantDe(expedition, ctx);
  // El tipo de cambio que rige es el del mes en que se presenta la declaracion.
  const cambio = await cambioDelExpediente(expedition);
  const data = expeditionToH1Data(expedition, { declarante: declarantePara(expedition, tenant), cambio });
  data.test = process.env.AEAT_ENVIRONMENT !== 'production';
  const soapXML = buildH1ImportXML(data);
  return _sendToAEAT(soapXML, '/wlpl/inwinvoc/es.aeat.dit.adu.adip.ws.ImportacionCompletaV1SOAP');
}

/**
 * Servicio con el que se presenta el H1 de un tenant: el que tenga configurado
 * o, si no, el de la variable AEAT_H1_SERVICE. Por defecto el CAU (CC415AV1):
 * el DUA anterior (ImportacionCompletaV1) esta cerrado para altas en produccion
 * desde el 14/10/2025, asi que solo se usa si se elige expresamente.
 */
function servicioH1(tenant) {
  const elegido = tenant?.customsConfig?.h1Service || process.env.AEAT_H1_SERVICE;
  return elegido === 'precau' ? 'precau' : 'cau';
}

/** Identificador unico de hasta 19 caracteres, sin blancos: sirve de LRN y de base del mensaje. */
function _referenciaCau(ahora = new Date()) {
  return `LUCI${ahora.toISOString().replace(/\D/g, '').slice(2, 17)}`;
}

/**
 * Prepara el H1 CAU (mensaje CC415A) sin enviarlo: quien llama debe GUARDAR lo
 * devuelto antes de enviar, para poder reenviar el mismo mensaje si la
 * respuesta no llega.
 *
 * El regimen 71 en España se prepara como H2 (vinculacion a deposito, DVDH2V1).
 *
 * @returns {Promise<{ messageId: string, lrn: string, requestXML: string, preparedAt: Date }>}
 * @throws ErrorValidacion (422) si faltan datos obligatorios
 */
async function prepararH1Cau(expedition, ctx = {}) {
  const tenant = await _tenantDe(expedition, ctx);
  const ahora = ctx.ahora || new Date();
  const referencia = _referenciaCau(ahora);
  // La persona de contacto es la de la agencia (Ajustes > Aduanas) cuando el
  // representante del expediente no trae la suya.
  const declarante = declarantePara(expedition, tenant);
  const deLaAgencia = representanteDelTenant(tenant).contact;
  const contacto = {
    name: declarante.contact?.name || deLaAgencia.name,
    phone: declarante.contact?.phone || deLaAgencia.phone,
    email: declarante.contact?.email || deLaAgencia.email
  };
  if (esDepositoH2(expedition.declaration)) return prepararH2(expedition, { declarante: { ...declarante, contact: contacto }, referencia, ahora, predeclaracion: ctx.predeclaracion });
  const datos = expeditionToH1CauData(expedition, {
    declarante: { ...declarante, contact: contacto },
    // Rige el tipo de cambio del mes en que se presenta; la AEAT aplica el de la admision.
    cambio: await cambioDelExpediente(expedition),
    // Tipos oficiales de las divisas del flete y del seguro que se suman al valor en aduana.
    cambiosGastos: await cambiosDeLosGastos(expedition),
    tenant,
    mensajeId: `${referencia}${Math.floor(Math.random() * 9000 + 1000)}`,
    // Un LRN nuevo en cada mensaje: la AEAT rechaza un LRN ya usado por el declarante.
    lrn: referencia,
    fecha: ahora,
    test: process.env.AEAT_ENVIRONMENT !== 'production',
    // Predeclaracion (tipo D): modo de activacion «Aduanas» u «Operador».
    predeclaracion: ctx.predeclaracion || null,
    // Codigos que exigen unidades suplementarias (catalogo TARIC; error 50928).
    unidadesExigidas: await exigenciasDeUnidades(expedition.goods),
    // Derechos por peso o compuestos: la partida solo guarda un porcentaje.
    derechosNoPorcentuales: await derechosNoPorcentuales(expedition.goods),
    // Certificado de deforestacion (medida 776 del TARIC): sin el, la AEAT no admite la declaracion.
    deforestacion: await exigenciasDeforestacion(expedition, { fecha: ahora }),
    // Contingentes, derechos adicionales de salvaguardia y pais de fusion del acero.
    contingentes: await exigenciasContingente(expedition, { fecha: ahora }),
    // Codigo adicional TARIC, antidumping y antisubvencion.
    codigosAdicionales: await exigenciasCodigoAdicional(expedition, { fecha: ahora })
  });
  return { messageId: datos.mensaje.id, lrn: datos.declaracion.lrn, requestXML: buildH1CauXML(datos), preparedAt: ahora, datos };
}

/** Vinculacion a deposito aduanero: lo mismo que el H1, con el mensaje DVDH2V1. */
async function prepararH2(expedition, { declarante, referencia, ahora, predeclaracion }) {
  if (predeclaracion) {
    throw new ErrorValidacion('En el depósito aduanero no se elige la predeclaración: si la sumaria aún no está activa, la AEAT la registra como predeclaración y la activa ella. Usa «Presentar».', { code: 'PREDECLARACION_NO_ADMITIDA' });
  }
  const datos = expeditionToH2Data(expedition, {
    declarante,
    cambio: await cambioDelExpediente(expedition),
    cambiosGastos: await cambiosDeLosGastos(expedition),
    mensajeId: `${referencia}${Math.floor(Math.random() * 9000 + 1000)}`,
    lrn: referencia,
    unidadesExigidas: await exigenciasDeUnidades(expedition.goods)
  });
  return { messageId: datos.mensaje.id, lrn: datos.declaracion.lrn, requestXML: buildH2XML(datos), preparedAt: ahora, datos };
}

/** Envia un H1 CAU (o el H2 de un deposito) ya preparado y devuelve la respuesta interpretada. */
async function enviarH1Cau(requestXML) {
  if (esMensajeH2(requestXML)) {
    const respuesta = await aeatTransport.sendSoap(requestXML, ENDPOINT_H2);
    return { ...interpretarRespuestaH2(respuesta.data), requestXML };
  }
  const response = await aeatTransport.sendSoap(requestXML, ENDPOINT_CC415A);
  return { ...interpretarRespuestaH1Cau(response.data), requestXML };
}

/**
 * Anula en la AEAT una predeclaracion de importacion CAU (servicio CC414AV1).
 * Solo sirve para lo que aun no esta activado; quien llama lo comprueba antes.
 *
 * @param {object} expedition
 * @param {{ motivo: string }} datos
 * @throws ErrorValidacion (422) si faltan el declarante o su contacto
 */
async function anularH1Cau(expedition, { motivo }, ctx = {}) {
  const tenant = await _tenantDe(expedition, ctx);
  const declarante = declarantePara(expedition, tenant);
  const deLaAgencia = representanteDelTenant(tenant).contact;
  const faltan = [];
  const personas = partesH1Cau(expedition, {
    ...declarante,
    contact: {
      name: declarante.contact?.name || deLaAgencia.name,
      phone: declarante.contact?.phone || deLaAgencia.phone,
      email: declarante.contact?.email || deLaAgencia.email
    }
  }, faltan);
  if (faltan.length > 0) {
    const error = new ErrorValidacion(`Faltan datos para anular la declaración: ${faltan.join('; ')}`, { code: 'DATOS_H1_FALTANTES' });
    error.faltan = faltan;
    throw error;
  }
  const ahora = ctx.ahora || new Date();
  const requestXML = buildAnulacionH1CauXML({
    mensajeId: `${_referenciaCau(ahora)}A${Math.floor(Math.random() * 900 + 100)}`,
    lrn: expedition.declaration?.lrn,
    numeroRegistro: expedition.declaration?.mrn,
    motivo,
    declarante: personas.declarante,
    representante: personas.representante,
    fecha: ahora,
    test: process.env.AEAT_ENVIRONMENT !== 'production'
  });
  const response = await aeatTransport.sendSoap(requestXML, ENDPOINT_CC414A);
  return { ...interpretarAnulacionH1Cau(response.data), requestXML };
}

/**
 * Activa en la AEAT una predeclaracion pendiente de activar (servicio
 * CC432AV1). La activacion repite lo que se registro en la predeclaracion
 * (LRN, aduana de presentacion, ubicacion), sacado del mensaje enviado; el
 * numero de registro es el que se guardo en `declaration.mrn` al presentar.
 *
 * @throws ErrorValidacion (422) si falta el declarante o el mensaje enviado
 */
async function activarH1Cau(expedition, ctx = {}) {
  const tenant = await _tenantDe(expedition, ctx);
  const enviado = datosDeActivacion(expedition.declaration?.cauEnvio?.requestXML);
  if (!enviado) throw new ErrorValidacion('No se encuentra el mensaje con el que se presentó la predeclaración', { code: 'PREDECLARACION_SIN_MENSAJE' });
  const faltan = [];
  const personas = partesH1Cau(expedition, declarantePara(expedition, tenant), faltan);
  // El contacto no se usa en la activacion (la AEAT lo rechaza): solo los identificadores.
  const sinContacto = faltan.filter((f) => !/persona de contacto/.test(f));
  if (sinContacto.length > 0) {
    const error = new ErrorValidacion(`Faltan datos para activar la declaración: ${sinContacto.join('; ')}`, { code: 'DATOS_H1_FALTANTES' });
    error.faltan = sinContacto;
    throw error;
  }
  const ahora = ctx.ahora || new Date();
  const requestXML = buildActivacionH1CauXML({
    mensajeId: `${_referenciaCau(ahora)}V${Math.floor(Math.random() * 900 + 100)}`,
    numeroRegistro: expedition.declaration?.predeclaracion?.numeroRegistro || expedition.declaration?.mrn,
    ...enviado,
    declarante: { id: personas.declarante.id },
    representante: personas.representante ? { id: personas.representante.id, estado: personas.representante.estado } : null,
    fecha: ahora,
    test: process.env.AEAT_ENVIRONMENT !== 'production'
  });
  const response = await aeatTransport.sendSoap(requestXML, ENDPOINT_CC432A);
  return { ...interpretarRespuestaH1Cau(response.data), requestXML };
}

/**
 * Consulta en la AEAT el estado de una declaracion de importacion CAU por su
 * MRN (servicio ConsultaImportacionV3). Solo lectura.
 */
async function consultarH1Cau(mrn) {
  const xmlConsulta = buildConsultaH1CauXML({ mensajeId: `${_referenciaCau()}Q${Math.floor(Math.random() * 900 + 100)}`, mrn });
  const response = await aeatTransport.sendSoap(xmlConsulta, ENDPOINT_CONSULTA);
  return interpretarConsultaH1Cau(response.data);
}

/**
 * Referencias y datos de contacto del H7 que se declaran tal cual. En
 * produccion todos salen de la declaracion o de la agencia: si falta alguno,
 * 422 con la lista. Los valores de prueba («FACTURA-001», «PR000000000ES»,
 * «MANDATO-001»…) solo se usan en la preproduccion de la AEAT.
 */
function _referenciasH7(h7Declaration, tenant, { conMandato, conFactura = true }) {
  const isPRE = process.env.AEAT_ENVIRONMENT !== 'production';
  const faltan = [];
  const dato = (valor, nombre, dePrueba) => {
    const limpio = String(valor || '').trim();
    if (limpio) return limpio;
    if (!isPRE) faltan.push(nombre);
    return dePrueba;
  };
  const info = tenant?.businessInfo?.address || {};
  const raiz = tenant?.address || {};
  const previoTipo = h7Declaration.documentoPrevio?.tipo || h7Declaration.documentoPrevioTipo || '';
  const previoRef = h7Declaration.documentoPrevio?.referencia || h7Declaration.documentoPrevioRef;
  const referencias = {
    factura: conFactura ? dato(h7Declaration.invoiceRef, 'número de factura (H7 › Referencias)', 'FACTURA-001') : null,
    mandato: conMandato ? dato(h7Declaration.mandatoRef, 'autorización de despacho, documento 1018 (H7 › Referencias)', previoRef || 'MANDATO-001') : null,
    // Documento previo G4 (5025/N337) con el que se activa el (Pre)H7.
    previo: { tipo: !previoTipo || previoTipo === 'N337' ? '5025' : previoTipo, referencia: dato(previoRef, 'documento previo G4 (H7 › Referencias)', 'PR000000000ES') },
    email: dato(h7Declaration.recipient?.email || (tenant && representanteDelTenant(tenant).contact?.email), 'correo de contacto (H7 › Destinatario)', 'despacho@strixai.ai'),
    declarante: {
      city: dato(info.city || raiz.city, 'ciudad de la agencia (Ajustes › Empresa)', 'Zaragoza'),
      country: info.country || 'ES',
      street: dato(info.street || raiz.street, 'dirección de la agencia (Ajustes › Empresa)', 'Calle Ejemplo 1'),
      postcode: dato(info.postalCode || raiz.postalCode, 'código postal de la agencia (Ajustes › Empresa)', '50001')
    }
  };
  if (faltan.length > 0) {
    const error = new ErrorValidacion(`Faltan datos para presentar el H7: ${faltan.join('; ')}`, { code: 'DATOS_H7_FALTANTES' });
    error.faltan = faltan;
    throw error;
  }
  return referencias;
}

/** Valor en factura de una linea, tal como se declara en la partida. */
const _valorPartidaH7 = (it) => Number(it.totalValue || it.unitValue) || 0;

/**
 * Enviar declaracion H7 bajo valor
 */
async function submitH7(h7Declaration, tenant) {
  // Declarante: EORI/NIF del tenant (representante).
  const declaranteNIF = exigirEori(tenant?.businessInfo?.eori || tenant?.businessInfo?.nif || tenant?.eori || tenant?.nif || h7Declaration.declarantNIF || '', 'representante');
  const declaranteNombre = tenant?.companyName || tenant?.name || h7Declaration.declarantName || '';

  // Representacion: '2' (directa) si declarante = importador; '3' (indirecta por
  // representante aduanero) en el resto. AEAT exige que en representacion indirecta
  // el declarante sea representante aduanero registrado (errorCode 1035); el status
  // '3' es el del ejemplo oficial que obtiene MRN.
  const importadorNID = h7Declaration.recipient?.taxId || '';
  const representanteStatus = h7Declaration.formaRepresentacion ||
    (declaranteNIF && declaranteNIF.replace(/^ES/, '') === importadorNID.replace(/^ES/, '') ? '2' : '3');

  // Codigo adicional segun modalidad de IVA (Guia H7 v3.23, apdo. 12):
  //   F48 = IOSS | F49 = acuerdos especiales (SA) | F53 = IVA estandar (tradicional) | C08 = entre particulares.
  // Nuestro caso habitual (particular, IVA a la importacion, sin IOSS) es F53.
  const additionalProcedureCode = codigoAdicionalH7(h7Declaration);

  // Reglas de la partida que la AEAT comprueba (codigo NC de 8 cifras, error 2101;
  // identificadores C127/C128/C129-Y081, error 1353). Si fallan no se envia nada.
  const erroresPartidas = validarPartidasH7ParaAeat(h7Declaration.items, additionalProcedureCode);
  if (erroresPartidas.length > 0) {
    throw new ErrorValidacion(
      `El H7 no se puede presentar: ${erroresPartidas.map(e => e.message).join(' ')}`,
      { code: 'H7_DATOS_AEAT', errors: erroresPartidas }
    );
  }

  // Documentos de soporte a nivel de declaracion: factura (N380), documento previo
  // G4 (N337) si aplica. El derecho fijo A00 y el IVA los liquida la AEAT (no van en la entrada).
  // NOTA: el documento previo G4 (N337/5025) va en TransportDocument, NO en
  // SupportingDocument (AEAT errorCode 1107 si se declara N337 aqui).
  const conMandato = (additionalProcedureCode === 'F48' && representanteStatus !== '1')
    || exigeDespachoEntreParticulares(h7Declaration, String(representanteStatus));
  const entreParticulares = additionalProcedureCode === 'C08';
  const referencias = _referenciasH7(h7Declaration, tenant, { conMandato, conFactura: !entreParticulares });
  // Entre particulares no hay factura: la guia pide la declaracion de valor (1003), y su
  // referencia es el importe, con 2 decimales como mucho (AEAT PRE, error 1101, 29/12/2026).
  const documentos = [entreParticulares
    ? { tipo: '1003', referencia: (h7Declaration.items || []).reduce((s, it) => s + _valorPartidaH7(it), 0).toFixed(2) }
    : { tipo: 'N380', referencia: referencias.factura }];
  // Regla AEAT 3377/R111: con F48 y representacion indirecta es obligatorio el codigo
  // 1018 (autorizacion del declarante) en supportingDocuments; entre particulares es la
  // del destinatario. En F53 se comprueba a posteriori.
  if (conMandato) {
    documentos.push({ tipo: '1018', referencia: referencias.mandato });
  }
  // IOSS (guia H7 v3.23, apdo. [3] y lista de documentos): para declarar el IOSS de
  // una plataforma el declarante necesita autorizacion global (relacion H7DEIO en la
  // AEAT) o esporadica, que se acredita con el documento 1014 en cabecera. En
  // representacion directa (status 2 o 5) la AEAT NO admite el 1014: solo vale la
  // global. Sin 1014 no se bloquea: el declarante puede tener la global (si no, la
  // AEAT responde 2366).
  const representacionDirecta = ['2', '5'].includes(String(representanteStatus));
  if (additionalProcedureCode === 'F48' && !representacionDirecta && h7Declaration.iossAuthorizationRef) {
    documentos.push({ tipo: '1014', referencia: String(h7Declaration.iossAuthorizationRef).trim() });
  }

  const soapXML = buildAltaH7V1XML({
    test: process.env.AEAT_ENVIRONMENT !== 'production',
    supervisingCustomsOffice: h7Declaration.customsOffice?.startsWith('ES') ? h7Declaration.customsOffice : ('ES' + (h7Declaration.customsOffice || '002801').replace(/^ES/, '')),
    declaranteNIF,
    declaranteNombre,
    declarante: referencias.declarante,
    emailDespacho: referencias.email,
    representanteStatus,
    exportador: {
      name: h7Declaration.sender?.name || '',
      city: h7Declaration.sender?.address?.city || '',
      country: h7Declaration.sender?.address?.country || 'CN',
      street: h7Declaration.sender?.address?.street || '.',
      postcode: h7Declaration.sender?.address?.postalCode || '.'
    },
    importador: {
      name: h7Declaration.recipient?.name || '',
      nid: importadorNID,
      phone: h7Declaration.recipient?.phone || '',
      email: h7Declaration.recipient?.email || '',
      city: h7Declaration.recipient?.address?.city || '',
      country: h7Declaration.recipient?.address?.country || 'ES',
      street: h7Declaration.recipient?.address?.street || '',
      postcode: h7Declaration.recipient?.address?.postalCode || '',
      // naturalPerson 'S' si es un particular (sin NIF de empresa)
      naturalPerson: ['B2C', 'C2C'].includes(h7Declaration.operationType) || !importadorNID ? 'S' : 'N'
    },
    // Codigo adicional de procedimiento: F48 (IOSS) / F49 (acuerdos especiales) / F53 (IVA a la importacion).
    additionalProcedureCode,
    // Numero IOSS (AdditionalFiscalRef, rol FR5): solo en F48.
    iossNumber: additionalProcedureCode === 'F48' ? h7Declaration.iossNumber : undefined,
    // Documento de transporte (obligatorio): documento previo G4 (5025/N337) de activacion del (Pre)H7.
    transporte: referencias.previo,
    documentos,
    partidas: (h7Declaration.items || []).map(it => ({
      descripcion: it.description,
      taricCode: it.taricCode,
      pesobruto: it.netWeight || 0.1,
      bultos: 1,
      valorFactura: _valorPartidaH7(it),
      identificadorComercial: it.commercialId,
      referenciaFabricante: it.manufacturerRef,
      codigoNormalizado: it.gtin
    }))
  });
  return _sendToAEAT(soapXML, '/wlpl/ADIP-JDIT/ws/AltaH7V1SOAP');
}

/**
 * Enviar declaracion AES exportacion (CC515CV1).
 *
 * Los datos salen del expediente (`aesData.js`); si falta alguno obligatorio
 * se lanza ErrorValidacion 422 con la lista (`faltan`) y no se llama a la AEAT.
 */
async function submitAES(expedition, ctx = {}) {
  const tenant = await _tenantDe(expedition, ctx);
  const isPRE = process.env.AEAT_ENVIRONMENT !== 'production';
  const datos = expeditionToAesData(expedition, {
    tenant, isPRE,
    cambio: await cambioParaAes(expedition),
    unidadesExigidas: await exigenciasDeUnidadesAes(expedition),
    deforestacion: await exigenciasDeforestacion(expedition)
  });
  const soapXML = buildAESExportXML(datos);
  return _sendToAEAT(soapXML, '/wlpl/ADEX-JDIT/ws/aes/CC515CV1SOAP');
}

/**
 * EORI del titular del transito: el principal; si falta, el tenant solo cuando
 * es el titular; si tampoco, 422 (antes salia un EORI fijo).
 */
function _titularNCTS(transit, tenant) {
  return exigirEori(
    eoriDe(transit.principal || {}) || (_tenantEsLaParte(tenant) ? representanteDelTenant(tenant).eori : null),
    'titular del tránsito'
  );
}

// Datos Jose Antonio AEAT PRE (2/Mar/2026): solo en entorno test. GRN
// 26ES0002800000010, autorizacion de expedicion ESACR02026000002, ubicacion
// verde 2801AAAAAC (10 chars, sin prefijo ES).
const NCTS_PRE = { grn: '26ES0002800000010', autorizacion: 'ESACR02026000002', ubicacion: '2801AAAAAC', lugarCarga: 'Valencia' };
const _esPRE = () => process.env.AEAT_ENVIRONMENT !== 'production';

/**
 * Datos de la declaracion para el builder: los mismos para el alta (CC015C) y
 * para la modificacion (CC013C), que debe llevar la declaracion entera.
 */
function _datosNCTS(transit, tenant) {
  const principal = transit.principal || {};
  const guarantee = transit.guarantee || {};
  const holderEORI = _titularNCTS(transit, tenant);
  const holderNameDefault = _tenantEsLaParte(tenant) ? (representanteDelTenant(tenant).companyName || '') : '';
  const isPRE = _esPRE();
  // La AEAT exige persona de contacto (guia NCTS6 v1.21, ContactPerson 'R' sin
  // representante). En produccion no se manda la de relleno del builder.
  const contacto = representanteDelTenant(tenant).contact;
  if (!isPRE && !(contacto.name && contacto.phone)) {
    throw new ErrorValidacion('Falta la persona de contacto (nombre y teléfono) de la agencia: complétala en Ajustes', { code: 'CONTACTO_FALTANTE' });
  }
  // Igual con el lugar de carga: el de prueba solo vale en preproduccion, donde
  // la revision del transito avisa de que se enviara.
  const lugarCarga = String(transit.placeOfLoading?.location || principal.address?.city || (isPRE ? NCTS_PRE.lugarCarga : '')).trim();
  if (!lugarCarga) {
    throw new ErrorValidacion('Falta el lugar de carga de la mercancía: complétalo en el tránsito', { code: 'LUGAR_CARGA_FALTANTE' });
  }
  const consigneeName = transit.consigneeName || transit.consignee?.name || principal.name || holderNameDefault;
  const nctsGuaranteeGRNDefault = isPRE ? NCTS_PRE.grn : '';
  const nctsAuthDefault = isPRE ? NCTS_PRE.autorizacion : '';
  const nctsLocationDefault = isPRE ? NCTS_PRE.ubicacion : '';

  return {
    test: isPRE,
    // 'D' = predeclaracion: nace en PA y la mercancia se presenta luego con el CC170C.
    additionalDeclarationType: transit.additionalDeclarationType === 'D' ? 'D' : 'A',
    lrn: transit.lrn || '',
    transitType: transit.transitType || 'T1',
    officeOfDeparture: transit.departureOffice?.code || 'ES002801',
    officeOfDestination: transit.destinationOffice?.code || '',
    transitOffices: (transit.transitOffices || []).map((o, i) => ({ sequence: i + 1, code: o.code })),
    holderEORI: holderEORI,
    holderName: principal.name || holderNameDefault,
    holderStreet: principal.address?.street || '',
    holderCity: principal.address?.city || '',
    holderPostcode: principal.address?.postalCode || '',
    holderCountry: principal.address?.country || 'ES',
    holderContactName: contacto.name || '',
    holderContactPhone: contacto.phone || '',
    holderContactEmail: contacto.email || '',
    declarantEORI: holderEORI,
    guaranteeType: guarantee.type || '1',
    guaranteeGRN: guarantee.grn || nctsGuaranteeGRNDefault,
    guaranteeAccessCode: guarantee.accessCode || '0000',
    guaranteeAmount: guarantee.amount,
    authorisationNumber: transit.authorisationNumber || nctsAuthDefault,
    locationAuthorisationNumber: transit.locationAuthorisationNumber || nctsLocationDefault,
    placeOfLoadingCountry: transit.placeOfLoading?.country || 'ES',
    placeOfLoadingLocation: lugarCarga,
    referenceNumberUCR: transit.referenceNumberUCR || transit.lrn || ('UCR' + Date.now().toString().slice(-14)),
    // Consignee a nivel de HouseConsignment (AEAT regla CSRDT009: si no hay Consignee
    // en Consignment, debe haber uno por HouseConsignment). Fallback al principal
    // si el transit no trae consignee separado: en T1/T2 es habitual que coincidan.
    consigneeEORI: transit.consigneeEORI || transit.consignee?.eori || holderEORI,
    consigneeName,
    consignment: {
      transportMode: transit.transport?.mode || '3',
      contenedores: (transit.transport?.containers || []).filter(c => c?.number)
        .map(c => ({ numero: c.number, partidas: c.goodsItems })),
      precintos: (transit.transport?.seals || []).map(s => String(s?.number || '').trim()).filter(Boolean),
      consigneeEORI: transit.consigneeEORI || transit.consignee?.eori || holderEORI,
      consigneeName,
      goodsItems: (transit.goodsItems || []).map(g => {
        const prevDoc = (g.previousDocuments && g.previousDocuments[0]) || {};
        return {
          description: g.description,
          taricCode: g.taricCode,
          grossWeight: g.grossWeight || 0,
          netWeight: g.netWeight || g.grossWeight || 0,
          packages: g.packages?.count ?? 1,
          packageType: g.packages?.packageType || 'CT',
          shippingMarks: g.packages?.marks || '',
          countryOfDispatch: g.countryOfDispatch || 'ES',
          countryOfDestination: g.countryOfDestination || (transit.destinationOffice?.code || '').substring(0, 2) || 'ES',
          previousDocumentType: prevDoc.type || '',
          previousDocumentRef: prevDoc.reference || '',
          previousDocumentItem: prevDoc.goodsItemNumber || '1'
        };
      })
    }
  };
}

/**
 * Enviar declaracion NCTS transito (CC015C). Devuelve ademas el estado NCTS en
 * que queda (PA predeclaracion, PG, PD o DE) cuando la respuesta es la oficial
 * CC015CV1Sal; con otras respuestas `estadoNcts` es null.
 */
async function submitNCTS(transit, ctx = {}) {
  const tenant = await _tenantDe(transit, ctx);
  const soapXML = buildNCTSTransitXML(_datosNCTS(transit, tenant));
  const r = await _sendToAEAT(soapXML, ENDPOINTS_NCTS.CC015C);
  const ncts = interpretarRespuestaNcts(r.rawResponse, { mensaje: 'CC015C' });
  return {
    ...r,
    estadoNcts: ncts.success ? ncts.estado : null,
    circuitoNcts: ncts.success ? ncts.circuito : null,
    fechaLimiteLlegada: ncts.success ? ncts.fechas.limiteLlegada : null
  };
}

/** Envia un mensaje NCTS del operador y lee su *Sal oficial. */
async function _enviarNcts(mensaje, soapXML, mrn) {
  logger.info(`[AEAT] NCTS ${mensaje}${mrn ? ` MRN=${mrn}` : ''}`);
  const response = await aeatTransport.sendSoap(soapXML, ENDPOINTS_NCTS[mensaje]);
  return { ...interpretarRespuestaNcts(response.data, { mensaje, mrn }), requestXML: soapXML };
}

/** NIF del firmante (el tenant que presenta): remitente de CC013/CC014/CC170. */
async function _remitenteNcts(transit, ctx) {
  const tenant = await _tenantDe(transit, ctx);
  return { tenant, sender: _firmanteDelTenant(tenant).eori };
}

/**
 * Modificacion de la predeclaracion (CC013C). Solo en estado PA; lleva la
 * declaracion entera con los datos ya cambiados en `transit`.
 */
async function submitNCTSAmendment(transit, ctx = {}) {
  const { tenant, sender } = await _remitenteNcts(transit, ctx);
  const soapXML = buildCC013AmendmentXML({
    ..._datosNCTS(transit, tenant),
    // Una modificacion solo existe sobre una predeclaracion, y el tipo no puede
    // cambiar respecto del CC015C (guia 11.1).
    additionalDeclarationType: 'D',
    mrn: transit.mrn,
    messageSender: sender
  });
  return _enviarNcts('CC013C', soapXML, transit.mrn);
}

/** Solicitud de invalidacion (CC014C). Solo en estado PA o PG. */
async function submitNCTSInvalidation(transit, { motivo } = {}, ctx = {}) {
  const { tenant, sender } = await _remitenteNcts(transit, ctx);
  const soapXML = buildCC014InvalidationXML({
    mrn: transit.mrn,
    officeOfDeparture: transit.departureOffice?.code,
    holderEORI: _titularNCTS(transit, tenant),
    motivo,
    sender
  });
  return _enviarNcts('CC014C', soapXML, transit.mrn);
}

/**
 * Presentacion de las mercancias de una predeclaracion (CC170C). Solo en PA.
 * La ubicacion es la que se indique al presentar, la del transito o, solo en
 * PRE, la de pruebas.
 */
async function submitNCTSPresentation(transit, { locationAuthorisationNumber } = {}, ctx = {}) {
  const { tenant, sender } = await _remitenteNcts(transit, ctx);
  const soapXML = buildCC170PresentationXML({
    lrn: transit.lrn,
    officeOfDeparture: transit.departureOffice?.code,
    holderEORI: _titularNCTS(transit, tenant),
    locationAuthorisationNumber: locationAuthorisationNumber || transit.locationAuthorisationNumber || (_esPRE() ? NCTS_PRE.ubicacion : ''),
    sender
  });
  return _enviarNcts('CC170C', soapXML, transit.mrn);
}

/**
 * Enviar declaracion ENS/ICS2
 */
async function submitENS(ensDeclaration, ctx = {}) {
  const firmante = _firmanteDelTenant(await _tenantDe(ensDeclaration, ctx));
  const carrier = ensDeclaration.carrier || {};
  const cons = ensDeclaration.consignment || {};
  const modeMap = { 'AIR': '4', 'SEA': '1', 'ROAD': '3', 'RAIL': '2', '1': '1', '2': '2', '3': '3', '4': '4' };

  // Construir houseConsignments desde goods (envio directo) o houseConsignments (grupaje)
  let houses = [];
  if (ensDeclaration.houseConsignments && ensDeclaration.houseConsignments.length > 0) {
    houses = ensDeclaration.houseConsignments.map(h => ({
      grossMass: h.grossMass || 0,
      numberOfPackages: h.numberOfPackages || 1,
      placeOfLoading: h.placeOfLoading || '',
      placeOfUnloading: h.placeOfUnloading || '',
      consignor: {
        name: h.consignor?.name || h.consignor?.address?.name || '',
        street: h.consignor?.street || h.consignor?.address?.street || '',
        city: h.consignor?.city || h.consignor?.address?.city || '',
        postcode: h.consignor?.postcode || h.consignor?.address?.postcode || '',
        country: h.consignor?.country || h.consignor?.address?.country || ''
      },
      consignee: {
        name: h.consignee?.name || h.consignee?.address?.name || '',
        street: h.consignee?.street || h.consignee?.address?.street || '',
        city: h.consignee?.city || h.consignee?.address?.city || '',
        postcode: h.consignee?.postcode || h.consignee?.address?.postcode || '',
        country: h.consignee?.country || h.consignee?.address?.country || 'ES'
      },
      goodsDescription: h.goodsDescription || h.goods?.[0]?.description || '',
      commodityCode: h.commodityCode || h.goods?.[0]?.commodityCode || '',
      marksOfPackages: h.marksOfPackages || h.goods?.[0]?.marksOfPackages || 'N/M'
    }));
  } else if (ensDeclaration.goods && ensDeclaration.goods.length > 0) {
    // Envio directo: convertir goods a un solo houseConsignment
    // consignor/consignee pueden estar a nivel raiz del documento
    const rootConsignor = ensDeclaration.consignor || cons.consignor || {};
    const rootConsignee = ensDeclaration.consignee || cons.consignee || {};
    const totalGross = ensDeclaration.goods.reduce((s, g) => s + (g.grossMass || g.grossWeight || 0), 0);
    const totalPkgs = ensDeclaration.goods.reduce((s, g) => s + (g.numberOfPackages || g.packages || 1), 0);
    houses = [{
      grossMass: totalGross || cons.grossMass || 0,
      numberOfPackages: totalPkgs || cons.numberOfPackages || 1,
      placeOfLoading: cons.placeOfLoading || ensDeclaration.placeOfLoading || ((rootConsignor.country || rootConsignor.address?.country || 'CN') + 'ZZZ'),
      placeOfUnloading: cons.placeOfUnloading || ensDeclaration.placeOfUnloading || 'ESZZZ',
      consignor: {
        name: rootConsignor.name || '',
        street: rootConsignor.address?.street || rootConsignor.street || '',
        city: rootConsignor.address?.city || rootConsignor.city || '',
        postcode: rootConsignor.address?.postcode || rootConsignor.postcode || '',
        country: rootConsignor.address?.country || rootConsignor.country || ''
      },
      consignee: {
        name: rootConsignee.name || '',
        street: rootConsignee.address?.street || rootConsignee.street || '',
        city: rootConsignee.address?.city || rootConsignee.city || '',
        postcode: rootConsignee.address?.postcode || rootConsignee.postcode || '',
        country: rootConsignee.address?.country || rootConsignee.country || 'ES'
      },
      goodsDescription: ensDeclaration.goods[0].description || cons.goodsDescription || '',
      commodityCode: ensDeclaration.goods[0].commodityCode || ensDeclaration.goods[0].taricCode || ensDeclaration.goods[0].hsCode || '',
      marksOfPackages: ensDeclaration.goods[0].marksOfPackages || ensDeclaration.goods[0].packages?.marks || 'N/M'
    }];
  }

  const soapXML = buildENSDeclarationXML({
    test: process.env.AEAT_ENVIRONMENT !== 'production',
    lrn: ensDeclaration.lrn || '',
    // Remitente del mensaje: el declarante que firma, NO el transportista (CC316A
    // "Message Sender is not valid" si se envia el EORI de un transportista ajeno).
    senderEORI: firmante.eori,
    carrierEORI: carrier.eori || '',
    entryOffice: ensDeclaration.entryOffice?.code || 'ES002801',
    transportMode: modeMap[ensDeclaration.transportMode] || ensDeclaration.transportMode || '3',
    transportId: ensDeclaration.transportMeans?.identification || carrier.vehicleId || '',
    transportCountry: ensDeclaration.transportMeans?.nationality || '',
    consignment: { containerNumber: cons.containerNumber || '' },
    houseConsignments: houses
  });

  logger.info(`[AEAT-SUBMIT] ENS XML generado: ${soapXML.length} bytes, ${houses.length} houses`);
  return _sendToAEAT(soapXML, '/wlpl/inwinvoc/es.aeat.dit.adu.aden.enswsv5.IE315V5SOAP');
}

/**
 * Enviar solicitud PUE SOIVRE
 */
async function submitPUE(pueRequest) {
  // SOIVRE MRNPartida = MRN(18) + partida(4) + claveZeta(1) = 23 chars exactos.
  // LUCI almacena claveZeta de 5 chars (partida 4 + zeta 1), ya es el sufijo esperado.
  // Si el MRN trae sufijo de tipo (H1/H7), quedarnos con los primeros 18 chars.
  const rawMRN = pueRequest.declarationMRN || '';
  const mrn18 = rawMRN.slice(0, 18);
  const claveSuffix = (pueRequest.claveZeta || '00001').padStart(5, '0').slice(-5);
  const mrnPartida23 = mrn18 + claveSuffix;

  // CodCice / CodPi pueden venir como objeto o como string directo (por ejemplo
  // desde un test E2E). Tolerar ambos formatos.
  const cice = typeof pueRequest.codCice === 'string'
    ? pueRequest.codCice
    : (pueRequest.codCice?.code || '');
  const pi = typeof pueRequest.codPi === 'string'
    ? pueRequest.codPi
    : (pueRequest.codPi?.code || '');

  const soapXML = buildSOIVREAltaXML({
    test: process.env.AEAT_ENVIRONMENT !== 'production',
    mrnPartida: mrnPartida23,
    tipoDocumento: pueRequest.tipoDocumento || 'DUA',
    codCice: cice,
    codPi: pi,
    unidadesMercancia: pueRequest.merchandiseUnit || 'PCE',
    cantidadMercancia: pueRequest.merchandiseQuantity || 0,
    correoElectronico: pueRequest.contactEmail || '',
    tipoDeclaracion: pueRequest.declarationTypeSoivre || 'Expediente SOIVRE nuevo',
    codigoSoivreProducto: pueRequest.codigoSoivreProducto || '',
    certificadoCOM: pueRequest.certificates?.com || 'Declaracion Normal',
    certificadoROHS: pueRequest.certificates?.rohs || '',
    certificadoRAEE: pueRequest.certificates?.raee || '',
    numeroRIIRAEE: pueRequest.riiNumbers?.raee || '',
    numeroRIIPyA: pueRequest.riiNumbers?.pya || '',
    especificidades: pueRequest.specificities || []
  });
  return _sendToAEAT(soapXML, '/wlpl/AD44-JDIT/ws/rohs/ROHSsolicitudV1SOAP');
}

/**
 * Consultar estado de declaracion por MRN
 */
async function queryStatus(mrn) {
  const soapXML = buildQueryImportXML(mrn, {
    test: process.env.AEAT_ENVIRONMENT !== 'production'
  });
  return _sendToAEAT(soapXML, '/wlpl/inwinvoc/es.aeat.dit.adu.adip.ws.ConsultaImportacionV2SOAP');
}

/**
 * Cancel H1 declaration
 */
async function cancelH1(data) {
  data.test = process.env.AEAT_ENVIRONMENT !== 'production';
  const xml = buildH1CancelXML(data);
  logger.info(`[AEAT] Cancelling H1: MRN=${data.mrn}`);
  return _sendToAEAT(xml, '/wlpl/inwinvoc/es.aeat.dit.adu.adip.ws.AnulaImportacionV1SOAP');
}

/**
 * Ubicaciones de RECEPCION de tránsitos que Hacienda dio de alta en PRE, por
 * recinto. El CC007 exige que el recinto de la ubicación coincida con el de la
 * aduana de destino (errorReason 2074), asi que no vale un unico default: la
 * '2801AAAAAC' del IE015 es de expedicion y ademas es privada de otro operador
 * (errorReason 2070 si la usamos nosotros).
 */
const UBICACIONES_RECEPCION_PRE = {
  '2901': '2901MLG005',
  '2911': '2911ADTPRU'
};

// Autorizacion ACE de destinatario autorizado que Hacienda dio de alta en PRE.
const AUTORIZACION_RECEPCION_PRE = 'ESACE02026000008';

/**
 * NCTS Arrival notification (CC007)
 *
 * Tres datos que el CC007 exige no viven en el tránsito y en PRE se rellenan con
 * los valores de prueba de Hacienda; en produccion se dejan vacios y el builder
 * falla nombrando el que falte, en vez de inventar una autorizacion ajena:
 *   - authorisationNumber: la ubicacion autorizada de llegada, del recinto de la
 *     aduana de destino (typeOfLocation B + qualifier Y lo hacen obligatorio).
 *   - authorisationReference: la autorizacion ACE de destinatario autorizado.
 *   - numeroSumariaRecepcion: la sumaria previa del recinto, formato ADDS
 *     RRRR + ultimo digito del anyo + 6 digitos.
 */
async function submitNCTSArrival(data) {
  const isPRE = process.env.AEAT_ENVIRONMENT !== 'production';
  data.test = isPRE;

  // El recinto son los 4 ultimos digitos del codigo de aduana ('ES002901' -> '2901').
  const recinto = String(data.officeOfDestination || '').slice(-4);

  if (isPRE) {
    data.authorisationNumber = data.authorisationNumber || UBICACIONES_RECEPCION_PRE[recinto] || '';
    data.authorisationReference = data.authorisationReference || AUTORIZACION_RECEPCION_PRE;
    data.numeroSumariaRecepcion = data.numeroSumariaRecepcion
      || (recinto ? `${recinto}${String(new Date().getFullYear()).slice(-1)}000001` : '');
  }

  const xml = buildCC007ArrivalXML(data);
  logger.info(`[AEAT] NCTS Arrival: MRN=${data.mrn}`);
  return _sendToAEAT(xml, '/wlpl/ADTR-JDIT/ws/ncts5/CC007CV1SOAP');
}

/**
 * NCTS Unloading remarks (CC044)
 */
async function submitNCTSUnloading(data) {
  data.test = process.env.AEAT_ENVIRONMENT !== 'production';
  const xml = buildCC044UnloadingXML(data);
  logger.info(`[AEAT] NCTS Unloading: MRN=${data.mrn}`);
  return _sendToAEAT(xml, '/wlpl/ADTR-JDIT/ws/ncts5/CC044CV1SOAP');
}

/**
 * ENS Amendment (IE313)
 */
async function submitENSAmendment(data) {
  // Remitente del mensaje: el declarante que firma (el tenant), sin literal.
  if (!data.senderEORI) {
    data.senderEORI = _firmanteDelTenant(await _tenantDe({ tenantId: data.tenantId })).eori;
  }
  data.test = process.env.AEAT_ENVIRONMENT !== 'production';
  const xml = buildIE313AmendmentXML(data);
  logger.info(`[AEAT] ENS Amendment: MRN=${data.mrn}`);
  return _sendToAEAT(xml, '/wlpl/inwinvoc/es.aeat.dit.adu.aden.enswsv5.IE313V5SOAP');
}

/**
 * ENS Cancellation (IE314)
 *
 * La anulacion de una sumaria no tenia envio: ensService generaba un CC328C
 * (que es el acuse de registro de AEAT, no una anulacion) y lo guardaba en la
 * declaracion sin mandarlo a nadie. Para AEAT la sumaria seguia viva con su MRN.
 */
async function submitENSCancellation(data) {
  if (!data.declarantEORI) {
    const firmante = _firmanteDelTenant(await _tenantDe({ tenantId: data.tenantId }));
    data.declarantEORI = firmante.eori;
    data.declarantName = data.declarantName || firmante.nombre || '';
  }
  data.test = process.env.AEAT_ENVIRONMENT !== 'production';
  const xml = buildIE314CancelXML(data);
  logger.info(`[AEAT] ENS Cancellation: MRN=${data.mrn}`);
  return _sendToAEAT(xml, '/wlpl/inwinvoc/es.aeat.dit.adu.aden.enswsv5.IE314V5SOAP');
}

module.exports = {
  servicioH1,
  prepararH1Cau,
  enviarH1Cau,
  consultarH1Cau,
  anularH1Cau,
  activarH1Cau,
  consultarSumaria,
  submitH1,
  submitH7,
  submitAES,
  submitNCTS,
  submitENS,
  submitPUE,
  queryStatus,
  cancelH1,
  submitNCTSArrival,
  submitNCTSUnloading,
  submitNCTSAmendment,
  submitNCTSInvalidation,
  submitNCTSPresentation,
  submitENSAmendment,
  submitENSCancellation
};
