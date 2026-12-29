const mongoose = require('mongoose');
const { Expedition } = require('../models');
const logger = require('../config/logger');
const aiService = require('../services/aiService');
const { ensureSameTenant, filtroTenantOPlataforma } = require('../utils/tenantGuard');
const h1Generator = require('../services/forms/h1Generator');
const aesGenerator = require('../services/forms/aesGenerator');
const h7Generator = require('../services/forms/h7Generator');
const Tenant = require('../models/Tenant');
const { ErrorValidacion, exigirIdentificacion, declarantePara, formaRepresentacionDe, eoriDe } = require('../services/forms/identificadorAduanero');
const { cambioDelExpediente, divisaDelExpediente } = require('../services/divisas/cambioDelExpediente');
const { tipoOficial } = require('../services/divisas/tiposCambioOficiales');
const { esDepositoH2, aplicarH2AVistaPrevia, SERVICIO_H2 } = require('../services/aeat/depositoH2');
const { catalogoGibraltar } = require('../services/aeat/gibraltarH1');
const { datosRegimenDe, datosRegimenRecibidos, clientesPorPartidaRecibidos, regimenDePartidas, regimenDePartidasRecibido } = require('../services/aeat/datosRegimenH1');
const { ESTADOS_DE_DESTINO, REGIONES_DE_DESTINO } = require('../services/aeat/ivaIntracomunitario');
const { aplicarCauAVistaPrevia, vistaPreviaProvisional } = require('../services/aeat/h1CauVistaPrevia');
const { anulablePorServicio } = require('../services/aeat/h1CauAnulacion');
const { avisoAduanaDistinta, avisoUbicacionDistinta, ubicacionDe, garantiaDeclarada } = require('../services/aeat/h1CauData');
const { avisoLugarDeEntrega } = require('../services/forms/lugarDeEntrega');
const { PREFERENCIAS_H1, avisosDelH1, DOCUMENTO_TRANSPORTE, tipoDocumentoTransporte, documentoPropuestoPorElModo } = require('../services/aeat/h1CauReglas');
const { liquidacionDeclarada, compararLiquidacion } = require('../services/aeat/h1CauLiquidacion');
const { MODOS_ACTIVACION } = require('../services/aeat/h1CauActivacion');
const { gastosQueSeSuman, gastoDe, cambiosDeLosGastos } = require('../services/forms/gastosHastaLaFrontera');
const { transporteTrasLaEntrada, CODIGOS_OPCIONALES, CONCEPTOS_BASE_IVA } = require('../services/forms/ajustesDelValor');
const { verificarSumariaConAeat, esGrupaje, CODIGO_ERROR: CODIGO_GRUPAJE } = require('../services/forms/grupajeLcl');
const { yaPresentada } = require('../services/declaracionPresentada');
const { combinacionH1, adicionalH1, normalizarRegimen, regimenDelExpediente, catalogoH1 } = require('../config/regimenesH1');

/** Sin grupaje y sin sumaria registrada no hay nada que comprobar ni que consultar. */
const hayQueComprobarSumaria = (expedition) =>
  esGrupaje(expedition) || Boolean(String(expedition?.transport?.summaryDeclaration?.number || '').trim());

/**
 * Comprueba la declaracion sumaria del expediente antes del H1: la consulta en
 * la AEAT y, en un grupaje (LCL), decide si se puede seguir. El resultado de la
 * consulta se guarda en el expediente aunque acabe en bloqueo, para que el
 * agente vea lo que respondio la AEAT.
 *
 * @returns {Promise<string|null>} motivo del bloqueo, o null si se puede seguir
 */
const comprobarSumaria = async (expedition, tenant) => {
  const resultado = await verificarSumariaConAeat(expedition, {
    consultar: (referencia) => aeatSubmitService.consultarSumaria(expedition, referencia, { tenant })
  });

  if (resultado.consulta && expedition.transport?.summaryDeclaration) {
    expedition.transport.summaryDeclaration.aeat = resultado.consulta;
    await Expedition.updateOne(
      { _id: expedition._id },
      { $set: { 'transport.summaryDeclaration.aeat': resultado.consulta } }
    );
  }
  if (resultado.aviso) logger.warn(`[Sumaria] ${expedition.expeditionId}: ${resultado.aviso}`);

  return resultado.bloqueo;
};

/** Lanza ErrorValidacion (422) si la sumaria impide seguir con el H1. */
const exigirSumaria = async (expedition, tenant) => {
  const bloqueo = await comprobarSumaria(expedition, tenant);
  if (bloqueo) throw new ErrorValidacion(bloqueo, { code: CODIGO_GRUPAJE });
};
const aeatSubmitService = require('../services/aeat/aeatSubmitService');
const { vistaPreviaAes } = require('../services/aeat/vistaPreviaAes');
const { normalizarAes, normalizarContenedores } = require('../services/aeat/datosAesFormulario');
const channelService = require('../services/channelService');
const { simulacionPermitida, MENSAJE_SIMULACION_NO_PERMITIDA } = require('../utils/simulacionAduanas');

/**
 * Tenant del expediente: de el salen el declarante y su EORI. Se carga una vez
 * por peticion (ensureSameTenant ya comprobo que el expediente es del usuario).
 */
const tenantDelExpediente = (expedition) =>
  expedition?.tenantId ? Tenant.findById(expedition.tenantId).lean() : null;

/**
 * Un EORI que falta no es un 500: es 422 con el mensaje que dice donde
 * completarlo. Devuelve true si respondio.
 */
const responderSiFaltaIdentificacion = (res, error) => {
  if (!(error instanceof ErrorValidacion)) return false;
  res.status(422).json({
    success: false,
    error: error.message,
    code: error.code,
    quien: error.quien || null,
    // Lista de datos por completar (H1 CAU).
    faltan: error.faltan || undefined
  });
  return true;
};

/**
 * Con el servicio CAU activado, la declaracion generada muestra lo que de
 * verdad se enviara a la AEAT (aduanas, ubicacion, documentos y el XML del
 * mensaje CC415A). Si aun faltan datos para presentar, se deja la vista previa
 * del generador: la tarjeta de datos del H1 ya dice que falta.
 */
async function ajustarVistaPreviaAlServicio(expedition, tenant, aduanaElegida) {
  if (aeatSubmitService.servicioH1(tenant) !== 'cau' || !expedition.declaration?.h1Data) return;
  try {
    const preparado = await aeatSubmitService.prepararH1Cau(expedition, { tenant });
    const esH2 = esDepositoH2(expedition.declaration);
    expedition.declaration.h1Data = (esH2 ? aplicarH2AVistaPrevia : aplicarCauAVistaPrevia)(expedition.declaration.h1Data, preparado.datos);
    expedition.declaration.customsOffice = esH2 ? preparado.datos.aduana : preparado.datos.aduanaImportacion;
    // El XML es el del mensaje CAU; al presentar se prepara de nuevo con su propio identificador.
    expedition.declaration.xmlContent = preparado.requestXML;
  } catch (error) {
    if (!(error instanceof ErrorValidacion)) throw error;
    expedition.declaration.h1Data = vistaPreviaProvisional(expedition.declaration.h1Data, {
      expedition, declarante: declarantePara(expedition, tenant), faltan: error.faltan || [error.message], tenant, conCodigoAdicional: error.conCodigoAdicional
    });
    // La aduana que deduce el generador no la ha elegido nadie: se deja la del expediente.
    expedition.declaration.customsOffice = expedition.declaration.h1Data.declarationHeader.customsOfficePresentation || aduanaElegida || undefined;
  }
}

const AMBITOS_AUTORIZACION = ['global', 'OCRE', 'OSRE'];

/**
 * Estado de la declaracion presentada por el servicio CAU (el de la ultima
 * consulta o, si no hay, el de la respuesta al presentar) y si se puede anular
 * por servicio web: solo lo que aun no esta activado.
 */
const estadoCau = (expedition) => {
  const r = expedition.declaration?.aeatResponse;
  if (!expedition.declaration?.mrn || r?.servicio !== 'CC415AV1') return null;
  return r.consulta?.estado?.operacionRegistrada || r.responseCode || null;
};
/**
 * Lo que liquida la AEAT frente a lo que declaro LUCI, y los certificados que
 * exige. Manda la ultima consulta si trae la liquidacion por partida; si no,
 * la respuesta al presentar. Null si no se presento por el servicio CAU.
 */
function liquidacionAeatDe(expedition) {
  if (estadoCau(expedition) === null) return null;
  const r = expedition.declaration.aeatResponse;
  const consulta = r.consulta || {};
  const deConsulta = consulta.liquidacion?.partidas?.length > 0;
  const deLaPresentacion = r.liquidacion?.partidas?.length > 0;
  const fuente = deConsulta ? 'consulta' : (deLaPresentacion ? 'presentacion' : null);
  const liquidacion = deConsulta ? consulta.liquidacion : r.liquidacion;
  // Las consultas guardadas antes de leer los certificados como al presentar los traen en una lista.
  const certificados = (consulta.certificados && !Array.isArray(consulta.certificados) ? consulta.certificados : null) || r.certificados || null;
  return {
    fuente,
    fecha: deConsulta ? consulta.consultadoEn || null : r.timestamp || null,
    comparacion: fuente ? compararLiquidacion(liquidacionDeclarada(expedition.declaration.cauEnvio?.requestXML), liquidacion) : null,
    certificados
  };
}

// Estado 63: «Declaracion completa pendiente de activar» (Separata 30).
const PREDECLARACION_PENDIENTE = '63';

/** Predeclaracion presentada: modo, numero de registro y si espera a que el usuario la active. */
const predeclaracionDe = (expedition) => {
  const p = expedition.declaration?.predeclaracion;
  if (!p) return null;
  return { modo: p.modo, numeroRegistro: p.numeroRegistro, pendiente: estadoCau(expedition) === PREDECLARACION_PENDIENTE, activadaEn: p.activadaEn || null };
};

const anulacionDe = (expedition) => {
  const estado = estadoCau(expedition);
  return { presentada: estado !== null, anulable: estado !== null && anulablePorServicio(estado) };
};

const DIVISA = /^[A-Z]{3}$/;
const IMPORTE_MAXIMO = 1e12;

/**
 * Divisa de la factura y si el BCE no la cotiza (entonces hay que indicar el
 * cambio aplicado). Con divisas mezcladas o sin poder consultar, no se sabe.
 */
async function divisaDeLaFactura(expedition) {
  let divisa;
  try { divisa = divisaDelExpediente(expedition); } catch { return { divisa: null, sinTipoBce: false }; }
  if (divisa === 'EUR') return { divisa, sinTipoBce: false };
  try {
    return { divisa, sinTipoBce: !(await tipoOficial(divisa)) };
  } catch (error) {
    logger.warn(`[Divisas] No se pudo saber si el BCE cotiza ${divisa}: ${error.message}`);
    return { divisa, sinTipoBce: false };
  }
}

/** Campos de `declaration` que elige la agente y que generar el H1 no debe borrar. */
const CAMPOS_DE_LA_AGENTE = ['paymentMethod', 'guaranteeGRN', 'goodsLocation', 'officeOfExit', 'regionOfDestination', 'datosRegimen'];
function datosDeLaAgente(declaration) {
  const previa = declaration?.toObject ? declaration.toObject() : (declaration || {});
  const elegidos = Object.fromEntries(CAMPOS_DE_LA_AGENTE.filter((c) => previa[c]).map((c) => [c, previa[c]]));
  // Un envio que quedo sin respuesta pudo registrarse en la AEAT: se conserva
  // para reenviar ese mismo mensaje y no presentar un duplicado.
  return previa.cauEnvio && !previa.cauEnvio.respondido ? { ...elegidos, cauEnvio: previa.cauEnvio } : elegidos;
}

/**
 * Aduana que eligio la agente o, si no, la del recinto donde esta la mercancia:
 * los 4 primeros caracteres de la ubicacion son los 4 ultimos de la aduana.
 * Undefined si no se conoce: no se deduce ni se rellena con una por defecto.
 */
function aduanaConocida(expedition) {
  const { customsOffice, goodsLocation } = expedition.declaration || {};
  if (customsOffice) return customsOffice;
  const ubicacion = String(goodsLocation || expedition.transport?.summaryDeclaration?.aeat?.location || '').trim().toUpperCase();
  return /^(ES00)?\d{4}[A-Z0-9]{6}$/.test(ubicacion) ? `ES00${ubicacion.slice(-10, -6)}` : undefined;
}

const NO_GENERAR_OTRA = 'no se puede generar otra. Para presentar una nueva, antes hay que anular la presentada.';
const NO_MODIFICAR = 'sus datos ya no se pueden cambiar, porque dejarían de coincidir con lo que tiene la aduana. Para corregirla, antes hay que anularla.';

/**
 * Generar de nuevo una declaracion presentada borraba el MRN y permitia
 * presentar un duplicado (UAT 26/12/2026). Responde 409 y devuelve true.
 */
function responderSiYaPresentada(res, expedition, motivo = NO_GENERAR_OTRA) {
  if (!yaPresentada(expedition)) return false;
  const { type, mrn } = expedition.declaration;
  res.status(409).json({
    success: false,
    code: 'DECLARACION_YA_PRESENTADA',
    error: `La declaración ${type || ''} de este expediente ya está presentada${mrn ? ` (MRN ${mrn})` : ''}: ${motivo}`.replace('  ', ' '),
    mrn: mrn || null
  });
  return true;
}

/** Datos del expediente que solo existen para presentar el H1. */
const datosH1De = (expedition, factura = { divisa: 'EUR', sinTipoBce: false }) => {
  const incoterm = String(expedition.incoterm?.code || '').toUpperCase();
  const flete = gastoDe(expedition, 'freight');
  const seguro = gastoDe(expedition, 'insurance');
  const trasLaEntrada = gastoDe(expedition, 'freightAfterEntry');
  return {
    invoiceNumber: expedition.invoiceNumber || '',
    exporterPostalCode: expedition.exporter?.postalCode || '',
    vehicleNationality: expedition.transport?.vehicleNationality || '',
    // Tipo del documento de transporte: el guardado y, si no hay, el que LUCI propone por el modo.
    transportDocumentNumber: expedition.transport?.documentNumber || '',
    transportDocumentType: tipoDocumentoTransporte(expedition) ? String(expedition.transport.documentType).trim().toUpperCase() : '',
    transportDocumentTypeProposed: tipoDocumentoTransporte(expedition) ? null : documentoPropuestoPorElModo(expedition),
    transportDocumentTypes: DOCUMENTO_TRANSPORTE,
    dispatchAuthorizationScope: expedition.representative?.dispatchAuthorizationScope || 'global',
    // Forma de pago del expediente; vacia = la de Ajustes de la agencia.
    paymentMethod: expedition.declaration?.paymentMethod || '',
    // Que gastos hasta la UE hay que sumar al valor en aduana segun el incoterm.
    incoterm,
    gastosASumar: gastosQueSeSuman(incoterm),
    freightAmount: flete ? flete.importe : null,
    freightCurrency: flete?.divisa || expedition.costs?.freight?.currency || 'EUR',
    insuranceAmount: seguro ? seguro.importe : null,
    insuranceCurrency: seguro?.divisa || expedition.costs?.insurance?.currency || 'EUR',
    // Transporte desde la entrada en la UE incluido en el precio (deduccion BA):
    // 'exigir' con DAP/DPU/DDP, 'admitir' con los C, null con E y F.
    transporteTrasLaEntrada: transporteTrasLaEntrada(incoterm),
    freightAfterEntryAmount: trasLaEntrada ? trasLaEntrada.importe : null,
    freightAfterEntryCurrency: trasLaEntrada?.divisa || expedition.costs?.freightAfterEntry?.currency || 'EUR',
    // Otros ajustes del valor (CL265) y los codigos que se admiten.
    otherAdjustments: (expedition.costs?.otherAdjustments || []).map((a) => ({ code: a.code, amount: a.amount, currency: a.currency || 'EUR' })),
    codigosDeAjuste: CODIGOS_OPCIONALES,
    // Gastos a añadir a la base del IVA (THC, T3…; codigo CA) y sus conceptos.
    vatAdditions: (expedition.costs?.vatAdditions || []).map((a) => ({ concept: a.concept, amount: a.amount, currency: a.currency || 'EUR' })),
    conceptosBaseIva: CONCEPTOS_BASE_IVA,
    // Divisa que el BCE no cotiza: se declara en euros con el cambio que indique el usuario (1017).
    invoiceCurrency: factura.divisa,
    invoiceCurrencyWithoutBce: factura.sinTipoBce,
    appliedExchangeRate: factura.divisa && expedition.appliedExchangeRate?.currency === factura.divisa
      ? Number(expedition.appliedExchangeRate.rate) || null : null,
    // Regimen (D.E. 1/10) como codigo de cuatro cifras: lo guardado antes es 40 + 00.
    procedure: regimenDelExpediente(expedition.declaration),
    additionalProcedure: adicionalGuardado(expedition.declaration?.additionalProcedure),
    preference: expedition.declaration?.preference || '100',
    preferenciasAdmitidas: PREFERENCIAS_H1,
    // Recinto y almacen (diez caracteres): el escrito en el expediente o el de la sumaria.
    goodsLocation: (ubicacionDe(expedition) || '').slice(4),
    regionOfDestination: expedition.declaration?.regionOfDestination || '',
    // Lo que pide el regimen elegido (42 y 63: numeros de IVA y Estado de destino).
    datosRegimen: datosRegimenDe(expedition.declaration),
    expedidoEnGibraltar: String(expedition.exporter?.country || '').toUpperCase() === 'GI',
    clientesIva: Object.fromEntries((expedition.goods || []).map((g) => [String(g._id), g.ivaCliente || ''])),
    regimenPartidas: regimenDePartidas(expedition.goods),
    partidas: (expedition.goods || []).map((g, i) => ({ id: String(g._id), numero: g.itemNumber || i + 1, descripcion: g.descriptionEs || g.description || '' })),
    estadosDeDestino: ESTADOS_DE_DESTINO,
    regionesDeDestino: REGIONES_DE_DESTINO
  };
};

/** Adicional guardado para el formulario: '000', '00' o vacio = ninguno. */
function adicionalGuardado(valor) {
  const codigo = String(valor || '').trim().toUpperCase();
  return /^0*$/.test(codigo) ? '' : codigo;
}

/**
 * Regimen (D.E. 1/10) y regimen adicional (D.E. 1/11) recibidos: solo codigos
 * del catalogo oficial (config/regimenesH1).
 * @returns {{ errores: string[], cambios: Object<string, string|undefined> }}
 */
function regimenRecibido(body) {
  const errores = [];
  const cambios = {};
  if (body.procedure !== undefined) {
    const combinacion = typeof body.procedure === 'string' ? combinacionH1(body.procedure) : null;
    if (!combinacion) {
      const codigo = typeof body.procedure === 'string' ? normalizarRegimen(body.procedure) : null;
      if (codigo?.startsWith('82')) {
        // AEAT, Informacion complementaria H1 v3.26, separata 26: solo tipo CO.
        errores.push('El régimen 82 (salida de un depósito distinto del aduanero) se declara con el tipo CO, que LUCI aún no presenta: haz esta declaración fuera de LUCI');
        return { errores, cambios };
      }
      const leido = codigo ? `${codigo.slice(0, 2)}.${codigo.slice(2)}` : 'recibido';
      errores.push(`El régimen ${leido} no está entre las combinaciones admitidas en el H1 (régimen solicitado + precedente, p. ej. 40.00)`);
    } else {
      cambios['declaration.regime'] = combinacion.solicitado;
      cambios['declaration.previousRegime'] = combinacion.precedente;
    }
  }
  if (body.additionalProcedure !== undefined) {
    const valor = typeof body.additionalProcedure === 'string' ? body.additionalProcedure.trim() : null;
    if (valor === '') cambios['declaration.additionalProcedure'] = '000';
    else if (valor && adicionalH1(valor)) cambios['declaration.additionalProcedure'] = adicionalH1(valor).codigo;
    else errores.push(`El régimen adicional ${String(valor || '').slice(0, 3).toUpperCase() || 'recibido'} no está en la lista oficial de códigos del H1`);
  }
  return { errores, cambios };
}

/** Preferencia, ubicacion de las mercancias, documento de transporte y provincia de destino recibidos. */
function destinoRecibido(body) {
  const errores = [];
  const cambios = {};
  const leer = (campo) => String(body[campo] ?? '').trim().toUpperCase();
  if (body.preference !== undefined) {
    if (PREFERENCIAS_H1[leer('preference')]) cambios['declaration.preference'] = leer('preference');
    else errores.push('El código de preferencia no está en la lista oficial del H1 (100, 200, 300, 400…)');
  }
  if (body.goodsLocation !== undefined) {
    const ubicacion = leer('goodsLocation').replace(/\s/g, '');
    if (ubicacion && !/^(ES00)?[A-Z0-9]{10}$/.test(ubicacion)) errores.push('La ubicación de las mercancías son diez caracteres: recinto (4) y almacén (6)');
    else cambios['declaration.goodsLocation'] = ubicacion ? ubicacion.slice(-10) : undefined;
  }
  if (body.transportDocumentType !== undefined) {
    const tipo = leer('transportDocumentType');
    if (tipo && !Object.hasOwn(DOCUMENTO_TRANSPORTE, tipo)) errores.push(`El tipo del documento de transporte es ${Object.keys(DOCUMENTO_TRANSPORTE).join(', ')}`);
    else cambios['transport.documentType'] = tipo || undefined;
  }
  if (body.transportDocumentNumber !== undefined) {
    const numero = typeof body.transportDocumentNumber === 'string' ? body.transportDocumentNumber.trim() : null;
    if (numero === null || numero.length > 70) errores.push('El número del documento de transporte admite hasta 70 caracteres');
    else cambios['transport.documentNumber'] = numero || undefined;
  }
  if (body.regionOfDestination !== undefined) {
    const provincia = leer('regionOfDestination');
    if (provincia && !/^(0[1-9]|[1-4]\d|5[0-2])$/.test(provincia)) errores.push('La provincia de destino es un código de dos cifras, del 01 al 52');
    else cambios['declaration.regionOfDestination'] = provincia || undefined;
  }
  return { errores, cambios };
}

/**
 * Importe recibido: '' o null lo borra; si no, numero >= 0 con `decimales`.
 * @returns {{ ok: boolean, valor?: number|null }}
 */
function importeRecibido(v, decimales = 2) {
  if (v === undefined) return { ok: true };
  if (v === null || v === '') return { ok: true, valor: null };
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > IMPORTE_MAXIMO) return { ok: false };
  return { ok: true, valor: Number(n.toFixed(decimales)) };
}

/** Errores de los gastos recibidos y cambios a aplicar en `costs`. */
function gastosRecibidos(body) {
  const errores = [];
  const cambios = {};
  const pares = [
    ['freight', 'flete', body.freightAmount, body.freightCurrency],
    ['insurance', 'seguro', body.insuranceAmount, body.insuranceCurrency],
    ['freightAfterEntry', 'transporte desde la entrada en la UE', body.freightAfterEntryAmount, body.freightAfterEntryCurrency]
  ];
  for (const [campo, nombre, importe, divisa] of pares) {
    const leido = importeRecibido(importe);
    if (!leido.ok) errores.push(`El importe del ${nombre} debe ser un número igual o mayor que 0`);
    else if (leido.valor !== undefined) cambios[`costs.${campo}.amount`] = leido.valor;
    if (divisa !== undefined) {
      const codigo = String(divisa || '').trim().toUpperCase();
      if (!DIVISA.test(codigo)) errores.push(`La divisa del ${nombre} es un código de tres letras (EUR, USD…)`);
      else cambios[`costs.${campo}.currency`] = codigo;
    }
  }
  const ajustes = ajustesRecibidos(body.otherAdjustments);
  errores.push(...ajustes.errores);
  if (ajustes.lista) cambios['costs.otherAdjustments'] = ajustes.lista;
  const baseIva = adicionesBaseIvaRecibidas(body.vatAdditions);
  errores.push(...baseIva.errores);
  if (baseIva.lista) cambios['costs.vatAdditions'] = baseIva.lista;
  return { errores, cambios };
}

const MAXIMO_GASTOS_BASE_IVA = 20;

/** Gastos a añadir a la base del IVA recibidos: lista de { concept, amount, currency }. */
function adicionesBaseIvaRecibidas(lista) {
  if (lista === undefined) return { errores: [] };
  if (lista === null) return { errores: [], lista: [] };
  if (!Array.isArray(lista) || lista.length > MAXIMO_GASTOS_BASE_IVA) {
    return { errores: [`Los gastos de la base del IVA son una lista de hasta ${MAXIMO_GASTOS_BASE_IVA}`] };
  }
  const errores = [];
  const leidos = lista.map((g) => {
    const concept = String(g?.concept || '').trim().toUpperCase();
    if (!CONCEPTOS_BASE_IVA[concept]) errores.push(`Concepto de la base del IVA no admitido: ${concept.slice(0, 6) || '(vacío)'}`);
    const importe = importeRecibido(g?.amount);
    if (!importe.ok || importe.valor === null || importe.valor === undefined) errores.push(`El importe del gasto ${concept.slice(0, 6)} debe ser un número igual o mayor que 0`);
    const currency = g?.currency === undefined || g?.currency === null || g?.currency === '' ? 'EUR' : String(g.currency).trim().toUpperCase();
    if (!DIVISA.test(currency)) errores.push(`La divisa del gasto ${concept.slice(0, 6)} es un código de tres letras (EUR, USD…)`);
    return { concept, amount: importe.valor, currency };
  });
  return errores.length > 0 ? { errores } : { errores: [], lista: leidos };
}

const MAXIMO_AJUSTES = 99; // AdditionsAndDeductions 0:99 por partida (guia CAU v3.20, pag. 73)

/** Ajustes opcionales del valor recibidos: lista de { code, amount, currency } con codigos de la CL265. */
function ajustesRecibidos(lista) {
  if (lista === undefined) return { errores: [] };
  if (lista === null) return { errores: [], lista: [] };
  if (!Array.isArray(lista) || lista.length > MAXIMO_AJUSTES) {
    return { errores: [`Los otros ajustes del valor son una lista de hasta ${MAXIMO_AJUSTES}`] };
  }
  const errores = [];
  const leidos = lista.map((a) => {
    const code = String(a?.code || '').trim().toUpperCase();
    if (!CODIGOS_OPCIONALES[code]) errores.push(`Código de ajuste no admitido: ${code.slice(0, 4) || '(vacío)'}`);
    const importe = importeRecibido(a?.amount);
    if (!importe.ok || importe.valor === null || importe.valor === undefined) errores.push(`El importe del ajuste ${code.slice(0, 4)} debe ser un número igual o mayor que 0`);
    const currency = a?.currency === undefined || a?.currency === null || a?.currency === '' ? 'EUR' : String(a.currency).trim().toUpperCase();
    if (!DIVISA.test(currency)) errores.push(`La divisa del ajuste ${code.slice(0, 4)} es un código de tres letras (EUR, USD…)`);
    return { code, amount: importe.valor, currency };
  });
  return errores.length > 0 ? { errores } : { errores: [], lista: leidos };
}

/**
 * Que falta para presentar el H1 de un expediente, sin enviar nada.
 * GET /api/declarations/:expeditionId/h1/requisitos
 */
const getH1Requirements = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.expeditionId);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    const tenant = await tenantDelExpediente(expedition);
    const servicio = aeatSubmitService.servicioH1(tenant);

    let faltan = [];
    try {
      await aeatSubmitService.prepararH1Cau(expedition, { tenant });
    } catch (error) {
      if (!(error instanceof ErrorValidacion)) throw error;
      faltan = error.faltan || [error.message];
    }
    const datos = datosH1De(expedition, await divisaDeLaFactura(expedition));
    const avisos = [avisoAduanaDistinta(expedition), avisoUbicacionDistinta(expedition), avisoLugarDeEntrega(expedition), ...avisosDelH1(expedition)].filter(Boolean);
    res.json({
      success: true,
      data: {
        servicio, listo: faltan.length === 0, faltan, datos, anulacion: anulacionDe(expedition), liquidacionAeat: liquidacionAeatDe(expedition),
        predeclaracion: predeclaracionDe(expedition), avisos,
        // La garantia que ira en el H1 (la del expediente o la de Ajustes); null si no se declara o falta.
        garantia: garantiaDeclarada(expedition, tenant)
      }
    });
  } catch (error) {
    logger.error('Error comprobando los datos del H1:', error);
    res.status(500).json({ success: false, error: 'Error al comprobar los datos del H1' });
  }
};

/** Nunca se devuelve un EORI que siga cifrado (prefijo del formato de piiCrypto). */
const sinCifrar = (valor) => (typeof valor === 'string' && valor.startsWith('v1:') ? null : (valor || null));

/**
 * Declarante y representante de la declaracion (casilla 14 del DUA), antes de
 * generar el H1: calculado con las mismas funciones puras que usa el
 * generador (declarantePara, formaRepresentacionDe -> services/aeat/h1CauData.js
 * `partes`), para que la pantalla de representacion nunca diverja de lo que de
 * verdad se presenta a la AEAT.
 *
 *   forma '1' (autodespacho): declarante = importador, sin representante.
 *   forma '2' (directa): declarante = importador; representante = agencia.
 *   forma '3' (indirecta): declarante = agencia, sin representante.
 *
 * GET /api/declarations/:expeditionId/declarante
 */
const getDeclarante = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.expeditionId);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    const tenant = await tenantDelExpediente(expedition);

    let agente;
    try {
      agente = declarantePara(expedition, tenant);
    } catch (error) {
      if (responderSiFaltaIdentificacion(res, error)) return;
      throw error;
    }

    const importador = { companyName: expedition.client?.companyName || null, eori: sinCifrar(eoriDe(expedition.client)) };
    const agenteMostrado = { companyName: agente.companyName || null, eori: sinCifrar(agente.eori) };
    const forma = formaRepresentacionDe(agente, expedition.client);

    const data = forma === '2'
      ? { declarante: importador, representante: agenteMostrado, forma }
      : { declarante: forma === '1' ? importador : agenteMostrado, representante: null, forma };

    res.json({ success: true, data });
  } catch (error) {
    logger.error('Error calculando el declarante:', error);
    res.status(500).json({ success: false, error: 'Error al calcular el declarante' });
  }
};

/**
 * Guarda los datos del expediente que solo se usan al presentar el H1.
 * PUT /api/declarations/:expeditionId/h1/datos
 */
const updateH1Data = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.expeditionId);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;

    const { invoiceNumber, vehicleNationality, dispatchAuthorizationScope, exporterPostalCode, paymentMethod } = req.body || {};
    const errores = [];
    if (invoiceNumber !== undefined && (typeof invoiceNumber !== 'string' || invoiceNumber.trim().length > 70)) {
      errores.push('El número de factura admite hasta 70 caracteres');
    }
    if (vehicleNationality !== undefined && vehicleNationality !== '' && !/^[A-Za-z]{2}$/.test(String(vehicleNationality))) {
      errores.push('La nacionalidad del medio de transporte es un código de país de dos letras');
    }
    if (exporterPostalCode !== undefined && (typeof exporterPostalCode !== 'string' || exporterPostalCode.trim().length > 17)) {
      errores.push('El código postal del exportador admite hasta 17 caracteres');
    }
    if (dispatchAuthorizationScope !== undefined && !AMBITOS_AUTORIZACION.includes(dispatchAuthorizationScope)) {
      errores.push('Tipo de autorización de despacho no válido');
    }
    if (paymentMethod !== undefined && !['', 'A', 'R'].includes(paymentMethod)) {
      errores.push('Forma de pago no válida: A (pago previo al levante) o R (pago aplazado con garantía)');
    }
    const gastos = gastosRecibidos(req.body || {});
    errores.push(...gastos.errores);
    const destino = destinoRecibido(req.body || {});
    errores.push(...destino.errores);
    const regimen = regimenRecibido(req.body || {});
    errores.push(...regimen.errores);
    const propios = datosRegimenRecibidos(req.body?.datosRegimen);
    const clientes = clientesPorPartidaRecibidos(req.body?.clientesIva, expedition.goods);
    const porPartida = regimenDePartidasRecibido(req.body?.regimenPartidas, expedition.goods);
    errores.push(...propios.errores, ...clientes.errores, ...porPartida.errores);
    // Hasta cinco decimales, como el tipo de cambio del mensaje (n..12,5).
    const cambio = importeRecibido(req.body?.appliedExchangeRate, 5);
    if (!cambio.ok || cambio.valor === 0) errores.push('El cambio aplicado es un número mayor que 0 (unidades de la divisa por 1 EUR)');
    if (errores.length > 0) return res.status(400).json({ success: false, error: errores.join('. ') });

    // Solo se tocan estos campos: el resto del transporte y del representante queda como esta.
    if (invoiceNumber !== undefined) expedition.set('invoiceNumber', invoiceNumber.trim());
    if (exporterPostalCode !== undefined) expedition.set('exporter.postalCode', exporterPostalCode.trim());
    if (vehicleNationality !== undefined) expedition.set('transport.vehicleNationality', String(vehicleNationality).toUpperCase());
    if (dispatchAuthorizationScope !== undefined) expedition.set('representative.dispatchAuthorizationScope', dispatchAuthorizationScope);
    if (paymentMethod !== undefined) expedition.set('declaration.paymentMethod', paymentMethod || undefined);
    for (const [ruta, valor] of Object.entries(gastos.cambios)) expedition.set(ruta, valor);
    for (const [ruta, valor] of Object.entries({ ...regimen.cambios, ...destino.cambios, ...propios.cambios })) expedition.set(ruta, valor);
    clientes.cambios.forEach(({ good, iva }) => { good.ivaCliente = iva; });
    porPartida.cambios.forEach(({ good, campo, valor }) => { good.set(`regimen.${campo}`, valor); });
    const factura = await divisaDeLaFactura(expedition);
    if (cambio.valor === null) expedition.set('appliedExchangeRate', null);
    else if (cambio.valor !== undefined) expedition.set('appliedExchangeRate', { currency: factura.divisa, rate: cambio.valor });
    // Un importe sin divisa se entiende en euros.
    for (const campo of ['freight', 'insurance', 'freightAfterEntry']) {
      if (expedition.costs?.[campo] && !expedition.costs[campo].currency) expedition.set(`costs.${campo}.currency`, 'EUR');
    }
    await expedition.save();

    res.json({ success: true, data: datosH1De(expedition, factura) });
  } catch (error) {
    logger.error('Error guardando los datos del H1:', error);
    res.status(500).json({ success: false, error: 'Error al guardar los datos del H1' });
  }
};

/**
 * Catalogo oficial del regimen y del regimen adicional para el H1 (solo lectura).
 * GET /api/declarations/h1/catalogo-regimenes
 */
const getH1RegimeCatalog = (_req, res) => res.json({ success: true, data: { ...catalogoH1(), gibraltar: catalogoGibraltar() } });

/**
 * Estado en la AEAT de un H1 presentado por el servicio CAU.
 * GET /api/declarations/:expeditionId/h1/estado
 *
 * Solo lectura en la AEAT. En el expediente se guarda lo que responde y se
 * actualizan el circuito y la fecha de levante cuando la AEAT ya los da.
 */
const getH1Status = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.expeditionId);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    const mrn = expedition.declaration?.mrn;
    if (!mrn) return res.status(400).json({ success: false, error: 'La declaración todavía no tiene MRN: no se ha presentado' });
    if (expedition.declaration?.aeatResponse?.servicio === SERVICIO_H2) {
      return res.status(400).json({ success: false, error: 'El estado de una vinculación a depósito (H2) se consulta en la sede de la AEAT, con su MRN' });
    }
    if (expedition.declaration?.aeatResponse?.servicio !== 'CC415AV1') {
      return res.status(400).json({ success: false, error: 'Esta declaración no se presentó por el servicio CAU: su estado no se puede consultar aquí' });
    }

    const { rawResponse, ...consulta } = await aeatSubmitService.consultarH1Cau(mrn);
    if (!consulta.success) {
      return res.status(consulta.tipo === 'fault' ? 502 : 404).json({ success: false, error: consulta.error, tipo: consulta.tipo });
    }

    expedition.declaration.aeatResponse = { ...expedition.declaration.aeatResponse, consulta: { ...consulta, consultadoEn: new Date() } };
    expedition.markModified('declaration.aeatResponse');
    if (consulta.estado.channel) expedition.declaration.channel = consulta.estado.channel;
    if (consulta.estado.fechaLevante) expedition.declaration.levanteDate = new Date(consulta.estado.fechaLevante);
    await expedition.save();

    res.json({ success: true, data: { ...consulta, liquidacionAeat: liquidacionAeatDe(expedition) } });
  } catch (error) {
    logger.error('Error consultando el estado del H1:', error);
    res.status(500).json({ success: false, error: 'Error al consultar el estado del H1 en la AEAT' });
  }
};

// Un mensaje preparado y sin respuesta se reenvia tal cual durante este plazo;
// pasado, se prepara uno nuevo (la AEAT conserva el historico unos 15 dias).
const VIGENCIA_ENVIO_CAU_MS = 24 * 60 * 60 * 1000;

/**
 * Presenta el H1 por el servicio CAU (CC415AV1) con reenvio seguro: el mensaje
 * se guarda ANTES de enviarlo. Si la respuesta no llega (corte de red, fallo
 * del servidor), el siguiente intento reenvia el mismo mensaje y la AEAT, que
 * lo reconoce por su identificador, no registra la declaracion dos veces.
 */
async function presentarH1Cau(expedition, { predeclaracion = null } = {}) {
  let envio = expedition.declaration.cauEnvio;
  // Un mensaje sin respuesta se reenvia igual, pero solo si es la misma presentacion (mismo modo).
  const pendiente = envio && !envio.respondido && envio.requestXML
    && (Date.now() - new Date(envio.preparedAt).getTime()) < VIGENCIA_ENVIO_CAU_MS
    && (envio.predeclaracion || null) === (predeclaracion || null);
  if (!pendiente) {
    envio = { ...(await aeatSubmitService.prepararH1Cau(expedition, { predeclaracion })), respondido: false, predeclaracion };
    expedition.declaration.cauEnvio = envio;
    expedition.markModified('declaration.cauEnvio');
    await expedition.save();
  }

  const resultado = await aeatSubmitService.enviarH1Cau(envio.requestXML);

  // Con respuesta de la AEAT (admision o rechazo) el mensaje queda cerrado; un
  // fallo del servidor lo deja pendiente para reenviarlo igual.
  if (!(resultado.tipo === 'fault' && resultado.reintentable)) {
    expedition.declaration.cauEnvio = { ...envio, respondido: true, respondidoAt: new Date(), resultado: resultado.tipo };
    expedition.markModified('declaration.cauEnvio');
    if (!resultado.success) await expedition.save();
  }
  return { ...resultado, lrn: resultado.lrn || envio.lrn };
}

/** Lo que se dice al presentar: una predeclaracion pendiente no tiene circuito. */
function mensajeDePresentacion(aeatResult, usaCau, porCanal, simulada) {
  if (usaCau && aeatResult.operacionRegistrada === PREDECLARACION_PENDIENTE) {
    return `Predeclaración registrada con el número ${aeatResult.numeroRegistro || aeatResult.mrn}: pendiente de activar.`;
  }
  const texto = porCanal || 'Declaración presentada. Circuito pendiente de asignar por la AEAT.';
  return simulada ? `SIMULADO (no presentada ante la aduana): ${texto}` : texto;
}

/**
 * Activa una predeclaracion pendiente de activar (servicio CC432AV1).
 * POST /api/declarations/:expeditionId/h1/activar
 *
 * La AEAT hace entonces el analisis de riesgos y liquida con el tipo de cambio
 * del dia de la activacion. Se guarda lo que responde como al presentar.
 */
const activateH1 = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.expeditionId);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    if (!expedition.declaration?.predeclaracion || estadoCau(expedition) !== PREDECLARACION_PENDIENTE) {
      return res.status(409).json({ success: false, error: 'Solo se puede activar una predeclaración pendiente de activar' });
    }

    const { rawResponse, requestXML, ...r } = await aeatSubmitService.activarH1Cau(expedition);
    if (!r.success) {
      logger.warn(`[H1 CAU] Activación rechazada ${expedition.expeditionId}: ${r.error}`);
      return res.status(400).json({ success: false, error: r.error || 'La AEAT no activó la declaración', tipo: r.tipo });
    }

    const d = expedition.declaration;
    d.mrn = r.mrn || d.mrn;
    d.channel = r.channel || undefined;
    if (r.fechaAdmision) d.acceptanceDate = new Date(r.fechaAdmision);
    d.predeclaracion = { ...d.predeclaracion, activadaEn: new Date() };
    d.aeatResponse = {
      ...d.aeatResponse, responseCode: r.operacionRegistrada, responseDescription: r.operacionRegistradaTexto || 'Activada',
      timestamp: new Date(), csv: r.csv || d.aeatResponse?.csv, circuito: r.circuito, liquidacion: r.liquidacion, certificados: r.certificados,
      consulta: undefined
    };
    expedition.markModified('declaration');
    const porCanal = { green: 'green_channel', orange: 'orange_channel', red: 'red_channel' };
    expedition.status = porCanal[r.channel] || 'declaration_submitted';
    if (!expedition.timeline) expedition.timeline = [];
    expedition.timeline.push({
      action: 'declaration_activated', description: `Predeclaración activada en la AEAT. MRN ${d.mrn}`,
      userId: req.user?._id, performedBy: req.user?.name || 'Sistema', timestamp: new Date(),
      metadata: { mrn: d.mrn, channel: r.channel, operacionRegistrada: r.operacionRegistrada }
    });
    await expedition.save();

    res.json({ success: true, data: { mrn: d.mrn, channel: r.channel || null, circuito: r.circuito, liquidacion: r.liquidacion, certificados: r.certificados, operacionRegistrada: r.operacionRegistrada } });
  } catch (error) {
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error activando la predeclaración:', error);
    res.status(500).json({ success: false, error: 'Error al activar la declaración' });
  }
};

/**
 * Generar declaracion H1 (Importacion)
 * POST /api/declarations/h1/generate
 */
const generateH1 = async (req, res) => {
  try {
    const { expeditionId, regime, additionalProcedure, preference } = req.body;

    const expedition = await Expedition.findById(expeditionId)
      .populate('documents');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (expedition.operationType !== 'import') {
      return res.status(400).json({
        success: false,
        error: 'H1 solo es aplicable para importaciones'
      });
    }

    if (responderSiYaPresentada(res, expedition)) return;

    // Verificar documentos minimos
    const requiredDocs = ['commercial_invoice', 'packing_list'];
    const transportDocs = ['bill_of_lading', 'air_waybill', 'cmr'];

    const hasRequiredDocs = requiredDocs.every(type =>
      expedition.documents.some(d => d.type === type && d.status === 'validated')
    );

    const hasTransportDoc = transportDocs.some(type =>
      expedition.documents.some(d => d.type === type)
    );

    if (!hasRequiredDocs || !hasTransportDoc) {
      return res.status(400).json({
        success: false,
        error: 'Faltan documentos obligatorios validados (factura, packing list, documento transporte)'
      });
    }

    // Verificar clasificacion
    const allClassified = expedition.goods.every(g => g.taricCode);
    if (!allClassified) {
      return res.status(400).json({
        success: false,
        error: 'Todos los items deben tener codigo TARIC asignado'
      });
    }

    // Sin EORI de declarante o de cliente no se genera XML (422).
    const tenant = await tenantDelExpediente(expedition);
    exigirIdentificacion(expedition, tenant);

    // Grupaje (LCL): sin la sumaria de la desconsolidacion no hay H1 (422).
    if (hayQueComprobarSumaria(expedition)) await exigirSumaria(expedition, tenant);

    // El precedente elegido en «Datos para presentar el H1» solo vale para su regimen.
    const previousRegime = (regime || '40') === (expedition.declaration?.regime || '40')
      ? expedition.declaration?.previousRegime : undefined;

    // Solo reglas fijas: la IA proponia la aduana y, si fallaba, no habia H1
    // (27/Dic/2026). Su revision va aparte, en /ai/validate, y no cambia datos.
    const h1Data = {
      regime: regime || '40',
      previousRegime,
      additionalProcedure: additionalProcedure || '000',
      preference: preference || '100',
      customsOffice: aduanaConocida(expedition) || expedition.transport?.entryCustomsOffice
    };

    // Un DUA con peso, importe o bultos a cero es una declaracion incorrecta
    // ante la AEAT, pero el XML sale sintacticamente valido: sin esta comproba-
    // cion se presentaba con valor cero y sin un solo aviso.
    const totalesInvalidos = h1Generator.totalesNoDeclarables(expedition);
    if (totalesInvalidos) {
      return res.status(400).json({ success: false, error: totalesInvalidos });
    }

    // Generar estructura H1 completa
    // Divisa de la factura y tipo oficial del mes (422 si la divisa no lo tiene).
    const cambio = await cambioDelExpediente(expedition);
    const h1Declaration = h1Generator.generate(expedition, h1Data, { tenant, cambio, cambiosGastos: await cambiosDeLosGastos(expedition) });

    // Actualizar expediente
    expedition.declaration = {
      // Lo que la agente eligio para este expediente (forma de pago, GRN) no
      // lo genera el H1: se conserva (antes se perdia al generar, 17/Nov/2026).
      ...datosDeLaAgente(expedition.declaration),
      type: 'H1',
      declarationType: 'A',
      lrn: h1Declaration.lrn,
      regime: regime || '40',
      previousRegime,
      additionalProcedure: additionalProcedure || '000',
      preference: preference || '100',
      customsOffice: h1Data.customsOffice,
      declarationDate: new Date(),
      status: 'draft',
      xmlContent: h1Declaration.xml
    };

    expedition.status = 'declaration_draft';

    // Timeline
    expedition.timeline.push({
      action: 'h1_generated',
      description: 'Declaracion H1 generada automaticamente',
      userId: req.user._id,
      performedBy: req.user.name,
      metadata: { lrn: h1Declaration.lrn, regime }
    });

    await expedition.save();

    logger.info(`H1 generado: ${expedition.expeditionId}`);

    res.json({
      success: true,
      data: {
        declaration: expedition.declaration,
        h1Data: h1Declaration.data,
        warnings: [],
        summary: h1Declaration.summary
      }
    });

  } catch (error) {
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error generando H1:', error);
    res.status(500).json({
      success: false,
      error: 'Error al generar declaracion H1'
    });
  }
};

/**
 * Regimen de exportacion. Los de importacion (40, 42, 71...) no valen: el
 * generador enviaba el 40 del H1 y se guardaba, aunque el CC515C lleva el 10.
 */
const regimenExportacion = (valor) => (/^[123]\d$/.test(String(valor || '')) ? String(valor) : '10');

/**
 * Generar declaracion AES (Exportacion)
 * POST /api/declarations/aes/generate
 */
const generateAES = async (req, res) => {
  try {
    const { expeditionId } = req.body;
    const exportType = regimenExportacion(req.body.exportType);

    const expedition = await Expedition.findById(expeditionId)
      .populate('documents');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (expedition.operationType !== 'export') {
      return res.status(400).json({
        success: false,
        error: 'AES solo es aplicable para exportaciones'
      });
    }

    if (responderSiYaPresentada(res, expedition)) return;

    // Sin EORI de declarante o de cliente no se genera XML (422).
    const tenant = await tenantDelExpediente(expedition);
    exigirIdentificacion(expedition, tenant);

    // Solo reglas fijas (ver generateH1). Si no se conoce la aduana de
    // exportacion se deja vacia: la ficha la pide y no se puede presentar sin ella.
    const customsOffice = aduanaConocida(expedition);
    const aesDeclaration = aesGenerator.generate(expedition, {
      exportType, customsOffice, exitOffice: expedition.declaration?.officeOfExit
    }, { tenant });

    // Al regenerar se conserva lo que la agente completo en la ficha: aduanas,
    // ubicacion, transporte interior, ruta, transportista y expedidor.
    const previa = expedition.declaration?.type === 'AES'
      ? (expedition.declaration.toObject?.() || expedition.declaration) : {};
    expedition.declaration = {
      ...datosDeLaAgente(expedition.declaration),
      type: 'AES',
      declarationType: 'EX',
      lrn: aesDeclaration.lrn,
      regime: exportType,
      customsOffice,
      officeOfExit: previa.officeOfExit,
      goodsLocation: previa.goodsLocation,
      aes: previa.aes,
      declarationDate: new Date(),
      status: 'draft',
      xmlContent: aesDeclaration.xml
    };
    const vista = await vistaPreviaAes(expedition, { tenant });
    expedition.declaration.xmlContent = vista.xml;

    expedition.status = 'declaration_draft';

    // Timeline
    expedition.timeline.push({
      action: 'aes_generated',
      description: 'Declaracion AES generada automaticamente',
      userId: req.user._id,
      performedBy: req.user.name,
      metadata: { lrn: aesDeclaration.lrn }
    });

    await expedition.save();

    logger.info(`AES generado: ${expedition.expeditionId}`);

    res.json({
      success: true,
      data: {
        declaration: expedition.declaration,
        aesData: aesDeclaration.data,
        warnings: [],
        faltan: vista.faltan
      }
    });

  } catch (error) {
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error generando AES:', error);
    res.status(500).json({
      success: false,
      error: 'Error al generar declaracion AES'
    });
  }
};

/**
 * Obtener XML de declaracion
 * GET /api/declarations/:expeditionId/xml
 */
const getXML = async (req, res) => {
  try {
    const { expeditionId } = req.params;

    const expedition = await Expedition.findById(expeditionId);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (!expedition.declaration || !expedition.declaration.xmlContent) {
      return res.status(404).json({
        success: false,
        error: 'No hay declaracion generada para este expediente'
      });
    }

    res.set('Content-Type', 'application/xml');
    res.set('Content-Disposition', `attachment; filename="${expedition.expeditionId}_${expedition.declaration.type}.xml"`);
    res.send(expedition.declaration.xmlContent);

  } catch (error) {
    logger.error('Error obteniendo XML:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener XML de declaracion'
    });
  }
};

/**
 * Formato de la aduana de salida («ES» + 6) y de la ubicacion de las mercancias
 * (10 caracteres de la AEAT o «ES00» + 10). Vacio = borrar el dato.
 */
function erroresDeAduanaYUbicacion(updates) {
  const errores = [];
  const { officeOfExit, goodsLocation, customsOffice } = updates || {};
  // La aduana de exportacion solo se comprueba si llega del formulario del AES.
  if (updates?.aes && customsOffice && !/^ES\d{6}$/i.test(String(customsOffice).trim())) {
    errores.push('La aduana de exportación es un código de 8 caracteres (p. ej. ES002801)');
  }
  if (officeOfExit !== undefined && officeOfExit !== '' && !/^[A-Z]{2}\d{6}$/i.test(String(officeOfExit).trim())) {
    errores.push('La aduana de salida es un código de 8 caracteres (p. ej. ES004601)');
  }
  if (goodsLocation !== undefined && goodsLocation !== '' && !/^(ES00)?[A-Z0-9]{10}$/i.test(String(goodsLocation).trim())) {
    errores.push('La ubicación de las mercancías es el código de 10 caracteres de la AEAT (p. ej. 2801AAAAAC)');
  }
  return errores;
}

/**
 * Actualizar declaracion manualmente
 * PUT /api/declarations/:expeditionId
 */
const updateDeclaration = async (req, res) => {
  try {
    const { expeditionId } = req.params;
    const updates = req.body;

    const expedition = await Expedition.findById(expeditionId);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (!expedition.declaration) {
      return res.status(404).json({
        success: false,
        error: 'No hay declaracion para actualizar'
      });
    }
    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;

    // Campos actualizables
    const allowedFields = [
      'regime', 'additionalProcedure', 'preference', 'customsOffice',
      'declarationType', 'officeOfExit', 'goodsLocation'
    ];
    const esAes = expedition.declaration.type === 'AES';
    const facturaAes = esAes ? updates.invoiceNumber : undefined;
    const datosAes = esAes && updates.aes ? normalizarAes(updates.aes) : null;
    const contenedores = esAes && updates.containers !== undefined
      ? normalizarContenedores(updates.containers, expedition.transport?.containers || []) : null;
    const erroresFormato = [
      ...erroresDeAduanaYUbicacion(updates), ...(datosAes?.errores || []), ...(contenedores?.errores || []),
      ...(facturaAes !== undefined && (typeof facturaAes !== 'string' || facturaAes.trim().length > 70)
        ? ['El número de la factura comercial admite hasta 70 caracteres'] : [])
    ];
    if (erroresFormato.length > 0) {
      return res.status(400).json({ success: false, error: erroresFormato.join('. ') });
    }

    allowedFields.forEach(field => {
      if (updates[field] !== undefined) {
        const valor = ['officeOfExit', 'goodsLocation', ...(esAes ? ['customsOffice'] : [])].includes(field)
          ? String(updates[field]).trim().toUpperCase()
          : updates[field];
        expedition.declaration[field] = valor;
      }
    });

    if (facturaAes !== undefined) expedition.set('invoiceNumber', facturaAes.trim());
    if (datosAes) expedition.declaration.aes = datosAes.aes;
    if (contenedores) expedition.set('transport.containers', contenedores.containers);

    // Regenerar XML si hay cambios
    if (Object.keys(updates).length > 0) {
      const tenant = await tenantDelExpediente(expedition);
      if (expedition.declaration.type === 'H1') {
        const h1Declaration = h1Generator.generate(expedition, {
          ...expedition.declaration,
          ...updates
        }, { tenant, cambio: await cambioDelExpediente(expedition), cambiosGastos: await cambiosDeLosGastos(expedition) });
        expedition.declaration.xmlContent = h1Declaration.xml;
      } else if (esAes) {
        // Lo que aun falte no impide guardar: la vista previa lo enumera.
        expedition.declaration.xmlContent = (await vistaPreviaAes(expedition, { tenant })).xml;
      }
    }

    // Timeline
    expedition.timeline.push({
      action: 'declaration_updated',
      description: 'Declaracion actualizada manualmente',
      userId: req.user._id,
      performedBy: req.user.name,
      metadata: { updates }
    });

    await expedition.save();

    res.json({
      success: true,
      data: expedition.declaration
    });

  } catch (error) {
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error actualizando declaracion:', error);
    res.status(500).json({
      success: false,
      error: 'Error al actualizar declaracion'
    });
  }
};

/**
 * Enviar declaracion a AEAT
 * POST /api/declarations/:expeditionId/submit
 *
 * Este endpoint envia la declaracion H1/AES a AEAT via Web Services.
 * No hay modo demo: una respuesta simulada (otro pais sin certificado) solo se
 * admite con AEAT_SIMULATE=true fuera de produccion, y se guarda como simulada.
 */
/**
 * Diferencias de arancel/IVA entre las partidas del expediente y el Arancel
 * Integrado de la AEAT. Si la AEAT no responde para una partida, esa partida no
 * se comprueba (no se bloquea la presentacion por un fallo de la sede).
 * @returns {Promise<{partida: number, taricCode: string, campo: string, expediente: number, aeat: number}[]>}
 */
async function diferenciasConArancelAeat(expedition) {
  const { consultarArancelIntegrado } = require('../services/aeat/arancelIntegrado');
  const { diferencias } = require('../services/aeat/contrasteArancel');
  const partidas = (expedition.goods || []).filter((g) => /^\d{10}$/.test(String(g.taricCode || '')));
  const porPartida = await Promise.all(partidas.map(async (g) => {
    try {
      const resultado = await consultarArancelIntegrado({ codigo: g.taricCode, origen: g.originCountry });
      const { medidasDeImpuestoEspecial } = require('../services/aeat/impuestoEspecial');
      const epigrafes = medidasDeImpuestoEspecial(resultado).map((m) => m.epigrafe);
      const faltaIiee = epigrafes.length > 0 && !g.impuestoEspecial?.epigrafe
        ? [{ partida: g.itemNumber, taricCode: g.taricCode, campo: 'impuestoEspecial', epigrafes }] : [];
      return [...faltaIiee, ...diferencias(g, resultado).map((d) => ({ partida: g.itemNumber, taricCode: g.taricCode, ...d }))];
    } catch (error) {
      logger.warn(`Contraste con la AEAT omitido (${expedition.expeditionId}, ${g.taricCode}): ${error.message}`);
      return [];
    }
  }));
  return porPartida.flat();
}

/**
 * Deja en el historial el motivo por el que la declaracion no se admitio: en
 * pantalla se pierde al recargar. Si no se puede guardar, el envio responde igual.
 */
const anotarRechazo = async (expedition, resultado, user) => {
  try {
    const evento = {
      action: 'declaration_rejected',
      description: `${expedition.declaration.type} no admitida por la aduana: ${resultado.error || 'sin motivo en la respuesta'}`.slice(0, 1000),
      userId: user?._id,
      performedBy: user?.name || 'Sistema',
      timestamp: new Date(),
      metadata: { code: resultado.code, errores: resultado.errores }
    };
    await Expedition.updateOne({ _id: expedition._id }, { $push: { timeline: evento } });
  } catch (error) {
    logger.error(`No se pudo anotar el rechazo de ${expedition.expeditionId}: ${error.message}`);
  }
};

const submitDeclaration = async (req, res) => {
  try {
    const { expeditionId } = req.params;

    const expedition = await Expedition.findById(expeditionId);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (!expedition.declaration || !expedition.declaration.xmlContent) {
      return res.status(400).json({
        success: false,
        error: 'No hay declaracion generada para enviar. Primero genere el H1/AES.'
      });
    }

    if (yaPresentada(expedition)) {
      return res.status(400).json({
        success: false,
        error: `Declaracion ya enviada. MRN: ${expedition.declaration.mrn}`
      });
    }

    // Anulada: su mensaje no se presenta otra vez; antes hay que generarla de nuevo.
    if (expedition.declaration.cancelledAt) {
      return res.status(409).json({
        success: false,
        code: 'DECLARACION_ANULADA',
        error: `La declaración${expedition.declaration.mrn ? ` con MRN ${expedition.declaration.mrn}` : ''} está anulada: genérala de nuevo antes de presentarla.`
      });
    }

    // Predeclaracion (tipo D): «Aduanas» la activa la aduana cuando la sumaria
    // este activa; «Operador», el usuario con «Activar» (CC432AV1).
    const predeclaracion = req.body?.predeclaracion || null;
    if (predeclaracion && !MODOS_ACTIVACION.includes(predeclaracion)) {
      return res.status(400).json({ success: false, error: `Modo de activación no válido: debe ser ${MODOS_ACTIVACION.join(' u ')}` });
    }

    // Grupaje (LCL): la sumaria pudo cambiarse o quitarse despues de generar el
    // H1. Se vuelve a comprobar justo antes de presentar; no admite excepcion.
    if (expedition.declaration.type !== 'AES' && hayQueComprobarSumaria(expedition)) {
      const bloqueoGrupaje = await comprobarSumaria(expedition, await tenantDelExpediente(expedition));
      if (bloqueoGrupaje) {
        return res.status(422).json({ success: false, error: bloqueoGrupaje, code: CODIGO_GRUPAJE });
      }
    }

    // Enviar a AEAT real via aeatSubmitService (or multi-country factory)
    logger.info(`Enviando declaracion ${expedition.declaration.type}...`);

    const { CustomsServiceFactory } = require('../services/customs');
    const Tenant = require('../models/Tenant');

    const tenant = await Tenant.findById(expedition.tenantId);
    const country = tenant?.customsConfig?.country || 'ES';
    const type = expedition.declaration.type;

    // H1 por el mensaje CAU (CC415AV1) o por el DUA anterior, segun el tenant.
    const usaCau = country === 'ES' && type !== 'AES' && aeatSubmitService.servicioH1(tenant) === 'cau';

    if (predeclaracion && !usaCau) {
      return res.status(400).json({ success: false, error: 'Las predeclaraciones solo se presentan por el servicio de la AEAT adaptado al CAU (Ajustes > Aduanas)' });
    }

    // Antes de presentar un H1 se contrastan el arancel y el IVA de cada
    // partida con el Arancel Integrado de la AEAT. Si no coinciden se pide
    // confirmacion (409); la agente puede corregirlos o presentar igualmente.
    if (country === 'ES' && type !== 'AES' && req.body?.confirmarDiferenciasAeat !== true) {
      const diferenciasAeat = await diferenciasConArancelAeat(expedition);
      // Sin el epigrafe del impuesto especial la AEAT rechaza el H1 (21526):
      // no se pregunta, se pide completarlo.
      const sinIiee = diferenciasAeat.filter((d) => d.campo === 'impuestoEspecial');
      if (sinIiee.length > 0) {
        const faltan = sinIiee.map((d) => `impuesto especial de la partida ${d.partida} (la AEAT exige uno de estos epígrafes: ${d.epigrafes.join(', ')})`);
        return res.status(422).json({ success: false, code: 'DATOS_H1_FALTANTES', error: `Faltan datos para presentar el H1: ${faltan.join('; ')}`, faltan });
      }
      if (diferenciasAeat.length > 0) {
        return res.status(409).json({
          success: false,
          code: 'ARANCEL_AEAT_DISTINTO',
          error: 'El arancel o el IVA de alguna partida no coincide con el Arancel Integrado de la AEAT',
          diferencias: diferenciasAeat
        });
      }
    }

    let aeatResult;
    if (country === 'ES') {
      // Existing AEAT code (backward compatible)
      if (type === 'AES') {
        aeatResult = await aeatSubmitService.submitAES(expedition);
      } else if (usaCau) {
        aeatResult = await presentarH1Cau(expedition, { predeclaracion });
      } else {
        aeatResult = await aeatSubmitService.submitH1(expedition);
      }
    } else {
      // Multi-country via factory
      const customsService = CustomsServiceFactory.getServiceForTenant(tenant);
      aeatResult = await customsService.submitDeclaration(expedition, type);
    }

    // Respuesta simulada: no se ha presentado nada. Solo con la simulacion activada.
    const simulada = aeatResult?.simulated === true;
    if (simulada && !simulacionPermitida()) {
      logger.warn(`Respuesta simulada descartada para ${expedition.expeditionId}: simulacion no activada`);
      return res.status(400).json({ success: false, error: MENSAJE_SIMULACION_NO_PERMITIDA, code: 'SIMULACION_NO_PERMITIDA' });
    }

    if (!aeatResult.success) {
      // Non-blocking rejection email
      try {
        const emailService = require('../services/emailService');
        if (req.user?.email) {
          emailService.sendDeclarationRejected(req.user.email, {
            expeditionId: expedition.expeditionId,
            declarationType: expedition.declaration.type,
            errorDetails: aeatResult.error,
            errorCode: aeatResult.code
          }).catch(e => logger.warn('Email rechazo no enviado:', e.message));
        }
      } catch (e) { /* silent */ }

      await anotarRechazo(expedition, aeatResult, req.user);

      return res.status(400).json({
        success: false,
        error: aeatResult.error || 'Error en respuesta de AEAT',
        aeatResponse: aeatResult
      });
    }

    // Una "aceptacion" sin MRN (ni numero de registro) no se puede acreditar: no se guarda.
    if (!aeatResult.mrn && !aeatResult.numeroRegistro) {
      logger.error(`Respuesta de la AEAT sin MRN para ${expedition.expeditionId}: code=${aeatResult.code}`);
      return res.status(502).json({
        success: false,
        error: 'La AEAT respondió sin MRN: la declaración no consta como presentada. Compruébela en la sede de la AEAT antes de volver a presentarla.',
        aeatResponse: { code: aeatResult.code, estado: aeatResult.estado }
      });
    }

    // Normalizar respuesta para compatibilidad
    // En el CAU la fecha de admision y el circuito los da la AEAT. Sin analisis
    // de riesgos no hay circuito: no se supone verde.
    const fechaAdmision = usaCau && aeatResult.fechaAdmision ? new Date(aeatResult.fechaAdmision) : new Date();
    const aeatResponse = {
      success: true,
      mrn: aeatResult.mrn || aeatResult.numeroRegistro,
      channel: aeatResult.channel || null,
      acceptanceDate: fechaAdmision,
      simulated: simulada,
      liquidacion: aeatResult.liquidacion,
      certificados: aeatResult.certificados
    };

    // Actualizar declaracion con respuesta AEAT
    expedition.declaration.status = 'submitted';
    expedition.declaration.mrn = aeatResponse.mrn;
    // AES: NIF al que la AEAT mandará los avisos (levantes, salida efectiva),
    // fijado ahora para que editar luego el expediente no cambie el buzón.
    if (type === 'AES') {
      const { destinatarioDe } = require('../services/aesBandejaProceso');
      expedition.declaration.aesDestinatario = destinatarioDe(expedition.toObject ? expedition.toObject() : expedition, tenant) || undefined;
    }
    // El XML que se guarda es el que recibio la AEAT, no el de la vista previa.
    if (type === 'AES' && aeatResult.requestXML) expedition.declaration.xmlContent = aeatResult.requestXML;
    expedition.declaration.submittedAt = new Date();
    expedition.declaration.acceptanceDate = fechaAdmision;
    if (usaCau) {
      expedition.declaration.channel = aeatResponse.channel || undefined;
      // El LRN con el que la AEAT registro la declaracion, tambien en la vista previa.
      expedition.declaration.lrn = aeatResult.lrn || expedition.declaration.lrn;
      if (expedition.declaration.h1Data && aeatResult.lrn) {
        expedition.declaration.h1Data = { ...expedition.declaration.h1Data, lrn: aeatResult.lrn };
      }
      if (predeclaracion) {
        expedition.declaration.predeclaracion = {
          modo: predeclaracion, numeroRegistro: aeatResult.numeroRegistro || aeatResult.mrn, registradaEn: new Date()
        };
      }
    } else {
      // Sin circuito en la respuesta no se supone verde: lo asigna la AEAT.
      expedition.declaration.channel = aeatResult.channel || undefined;
    }

    // Guardar respuesta completa de AEAT
    expedition.declaration.aeatResponse = {
      responseCode: usaCau ? aeatResult.operacionRegistrada : aeatResult.code,
      responseDescription: aeatResult.estado || 'Aceptada',
      timestamp: new Date(),
      csv: aeatResult.csv,
      simulated: simulada,
      // Lo que liquida la AEAT y los certificados que exige cada organismo (H1 CAU).
      ...(usaCau ? { servicio: aeatResult.servicio || 'CC415AV1', circuito: aeatResult.circuito, liquidacion: aeatResult.liquidacion, certificados: aeatResult.certificados } : {})
    };

    // Actualizar status del expediente segun canal
    const statusByChannel = {
      green: 'green_channel',
      orange: 'orange_channel',
      red: 'red_channel'
    };
    expedition.status = statusByChannel[aeatResponse.channel] || 'declaration_submitted';

    // Timeline - envio a AEAT
    if (!expedition.timeline) expedition.timeline = [];
    expedition.timeline.push({
      action: 'declaration_submitted',
      description: `Declaracion ${expedition.declaration.type} enviada a AEAT`,
      userId: req.user?._id,
      performedBy: req.user?.name || 'Sistema',
      timestamp: new Date(),
      metadata: {
        mrn: aeatResponse.mrn,
        channel: aeatResponse.channel,
        simulated: aeatResponse.simulated
      }
    });

    await expedition.save();

    // Procesar canal asignado (crear requerimientos automaticos, generar levante, etc.)
    // En el H1 el circuito amarillo significa «pendiente de certificados de otros
    // organismos»; el tratamiento amarillo de channelService es el del H7 (IVA
    // pendiente) y no se aplica. Sin circuito tampoco hay nada que procesar.
    const procesarCanal = aeatResponse.channel && !(usaCau && aeatResponse.channel === 'yellow');
    let channelResult = null;
    if (procesarCanal) try {
      channelResult = await channelService.processChannelAssignment(
        expedition._id,
        aeatResponse.channel,
        aeatResponse,
        req.user
      );
      logger.info(`Channel processed: ${aeatResponse.channel}`, channelResult);
    } catch (channelError) {
      logger.error('Error processing channel:', channelError);
      // No interrumpimos el flujo, el canal se puede procesar manualmente
    }

    logger.info(`Declaracion enviada: ${expedition.expeditionId} - MRN: ${aeatResponse.mrn} - Canal: ${aeatResponse.channel}`);

    // Non-blocking email notifications
    try {
      const emailService = require('../services/emailService');
      const userEmail = req.user?.email;
      if (userEmail) {
        // Declaration accepted email
        emailService.sendDeclarationAccepted(userEmail, {
          mrn: aeatResponse.mrn,
          channel: aeatResponse.channel,
          expeditionId: expedition.expeditionId,
          declarationType: expedition.declaration.type
        }).catch(e => logger.warn('Email declaracion aceptada no enviado:', e.message));

        // Channel-specific email for orange/red
        if (aeatResponse.channel === 'orange' || aeatResponse.channel === 'red') {
          emailService.sendChannelAssigned(userEmail, {
            mrn: aeatResponse.mrn,
            channel: aeatResponse.channel,
            expeditionId: expedition.expeditionId
          }).catch(e => logger.warn('Email canal asignado no enviado:', e.message));
        }
      }
    } catch (e) { /* silent - email should never break declaration flow */ }

    // Mensaje segun canal
    const channelMessages = {
      null: 'Declaración registrada. La AEAT todavía no ha asignado circuito.',
      yellow: 'CIRCUITO AMARILLO - Pendiente de certificados de otros organismos.',
      green: 'CANAL VERDE - Levante autorizado. Mercancia puede retirarse.',
      orange: 'CANAL NARANJA - Revision documental requerida. Pendiente de validacion.',
      red: 'CANAL ROJO - Inspeccion fisica requerida. Mercancia retenida.'
    };

    // Recargar expediente para obtener datos actualizados del channelService
    const updatedExpedition = await Expedition.findById(expedition._id);

    res.json({
      success: true,
      data: {
        mrn: aeatResponse.mrn,
        lrn: updatedExpedition.declaration.lrn,
        channel: aeatResponse.channel,
        channelDescription: channelMessages[aeatResponse.channel],
        status: updatedExpedition.status,
        declaration: updatedExpedition.declaration,
        duties: aeatResponse.duties,
        liquidacion: aeatResponse.liquidacion,
        certificados: aeatResponse.certificados,
        estimatedRelease: aeatResponse.estimatedRelease,
        simulated: aeatResponse.simulated,
        message: mensajeDePresentacion(aeatResult, usaCau, channelMessages[aeatResponse.channel], aeatResponse.simulated),
        // Datos adicionales del procesamiento de canal
        channelProcessing: channelResult ? {
          actions: channelResult.actions,
          requirementId: channelResult.requirementId,
          requirementNumber: channelResult.requirementNumber,
          levanteNumber: channelResult.levanteNumber,
          levanteDate: channelResult.levanteDate,
          pendingCertificates: channelResult.pendingCertificates
        } : null
      }
    });

  } catch (error) {
    // Datos que faltan (EORI, datos del H1): 422 con lo que hay que completar.
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error enviando declaracion a AEAT:', error);
    res.status(500).json({
      success: false,
      error: 'Error al enviar declaracion: ' + error.message
    });
  }
};

/**
 * Valida el body de /h1/generate-direct.
 *
 * declarationValidators.generateH1 (la ruta hermana /h1/generate) exige
 * expeditionId como ObjectId y por eso no sirve aqui: el modo formulario de
 * esta ruta crea el expediente EN el propio request, sin id previo. Por eso
 * esta ruta llevaba "sin validaciones estrictas" en el comentario -- ningun
 * campo del formulario (descripcion, TARIC, destinatario) se comprobaba antes
 * de guardarlo, así que un campo vacio o mal escrito quedaba en el expediente
 * en silencio en vez de bloquear la creacion.
 *
 * Devuelve un array de mensajes de error; vacio si el body es valido.
 */
function validateH1DirectBody(body) {
  const errores = [];

  if (body.expeditionId) {
    if (!mongoose.Types.ObjectId.isValid(body.expeditionId)) {
      errores.push('ID de expediente invalido');
    }
    return errores;
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    errores.push('Debe incluir al menos un articulo (items)');
  } else {
    body.items.forEach((item, i) => {
      if (!item?.description || !String(item.description).trim()) {
        errores.push(`Artículo ${i + 1}: falta la descripción`);
      }
      if (item?.taricCode && !/^\d{6,10}$/.test(String(item.taricCode))) {
        errores.push(`Artículo ${i + 1}: código TARIC inválido (${item.taricCode})`);
      }
    });
  }

  if (!body.recipient?.name || !String(body.recipient.name).trim()) {
    errores.push('El destinatario requiere nombre');
  }
  if (!body.recipient?.eori && !body.recipient?.nif) {
    errores.push('El destinatario requiere EORI o NIF');
  }
  if (!body.sender?.name || !String(body.sender.name).trim()) {
    errores.push('El remitente requiere nombre');
  }

  return errores;
}

/**
 * Generar H1 directamente (modo clasico con expediente existente, o modo
 * formulario que crea el expediente en el propio request)
 * POST /api/declarations/h1/generate-direct
 */
const generateH1Direct = async (req, res) => {
  try {
    const body = req.body;

    const erroresValidacion = validateH1DirectBody(body);
    if (erroresValidacion.length > 0) {
      return res.status(400).json({ success: false, error: erroresValidacion.join('; '), errors: erroresValidacion });
    }

    let expedition;

    if (body.expeditionId) {
      // Modo clasico: usar expediente existente
      expedition = await Expedition.findById(body.expeditionId);
      // Sin esto se podria generar un H1 sobre el expediente de otro tenant
      // pasando su id en el body. ensureSameTenant ya cubre el 404.
      if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    } else {
      // Modo directo desde formulario H1: crear expediente automaticamente
      const tenantId = req.user?.tenantId;
      const expId = `EXP-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase()}`;

      // Mapear items del formulario a goods del expediente
      const goods = (body.items || []).map((item, idx) => ({
        itemNumber: idx + 1,
        description: item.description || '',
        taricCode: (item.taricCode || '').padEnd(10, '0'),
        hsCode: (item.taricCode || '').substring(0, 6),
        originCountry: item.countryOfOrigin || body.dispatchCountry?.code || '',
        quantity: parseInt(item.supplementaryUnits) || parseInt(item.packageCount) || 1,
        unit: 'KG',
        grossWeight: parseFloat(item.grossWeight) || 0,
        netWeight: parseFloat(item.netWeight) || 0,
        supplementaryUnits: item.supplementaryUnits || '',
        invoiceValue: parseFloat(item.itemPrice) || 0,
        currency: body.currency || 'EUR',
        statisticalValue: parseFloat(item.statisticalValue) || parseFloat(item.itemPrice) || 0,
        packages: {
          quantity: parseInt(item.packageCount) || 1,
          type: item.packageType || 'CT',
          marks: item.marks || 'N/M'
        },
        // El tipo del arancel no viene en el formulario: sin calcular, no 0 %.
        vatRate: 21,
        vatAmount: 0
      }));

      // Calcular totales
      const totalGrossWeight = goods.reduce((s, g) => s + g.grossWeight, 0);
      const totalNetWeight = goods.reduce((s, g) => s + g.netWeight, 0);
      const totalValue = goods.reduce((s, g) => s + g.invoiceValue, 0);
      const totalPackages = goods.reduce((s, g) => s + g.packages.quantity, 0);

      // Determinar transporte
      const transportModeMap = { '1': 'maritime', '2': 'rail', '3': 'road', '4': 'air', '5': 'postal' };

      expedition = new Expedition({
        expeditionId: expId,
        tenantId,
        country: 'ES',
        operationType: 'import',
        transportMode: transportModeMap[body.borderTransportMode] || 'air',
        status: 'documents_validated',
        priority: 'normal',
        client: {
          companyName: body.recipient?.name || '',
          nif: (body.recipient?.eori || '').replace(/^ES/, ''),
          eori: body.recipient?.eori || '',
          address: {
            street: body.recipient?.address || '',
            city: body.recipient?.city || '',
            postalCode: body.recipient?.postalCode || '',
            country: body.recipient?.country || 'ES'
          }
        },
        exporter: {
          companyName: body.sender?.name || '',
          address: body.sender?.address || '',
          city: body.sender?.city || '',
          country: body.sender?.country || ''
        },
        goods,
        goodsSummary: {
          totalItems: goods.length,
          totalPackages,
          totalGrossWeight,
          totalNetWeight,
          totalValue
        },
        calculations: {
          invoiceTotal: parseFloat(body.totalInvoiceAmount) || totalValue,
          invoiceCurrency: body.currency || 'EUR',
          exchangeRate: parseFloat(body.exchangeRate) || 1,
          invoiceTotalEur: parseFloat(body.totalInvoiceAmount) || totalValue,
          customsValue: parseFloat(body.totalStatisticalValue) || parseFloat(body.totalInvoiceAmount) || totalValue,
          totalDuties: (body.taxes || []).filter(t => t.classCode === 'A00').reduce((s, t) => s + (parseFloat(t.amount) || 0), 0),
          totalVat: (body.taxes || []).filter(t => t.classCode === 'B00').reduce((s, t) => s + (parseFloat(t.amount) || 0), 0),
          totalTaxes: (body.taxes || []).reduce((s, t) => s + (parseFloat(t.amount) || 0), 0)
        },
        transport: {
          documentNumber: body.referenceNumber || '',
          vehicleId: body.transportIdAtDeparture || '',
          vehicleNationality: body.borderTransportNationality || '',
          arrivalPort: body.customsOffice || ''
        },
        declaration: {
          type: 'H1',
          declarationType: body.declarationAdditional || 'A',
          // «4000» = regimen solicitado (40) + precedente (00), D.E. 1/10
          regime: (body.items?.[0]?.procedure || '4000').substring(0, 2),
          previousRegime: (body.items?.[0]?.procedure || '4000').substring(2, 4) || '00',
          preference: body.items?.[0]?.preference || '100',
          customsOffice: body.customsOffice || 'ES002801',
          status: 'draft'
        },
        timeline: [{
          action: 'expedition_created',
          description: 'Expediente creado desde formulario H1 directo',
          userId: req.user?._id,
          performedBy: req.user?.name || 'Sistema',
          timestamp: new Date()
        }]
      });

      await expedition.save();
      logger.info(`Expediente creado desde H1 directo: ${expId}`);
    }

    if (expedition.operationType !== 'import') {
      return res.status(400).json({ success: false, error: 'H1 solo es aplicable para importaciones' });
    }

    if (responderSiYaPresentada(res, expedition)) return;

    // Calcular totales si no existen
    if (!expedition.goodsSummary || !expedition.goodsSummary.totalValue) {
      expedition.goodsSummary = {
        totalItems: expedition.goods?.length || 0,
        totalPackages: expedition.goods?.reduce((sum, g) => sum + (g.packages?.quantity || 1), 0) || 0,
        totalGrossWeight: expedition.goods?.reduce((sum, g) => sum + (g.grossWeight || 0), 0) || 0,
        totalNetWeight: expedition.goods?.reduce((sum, g) => sum + (g.netWeight || 0), 0) || 0,
        totalValue: expedition.goods?.reduce((sum, g) => sum + (g.invoiceValue || 0), 0) || 0
      };
    }

    // Regimen de cuatro cifras del formulario (solicitado + precedente) o el del
    // expediente con el precedente y el adicional elegidos en «Datos para presentar el H1».
    const procedimiento = body.items?.[0]?.procedure;
    const regime = procedimiento?.substring(0, 2) || expedition.declaration?.regime || '40';
    const previousRegime = procedimiento?.substring(2, 4)
      || (regime === expedition.declaration?.regime && expedition.declaration?.previousRegime) || '00';
    const additionalProcedure = expedition.declaration?.additionalProcedure || '000';
    const preference = body.items?.[0]?.preference || expedition.declaration?.preference || '100';

    // Grupaje (LCL): sin la sumaria de la desconsolidacion no hay H1 (422).
    if (hayQueComprobarSumaria(expedition)) {
      await exigirSumaria(expedition, await tenantDelExpediente(expedition));
    }

    const totalesInvalidosDirecto = h1Generator.totalesNoDeclarables(expedition);
    if (totalesInvalidosDirecto) {
      return res.status(400).json({ success: false, error: totalesInvalidosDirecto });
    }

    // Generar H1 directamente con h1Generator
    const tenant = await tenantDelExpediente(expedition);
    const h1Declaration = h1Generator.generate(expedition, {
      regime,
      previousRegime,
      additionalProcedure,
      preference
    }, { tenant, cambio: await cambioDelExpediente(expedition), cambiosGastos: await cambiosDeLosGastos(expedition) });

    const aduanaElegida = body.customsOffice || expedition.declaration?.customsOffice;

    // Actualizar expediente
    expedition.declaration = {
      // Lo que la agente eligio para este expediente (forma de pago, GRN) no
      // lo genera el H1: se conserva (antes se perdia al generar, 17/Nov/2026).
      ...datosDeLaAgente(expedition.declaration),
      type: 'H1',
      declarationType: body.declarationAdditional || 'A',
      lrn: h1Declaration.lrn,
      regime,
      previousRegime,
      additionalProcedure,
      preference,
      customsOffice: h1Declaration.data.declarationHeader?.customsOfficePresentation || body.customsOffice || 'ES002801',
      declarationDate: new Date(),
      status: 'draft',
      xmlContent: h1Declaration.xml,
      h1Data: h1Declaration.data
    };
    await ajustarVistaPreviaAlServicio(expedition, tenant, aduanaElegida);

    expedition.status = 'ready_for_declaration';

    // Timeline
    if (!expedition.timeline) expedition.timeline = [];
    expedition.timeline.push({
      action: 'h1_generated',
      description: 'Declaracion H1 generada',
      userId: req.user?._id,
      performedBy: req.user?.name || 'Sistema',
      timestamp: new Date(),
      metadata: { lrn: h1Declaration.lrn, regime }
    });

    await expedition.save();

    logger.info(`H1 generado (directo): ${expedition.expeditionId} - LRN: ${h1Declaration.lrn}`);

    res.json({
      success: true,
      data: {
        _id: expedition._id,
        id: expedition._id,
        expeditionId: expedition.expeditionId,
        declaration: expedition.declaration,
        // Lo guardado en el expediente: con el servicio CAU ya es lo que se envia a la AEAT.
        h1Data: expedition.declaration.h1Data,
        xml: expedition.declaration.xmlContent,
        summary: h1Declaration.summary,
        warnings: []
      }
    });

  } catch (error) {
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error generando H1 directo:', error);
    res.status(500).json({
      success: false,
      error: 'Error al generar declaracion H1: ' + error.message
    });
  }
};

/**
 * Obtener resumen de declaracion
 * GET /api/declarations/:expeditionId/summary
 */
const getDeclarationSummary = async (req, res) => {
  try {
    const { expeditionId } = req.params;

    const expedition = await Expedition.findById(expeditionId);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (!expedition.declaration) {
      return res.status(404).json({
        success: false,
        error: 'No hay declaracion para este expediente'
      });
    }

    // Calcular totales
    const totals = {
      items: expedition.goods.length,
      totalValue: expedition.goodsSummary.totalValue,
      totalDuties: expedition.goods.reduce((sum, g) => sum + (g.dutyAmount || 0), 0),
      totalVat: expedition.goods.reduce((sum, g) => sum + (g.vatAmount || 0), 0),
      totalTaxes: 0
    };
    totals.totalTaxes = totals.totalDuties + totals.totalVat;

    const summary = {
      expeditionId: expedition.expeditionId,
      declarationType: expedition.declaration.type,
      mrn: expedition.declaration.mrn,
      lrn: expedition.declaration.lrn,
      status: expedition.declaration.status,
      channel: expedition.declaration.channel,
      regime: expedition.declaration.regime,
      preference: expedition.declaration.preference,
      importer: expedition.importer?.companyName || expedition.client.companyName,
      exporter: expedition.exporter?.companyName,
      customsOffice: expedition.declaration.customsOffice,
      dates: {
        declaration: expedition.declaration.declarationDate,
        submitted: expedition.declaration.submittedAt,
        acceptance: expedition.declaration.acceptanceDate,
        levante: expedition.declaration.levanteDate
      },
      totals,
      goods: expedition.goods.map((g, i) => ({
        item: i + 1,
        description: g.description,
        taricCode: g.taricCode,
        origin: g.originCountry,
        value: g.invoiceValue,
        weight: g.netWeight,
        duty: g.dutyAmount,
        vat: g.vatAmount
      }))
    };

    res.json({
      success: true,
      data: summary
    });

  } catch (error) {
    logger.error('Error obteniendo resumen:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener resumen de declaracion'
    });
  }
};

/**
 * Verificar elegibilidad para H7
 * GET /api/declarations/h7/check-eligibility/:expeditionId
 */
const checkH7Eligibility = async (req, res) => {
  try {
    const { expeditionId } = req.params;

    const expedition = await Expedition.findById(expeditionId);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const eligibility = h7Generator.isEligibleForH7(expedition);

    res.json({
      success: true,
      data: {
        expeditionId: expedition.expeditionId,
        eligible: eligibility.eligible,
        reason: eligibility.reason,
        currentValue: expedition.goodsSummary?.totalValue || 0,
        valueLimit: 150,
        operationType: expedition.operationType,
        hasIOSS: !!expedition.ecommerce?.iossNumber
      }
    });

  } catch (error) {
    logger.error('Error verificando elegibilidad H7:', error);
    res.status(500).json({
      success: false,
      error: 'Error al verificar elegibilidad H7'
    });
  }
};

/**
 * Generar declaracion H7 (bajo valor)
 * POST /api/declarations/h7/generate
 */
const generateH7 = async (req, res) => {
  try {
    const { expeditionId, iossNumber, customsOffice, forceGenerate } = req.body;

    const expedition = await Expedition.findById(expeditionId)
      .populate('documents');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (expedition.operationType !== 'import') {
      return res.status(400).json({
        success: false,
        error: 'H7 solo es aplicable para importaciones'
      });
    }

    if (responderSiYaPresentada(res, expedition)) return;

    // Verificar elegibilidad
    const eligibility = h7Generator.isEligibleForH7(expedition);
    if (!eligibility.eligible && !forceGenerate) {
      return res.status(400).json({
        success: false,
        error: eligibility.reason,
        eligibility
      });
    }

    // Calcular totales si no existen
    if (!expedition.goodsSummary || !expedition.goodsSummary.totalValue) {
      expedition.goodsSummary = {
        totalItems: expedition.goods?.length || 0,
        totalPackages: expedition.goods?.reduce((sum, g) => sum + (g.packages?.quantity || 1), 0) || 0,
        totalGrossWeight: expedition.goods?.reduce((sum, g) => sum + (g.grossWeight || 0), 0) || 0,
        totalNetWeight: expedition.goods?.reduce((sum, g) => sum + (g.netWeight || 0), 0) || 0,
        totalValue: expedition.goods?.reduce((sum, g) => sum + (g.invoiceValue || 0), 0) || 0
      };
    }

    // Generar H7
    const tenant = await tenantDelExpediente(expedition);
    const h7Declaration = h7Generator.generate(expedition, {
      iossNumber: iossNumber || expedition.iossNumber || expedition.ecommerce?.iossNumber,
      customsOffice,
      forceGenerate
    }, { tenant });

    // Actualizar expediente
    expedition.declaration = {
      type: 'H7',
      declarationType: h7Declaration.data.declarationType,
      lrn: h7Declaration.lrn,
      regime: h7Declaration.data.h7Type,
      customsOffice: h7Declaration.data.declarationHeader.customsOffice,
      declarationDate: new Date(),
      status: 'draft',
      xmlContent: h7Declaration.xml,
      h7Data: h7Declaration.data,
      vatCalculation: h7Declaration.data.vatCalculation
    };

    // Guardar el numero IOSS en el campo declarado del schema. Antes se escribia
    // a expedition.ecommerce.iossNumber, pero el schema de Expedition es estricto
    // y NO declara `ecommerce`: la asignacion se descartaba silenciosamente al
    // guardar y el IOSS del body nunca se persistia. El campo real es
    // expedition.iossNumber (declarado en el modelo).
    if (iossNumber) {
      expedition.iossNumber = iossNumber;
    }

    expedition.status = 'ready_for_declaration';

    // Timeline
    if (!expedition.timeline) expedition.timeline = [];
    expedition.timeline.push({
      action: 'h7_generated',
      description: 'Declaracion H7 (bajo valor) generada',
      userId: req.user?._id,
      performedBy: req.user?.name || 'Sistema',
      timestamp: new Date(),
      metadata: {
        lrn: h7Declaration.lrn,
        hasIOSS: !!h7Declaration.data.iossData,
        intrinsicValue: h7Declaration.data.shipment.intrinsicValue
      }
    });

    await expedition.save();

    logger.info(`H7 generado: ${expedition.expeditionId} - LRN: ${h7Declaration.lrn}`);

    res.json({
      success: true,
      data: {
        declaration: expedition.declaration,
        h7Data: h7Declaration.data,
        summary: h7Declaration.summary,
        eligibility: h7Declaration.eligibility,
        xml: h7Declaration.xml
      }
    });

  } catch (error) {
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error generando H7:', error);
    res.status(500).json({
      success: false,
      error: 'Error al generar declaracion H7: ' + error.message
    });
  }
};

/**
 * Enviar H7 a AEAT
 * POST /api/declarations/h7/submit/:expeditionId
 */
const submitH7 = async (req, res) => {
  try {
    const { expeditionId } = req.params;

    const expedition = await Expedition.findById(expeditionId);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (!expedition.declaration || expedition.declaration.type !== 'H7') {
      return res.status(400).json({
        success: false,
        error: 'No hay declaracion H7 generada. Primero genere el H7.'
      });
    }

    if (expedition.declaration.status === 'submitted') {
      return res.status(400).json({
        success: false,
        error: `H7 ya enviado. MRN: ${expedition.declaration.mrn}`
      });
    }

    // Este envio NO esta conectado con la AEAT. Antes fabricaba un MRN al azar,
    // asignaba canal y concedia el levante sin haber presentado nada: un
    // despacho que no existe. Se rechaza sin tocar el expediente; el H7 se
    // presenta desde la pantalla del H7 (POST /api/h7/:id/submit -> AltaH7V1).
    logger.warn(`Envio de H7 desde el expediente rechazado: no conectado con la AEAT (${expedition.expeditionId})`);
    return res.status(501).json({
      success: false,
      code: 'H7_SUBMIT_NOT_CONNECTED',
      error: 'El envío del H7 desde el expediente no está conectado con la AEAT. No se ha presentado nada. Presente el H7 desde la pantalla de declaraciones H7.'
    });

  } catch (error) {
    logger.error('Error enviando H7 a AEAT:', error);
    res.status(500).json({
      success: false,
      error: 'Error al enviar H7: ' + error.message
    });
  }
};

/**
 * Obtener estadisticas H7
 * GET /api/declarations/h7/stats
 */
const getH7Stats = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    // Sin el tenant las estadisticas agregan las expediciones de TODOS los
    // clientes. filtroTenantOPlataforma: tambien con un usuario sin tenant (legacy).
    const query = { 'declaration.type': 'H7', ...filtroTenantOPlataforma(req.user) };

    if (startDate || endDate) {
      query['declaration.declarationDate'] = {};
      if (startDate) query['declaration.declarationDate'].$gte = new Date(startDate);
      if (endDate) query['declaration.declarationDate'].$lte = new Date(endDate);
    }

    const expeditions = await Expedition.find(query);

    const stats = {
      total: expeditions.length,
      byStatus: {
        draft: 0,
        submitted: 0
      },
      byChannel: {
        green: 0,
        yellow: 0
      },
      withIOSS: 0,
      withoutIOSS: 0,
      totalValue: 0,
      totalVATCollected: 0,
      averageValue: 0,
      averageClearanceTime: 'N/A'
    };

    expeditions.forEach(exp => {
      // Por status
      const status = exp.declaration?.status || 'draft';
      if (stats.byStatus[status] !== undefined) stats.byStatus[status]++;

      // Por canal
      const channel = exp.declaration?.channel;
      if (channel && stats.byChannel[channel] !== undefined) stats.byChannel[channel]++;

      // IOSS
      if (exp.declaration?.h7Data?.iossData) {
        stats.withIOSS++;
      } else {
        stats.withoutIOSS++;
      }

      // Valores
      const value = exp.declaration?.h7Data?.shipment?.intrinsicValue || 0;
      stats.totalValue += value;

      const vat = exp.declaration?.vatCalculation?.vatAmount || 0;
      stats.totalVATCollected += vat;
    });

    stats.averageValue = stats.total > 0 ? (stats.totalValue / stats.total).toFixed(2) : 0;

    res.json({
      success: true,
      data: stats
    });

  } catch (error) {
    logger.error('Error obteniendo estadisticas H7:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener estadisticas H7'
    });
  }
};

// ===========================================
// AI ENDPOINTS - H1/AES DECLARATIONS
// ===========================================

/**
 * Validar declaración antes de envío con IA
 * POST /api/declarations/:expeditionId/ai/validate
 */
const aiValidateDeclaration = async (req, res) => {
  try {
    const { expeditionId } = req.params;
    const { declarationType } = req.body;

    const expedition = await Expedition.findById(expeditionId)
      .populate('documents');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const type = declarationType || expedition.declaration?.type || 'H1';
    logger.info(`AI: Validando declaración ${type} para ${expedition.expeditionId}`);

    const validation = await aiService.validateDeclarationBeforeSubmit(expedition, type);

    res.json({
      success: true,
      data: validation
    });

  } catch (error) {
    logger.error('Error en AI validate declaration:', error);
    res.status(500).json({
      success: false,
      error: 'Error al validar declaración'
    });
  }
};

/**
 * Detectar errores comunes con IA
 * POST /api/declarations/:expeditionId/ai/detect-errors
 */
const aiDetectErrors = async (req, res) => {
  try {
    const { expeditionId } = req.params;
    const { declarationType } = req.body;

    const expedition = await Expedition.findById(expeditionId)
      .populate('documents');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const type = declarationType || expedition.declaration?.type || 'H1';
    logger.info(`AI: Detectando errores en declaración ${type} para ${expedition.expeditionId}`);

    const errors = await aiService.detectDeclarationErrors(expedition, type);

    res.json({
      success: true,
      data: errors
    });

  } catch (error) {
    logger.error('Error en AI detect errors:', error);
    res.status(500).json({
      success: false,
      error: 'Error al detectar errores'
    });
  }
};

/**
 * Sugerir régimen y preferencia con IA
 * POST /api/declarations/:expeditionId/ai/suggest-regime
 */
const aiSuggestRegime = async (req, res) => {
  try {
    const { expeditionId } = req.params;

    const expedition = await Expedition.findById(expeditionId)
      .populate('documents');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (expedition.operationType !== 'import') {
      return res.status(400).json({
        success: false,
        error: 'Sugerencia de régimen solo disponible para importaciones'
      });
    }

    logger.info(`AI: Sugiriendo régimen para ${expedition.expeditionId}`);

    const suggestion = await aiService.suggestRegimeAndPreference(expedition);

    res.json({
      success: true,
      data: suggestion
    });

  } catch (error) {
    logger.error('Error en AI suggest regime:', error);
    res.status(500).json({
      success: false,
      error: 'Error al sugerir régimen'
    });
  }
};

/**
 * Predecir canal de despacho con IA
 * POST /api/declarations/:expeditionId/ai/predict-channel
 */
const aiPredictChannel = async (req, res) => {
  try {
    const { expeditionId } = req.params;
    const { declarationType } = req.body;

    const expedition = await Expedition.findById(expeditionId)
      .populate('documents');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const type = declarationType || expedition.declaration?.type || 'H1';
    logger.info(`AI: Prediciendo canal para ${expedition.expeditionId}`);

    const prediction = await aiService.predictDeclarationChannel(expedition, type);

    // Guardar predicción en el expediente
    if (!expedition.aiAnalysis) expedition.aiAnalysis = {};
    expedition.aiAnalysis.channelPrediction = {
      ...prediction,
      predictedAt: new Date()
    };
    await expedition.save();

    res.json({
      success: true,
      data: prediction
    });

  } catch (error) {
    logger.error('Error en AI predict channel:', error);
    res.status(500).json({
      success: false,
      error: 'Error al predecir canal'
    });
  }
};

/**
 * Análisis completo de declaración con IA
 * POST /api/declarations/:expeditionId/ai/full-analysis
 */
const aiFullDeclarationAnalysis = async (req, res) => {
  try {
    const { expeditionId } = req.params;
    const { declarationType } = req.body;

    const expedition = await Expedition.findById(expeditionId)
      .populate('documents');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const type = declarationType || expedition.declaration?.type ||
                 (expedition.operationType === 'import' ? 'H1' : 'AES');

    logger.info(`AI: Análisis completo de declaración ${type} para ${expedition.expeditionId}`);

    const analysis = await aiService.fullDeclarationAnalysis(expedition, type);

    // Guardar análisis en el expediente
    if (!expedition.aiAnalysis) expedition.aiAnalysis = {};
    expedition.aiAnalysis.declarationAnalysis = {
      ...analysis,
      analyzedAt: new Date()
    };
    expedition.aiAnalysis.lastAnalysisAt = new Date();
    await expedition.save();

    // Registrar en timeline
    expedition.timeline.push({
      action: 'ai_declaration_analysis',
      description: `Análisis IA de declaración ${type} - Puntuación: ${analysis.overallReadiness?.score}%`,
      userId: req.user?._id,
      performedBy: 'LUCI AI',
      metadata: {
        readinessScore: analysis.overallReadiness?.score,
        estimatedChannel: analysis.overallReadiness?.estimatedChannel,
        blockingErrors: analysis.errors?.blockingErrors || 0
      }
    });
    await expedition.save();

    res.json({
      success: true,
      data: analysis
    });

  } catch (error) {
    logger.error('Error en AI full declaration analysis:', error);
    res.status(500).json({
      success: false,
      error: 'Error al realizar análisis completo'
    });
  }
};

/**
 * Obtener último análisis IA de declaración
 * GET /api/declarations/:expeditionId/ai/analysis
 */
const getAiDeclarationAnalysis = async (req, res) => {
  try {
    const { expeditionId } = req.params;

    const expedition = await Expedition.findById(expeditionId)
      .select('expeditionId declaration aiAnalysis tenantId'); // BUG FIX: incluir tenantId para que ensureSameTenant funcione

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    res.json({
      success: true,
      data: {
        expeditionId: expedition.expeditionId,
        declarationType: expedition.declaration?.type,
        declarationStatus: expedition.declaration?.status,
        analysis: expedition.aiAnalysis?.declarationAnalysis || null,
        channelPrediction: expedition.aiAnalysis?.channelPrediction || null,
        hasAnalysis: !!expedition.aiAnalysis?.declarationAnalysis
      }
    });

  } catch (error) {
    logger.error('Error obteniendo análisis IA de declaración:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener análisis'
    });
  }
};

/**
 * Aplicar sugerencias de régimen/preferencia
 * POST /api/declarations/:expeditionId/ai/apply-regime
 */
const applyRegimeSuggestion = async (req, res) => {
  try {
    const { expeditionId } = req.params;
    const { regime, additionalProcedure, preference } = req.body;

    const expedition = await Expedition.findById(expeditionId);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;

    if (!expedition.declaration) {
      // Si no hay declaración, crear una básica
      expedition.declaration = {
        type: expedition.operationType === 'import' ? 'H1' : 'AES',
        status: 'draft'
      };
    }

    // Actualizar régimen y preferencia
    // Otro regimen: el precedente elegido para el anterior ya no vale (D.E. 1/10).
    if (regime && regime !== expedition.declaration.regime) expedition.declaration.previousRegime = undefined;
    if (regime) expedition.declaration.regime = regime;
    if (additionalProcedure) expedition.declaration.additionalProcedure = additionalProcedure;
    if (preference) expedition.declaration.preference = preference;

    // Registrar en timeline
    expedition.timeline.push({
      action: 'regime_updated',
      description: `Régimen/preferencia actualizado: ${regime || expedition.declaration.regime}/${preference || expedition.declaration.preference}`,
      userId: req.user?._id,
      performedBy: req.user?.name || 'Sistema',
      metadata: { regime, additionalProcedure, preference, source: 'ai_suggestion' }
    });

    await expedition.save();

    logger.info(`Régimen aplicado: ${expedition.expeditionId} -> ${regime}/${preference}`);

    res.json({
      success: true,
      data: {
        regime: expedition.declaration.regime,
        additionalProcedure: expedition.declaration.additionalProcedure,
        preference: expedition.declaration.preference,
        message: 'Régimen y preferencia actualizados correctamente'
      }
    });

  } catch (error) {
    logger.error('Error aplicando régimen:', error);
    res.status(500).json({
      success: false,
      error: 'Error al aplicar sugerencia de régimen'
    });
  }
};

/**
 * Cancel H1 declaration
 * POST /api/declarations/:expeditionId/cancel
 */
const cancelDeclaration = async (req, res) => {
  try {
    const { Expedition } = require('../models');
    const aeatSubmitService = require('../services/aeat/aeatSubmitService');

    const expedition = await Expedition.findById(req.params.expeditionId);

    // Anular es irreversible y esta ruta solo exige el permiso
    // canApproveDeclarations, que es de tenant: sin esta comprobacion, quien lo
    // tenga podria anular ante la AEAT la declaracion de otro cliente conociendo
    // su expeditionId. ensureSameTenant ya devuelve 404 si no existe.
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (!expedition.declaration?.mrn) {
      return res.status(400).json({ success: false, error: 'La declaracion no tiene MRN asignado' });
    }

    // Declaracion presentada por el servicio CAU: la anulacion del DUA anterior
    // no le sirve. El servicio CAU solo anula lo que aun no esta activado; una
    // declaracion activada la anula la aduana a peticion del operador.
    const respuestaAeat = expedition.declaration.aeatResponse || {};
    if (respuestaAeat.servicio === SERVICIO_H2) {
      return res.status(409).json({
        success: false, code: 'ANULACION_POR_LA_ADUANA',
        error: 'La anulación de una vinculación a depósito (H2) se pide a la aduana o en la sede de la AEAT. Cuando esté anulada, márcala aquí como anulada por la aduana.'
      });
    }
    if (respuestaAeat.servicio === 'CC415AV1') {
      if (!anulacionDe(expedition).anulable) {
        return res.status(409).json({
          success: false,
          code: 'ANULACION_POR_LA_ADUANA',
          error: 'Una declaración ya activada no se puede anular por servicio web: hay que solicitar la anulación a la aduana. La resolución llega por la Bandeja de Entrada de la AEAT.'
        });
      }
      const motivo = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
      if (motivo.length < 5) {
        return res.status(400).json({ success: false, error: 'Indica el motivo de la anulación' });
      }
      const anulacion = await aeatSubmitService.anularH1Cau(expedition, { motivo });
      const { rawResponse, requestXML, ...resumen } = anulacion;
      if (!expedition.timeline) expedition.timeline = [];
      expedition.timeline.push({
        action: 'declaration_cancelled',
        description: `Anulacion enviada a AEAT. ${anulacion.success ? 'Aceptada' : 'Rechazada: ' + anulacion.error}`,
        performedBy: req.user?.name,
        userId: req.user?._id,
        metadata: { mrn: expedition.declaration.mrn, aeatResponse: resumen }
      });
      if (anulacion.success) {
        expedition.status = 'cancelled';
        expedition.declaration.cancelledAt = anulacion.fechaDecision ? new Date(anulacion.fechaDecision) : new Date();
      }
      await expedition.save();
      return res.status(anulacion.success ? 200 : 400).json({ success: anulacion.success, data: resumen, error: anulacion.error || undefined });
    }

    const result = await aeatSubmitService.cancelH1({
      mrn: expedition.declaration.mrn,
      reason: req.body.reason || '0',
      declaranteNIF: expedition.representative?.nif || '',
      aduanaDespacho: expedition.declaration?.customsOffice || ''
    });

    // Los expedientes antiguos pueden no tener timeline; sin esto el push
    // lanzaria y la anulacion ya enviada a AEAT no quedaria registrada.
    if (!expedition.timeline) expedition.timeline = [];
    expedition.timeline.push({
      action: 'declaration_cancelled',
      description: `Anulacion enviada a AEAT. ${result.success ? 'Aceptada' : 'Rechazada: ' + result.error}`,
      performedBy: req.user?.name,
      userId: req.user?._id,
      metadata: { mrn: expedition.declaration.mrn, aeatResponse: result }
    });

    if (result.success) {
      expedition.status = 'cancelled';
      expedition.declaration.cancelledAt = new Date();
    }

    await expedition.save();

    res.json({ success: true, data: result });
  } catch (error) {
    // El detalle va al log, no al cliente: error.message puede llevar rutas,
    // cadenas de conexion o respuestas crudas de AEAT.
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error cancelling declaration:', error);
    res.status(500).json({ success: false, error: 'Error al anular la declaracion' });
  }
};

/**
 * Consultar en la AEAT la declaracion sumaria registrada en el expediente
 * POST /api/declarations/:expeditionId/summary-declaration/verify
 *
 * No genera ni presenta nada: devuelve si el H1 podria seguir y lo que
 * respondio la AEAT, y lo deja guardado en el expediente.
 */
const verifySummaryDeclaration = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.expeditionId);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (!String(expedition.transport?.summaryDeclaration?.number || '').trim()) {
      return res.status(400).json({ success: false, error: 'El expediente no tiene declaracion sumaria registrada' });
    }

    const tenant = await tenantDelExpediente(expedition);
    const resultado = await verificarSumariaConAeat(expedition, {
      consultar: (referencia) => aeatSubmitService.consultarSumaria(expedition, referencia, { tenant })
    });

    if (resultado.consulta) {
      await Expedition.updateOne(
        { _id: expedition._id },
        { $set: { 'transport.summaryDeclaration.aeat': resultado.consulta } }
      );
    }

    res.json({
      success: true,
      data: {
        blocked: Boolean(resultado.bloqueo),
        reason: resultado.bloqueo,
        warning: resultado.aviso,
        aeat: resultado.consulta
      }
    });
  } catch (error) {
    if (responderSiFaltaIdentificacion(res, error)) return;
    logger.error('Error consultando la declaracion sumaria:', error);
    res.status(500).json({ success: false, error: 'Error al consultar la declaracion sumaria' });
  }
};

module.exports = {
  yaPresentada,
  responderSiYaPresentada,
  NO_MODIFICAR,
  activateH1,
  verifySummaryDeclaration,
  generateH1,
  generateH1Direct,
  getH1Requirements,
  getDeclarante,
  updateH1Data,
  getH1RegimeCatalog,
  getH1Status,
  validateH1DirectBody,
  generateAES,
  getXML,
  updateDeclaration,
  submitDeclaration,
  getDeclarationSummary,
  cancelDeclaration,
  // H7 endpoints
  checkH7Eligibility,
  generateH7,
  submitH7,
  getH7Stats,
  // AI endpoints
  aiValidateDeclaration,
  aiDetectErrors,
  aiSuggestRegime,
  aiPredictChannel,
  aiFullDeclarationAnalysis,
  getAiDeclarationAnalysis,
  applyRegimeSuggestion
};
