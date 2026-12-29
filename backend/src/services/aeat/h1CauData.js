/**
 * Del expediente de LUCI a los datos del H1 CAU (mensaje CC415A).
 *
 * Aqui estan las decisiones de negocio; el XML lo monta `h1CauXmlBuilder.js`.
 * Reglas citadas: guia tecnica de la AEAT v3.20 y «Reglas y condiciones» V4.10.
 *
 * No se inventa ningun dato: si falta algo obligatorio se devuelve un unico
 * error 422 con la lista completa de lo que hay que completar. El DUA antiguo
 * rellenaba huecos con valores fijos (matricula «ABC1234», provincia «28»,
 * un CMR con el numero del expediente) que la AEAT ya no debe recibir.
 */
const { regimenDelExpediente } = require('../../config/regimenesH1');
const { ErrorValidacion, eoriDe, esEspanola, formaRepresentacionDe } = require('../forms/identificadorAduanero');
const { cambioObligatorio, aEuros } = require('../divisas/cambioDelExpediente');
const { lugarDeEntrega } = require('../forms/lugarDeEntrega');
const { ajustesDelValor, ajustesDeLaPartida, valorConAjustes, CODIGO_TRANSPORTE_TRAS_LA_ENTRADA, CODIGO_BASE_IVA } = require('../forms/ajustesDelValor');
const { CODIGO_AJUSTE } = require('../forms/gastosHastaLaFrontera');
const { sinCodigoPostal } = require('./paisesSinCodigoPostal');
const { MODOS_ACTIVACION } = require('./h1CauActivacion');
const { separarDocumentosC44 } = require('./documentosC44');
const { comprobarLoQueLuciNoDeclara } = require('./h1NoGestionado');
const { ventaADistanciaDe, partidaDeVentaADistancia } = require('./ventaADistanciaH1');
const { gibraltarDe, vaHaciaGibraltar, ubicacionEnGibraltar, comprobarPreferencia, documentosDeGibraltar, partidaDeGibraltar, envioDeGibraltar } = require('./gibraltarH1');
const { problemasDelRegimen, sinTributo } = require('./reglasDelRegimen');
const { regimenEspecialDe, documentosDelRegimen, documentoDelPrecedente, exportacionPrevia, vieneDeOtroRegimen } = require('./regimenEspecial');
const { comprobarDeforestacion } = require('../taric/deforestacion/exigencia');
const { entregaExentaDe, clienteDeLaPartida } = require('./ivaIntracomunitario');
const { evaluarContingente } = require('../taric/contingentes/exigencia');
const { evaluarCodigosAdicionales, TRIBUTOS_PROVISIONALES, SIN_COMPROBAR } = require('../taric/codigosAdicionales/exigencia');
const { comprobarDerechoPorPeso } = require('./derechoPorPesoH1');
const { impuestoEspecialEnH1 } = require('./impuestoEspecial');
const { plasticoEnH1, comprobarLimite5kg } = require('./plasticoEnH1');
const { unidadesDeLaPartida } = require('./unidadesSuplementariasH1');
const {
  documentoDeTransporte, preferenciaDeLaPartida, tipoArancelDe, comprobarComercioEspecial, comprobarDeclaranteEstablecido,
  comprobarDestinoFinal, comprobarDescripcion
} = require('./h1CauReglas');

// Medios de pago que obligan a declarar garantia con regimen 40 (regla C0616).
// C0616 (Reglas de importacion CAU v4.11): garantia obligatoria con estos regimenes, sea cual sea el pago.
const REGIMENES_CON_GARANTIA = new Set(['44', '46', '48', '51', '53']);
const REGIMEN_SIN_GARANTIA = '5111';
// Material para catastrofes: «No garantiza» en H1REG372 (PRE, 26ES002801I01CZRR8, sin garantia).
const ADICIONAL_SIN_GARANTIA = 'D06';
// Regimenes en los que no se declaran los indicadores de valoracion (ESC0624, error 50214).
const SIN_INDICADORES_DE_VALORACION = new Set(['53', '71']);
const REGIMENES_ESPECIALES = new Set(['44', '46', '48', '51', '53']);
// C0699: la v4.11, que la exige tambien con las preferencias 4xx, rige en produccion desde el 13/1/2027; en PRE, ya.
const ORIGEN_PREFERENCIAL_4XX_DESDE = new Date('2027-01-12T23:00:00Z');
const PAGOS_CON_GARANTIA = new Set(['O', 'R', 'S', 'T', 'U', 'V', 'G']);
// Tipos de garantia que llevan GRN (regla C0648).
const GARANTIAS_CON_GRN = new Set(['0', '1', '2', '4']);
const MODO_FRONTERA = { sea: '1', maritime: '1', rail: '2', road: '3', air: '4' };
const AMBITOS_AUTORIZACION = { global: null, OCRE: 'OCRE', OSRE: 'OSRE' };
const DOCUMENTO_DIVISA_SIN_BCE = '1017';

const texto = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const redondear = (n) => Math.round(n * 100) / 100;

/** Identificador con prefijo de pais, como exige el esquema («ESB12345674»). */
function conPais(id, pais = 'ES') {
  const limpio = String(id || '').toUpperCase().replace(/[\s.-]/g, '');
  if (!limpio) return null;
  return /^[A-Z]{2}[A-Z0-9]/.test(limpio) && !/^[A-Z]\d{7}[A-Z0-9]$/.test(limpio) ? limpio : `${pais}${limpio}`;
}

/** «002801» o «ES002801» -> «ES002801». */
function aduana(valor) {
  const limpio = String(valor || '').toUpperCase().replace(/\s/g, '');
  if (/^[A-Z]{2}[A-Z0-9]{6}$/.test(limpio)) return limpio;
  return /^\d{6}$/.test(limpio) ? `ES${limpio}` : null;
}

/** Ubicacion de las mercancias «ES00RRRRAAAAAA» (14 caracteres, regla ESR0394). */
function ubicacionDe(expedition) {
  const enGibraltar = ubicacionEnGibraltar(expedition.declaration);
  if (enGibraltar) return enGibraltar;
  const declarada = texto(expedition.declaration?.goodsLocation);
  if (declarada && /^(ES00)?[A-Z0-9]{10}$/i.test(declarada)) return `ES00${declarada.slice(-10).toUpperCase()}`;
  const deSumaria = texto(expedition.transport?.summaryDeclaration?.aeat?.location);
  return deSumaria && /^[A-Z0-9]{10}$/i.test(deSumaria) ? `ES00${deSumaria.toUpperCase()}` : null;
}

/**
 * Aviso (no bloquea) cuando la aduana del expediente no es la del recinto de la
 * ubicacion: el H1 se presenta en la del recinto (ESR0001). Presentarlo en otra
 * aduana es despacho centralizado (autorizacion C513), que LUCI no soporta.
 */
function avisoAduanaDistinta(expedition) {
  const elegida = aduana(expedition?.declaration?.customsOffice);
  const ubicacion = expedition ? ubicacionDe(expedition) : null;
  if (!elegida || !ubicacion) return null;
  const recinto = `ES${ubicacion.slice(2, 8)}`;
  if (elegida === recinto) return null;
  return {
    codigo: 'ADUANA_DISTINTA_DEL_RECINTO',
    elegida,
    recinto,
    texto: `La aduana elegida (${elegida}) no es la del recinto donde están las mercancías (${recinto}): `
      + `el H1 se presentará en ${recinto}. Presentarlo en otra aduana es despacho centralizado y exige `
      + 'la autorización C513 de la AEAT, que LUCI no gestiona.'
  };
}

/** Aviso (no bloquea) cuando la ubicacion escrita en el expediente no es la que la AEAT da para la sumaria. */
function avisoUbicacionDistinta(expedition) {
  const declarada = expedition ? ubicacionDe(expedition)?.slice(4) : null;
  const deSumaria = texto(expedition?.transport?.summaryDeclaration?.aeat?.location)?.toUpperCase();
  if (!declarada || !deSumaria || declarada === deSumaria.slice(-10)) return null;
  return {
    codigo: 'UBICACION_DISTINTA_DE_LA_SUMARIA',
    texto: `La ubicación de las mercancías del expediente (${declarada}) no es la de la declaración sumaria (${deSumaria}): `
      + 'comprueba dónde está la mercancía antes de presentar.'
  };
}

/** Codigo de provincia (dos cifras) a partir del codigo postal español. */
function provinciaDe(direccion) {
  const cp = String(direccion?.postalCode || '').trim();
  return /^\d{5}$/.test(cp) && (direccion?.country || 'ES') === 'ES' ? cp.slice(0, 2) : null;
}

// Ceuta (51, 55) y Melilla (52, 56) no se admiten como destino si se despacha
// en la Peninsula o Baleares (error 26501 de la AEAT).
const CEUTA_Y_MELILLA = ['51', '52', '55', '56'];
// «Algeciras - Despacho Ceuta»: sin comprobar ante la AEAT, no se bloquea.
const ADUANA_ALGECIRAS_CEUTA = 'ES001132';
const RECINTOS_CANARIAS = ['35', '38'];
function comprobarProvinciaDestino(region, aduanaDespacho, faltan) {
  const recinto = String(aduanaDespacho || '').slice(4, 6);
  if (aduanaDespacho === ADUANA_ALGECIRAS_CEUTA) return;
  if (!recinto || !CEUTA_Y_MELILLA.includes(region) || [...CEUTA_Y_MELILLA, ...RECINTOS_CANARIAS].includes(recinto)) return;
  faltan.push(`provincia de destino: la AEAT no admite Ceuta ni Melilla (${region}) si se despacha en ${aduanaDespacho}; `
    + 'indica la provincia a la que va la mercancía o despacha en la aduana de esa ciudad');
}

function contactoDe(contacto, faltan, quien) {
  const c = { nombre: texto(contacto?.name), telefono: texto(contacto?.phone), email: texto(contacto?.email) };
  if (!c.nombre) faltan.push(`nombre de la persona de contacto ${quien}`);
  if (!c.telefono) faltan.push(`teléfono de la persona de contacto ${quien}`);
  if (!c.email) faltan.push(`correo de la persona de contacto ${quien}`);
  return c;
}

function exportadorDe(exporter, faltan) {
  const id = texto(eoriDe(exporter)) || texto(exporter?.vatNumber);
  if (id && /^[A-Z]{2}/i.test(id)) return { id: conPais(id) };
  // Sin identificador: nombre y direccion (regla ESC0030).
  const datos = {
    nombre: texto(exporter?.companyName),
    direccion: { calle: texto(exporter?.address), cp: texto(exporter?.postalCode), ciudad: texto(exporter?.city), pais: texto(exporter?.country) }
  };
  if (!datos.nombre) faltan.push('nombre del exportador');
  if (!datos.direccion.calle) faltan.push('dirección del exportador');
  if (!datos.direccion.ciudad) faltan.push('ciudad del exportador');
  if (!datos.direccion.pais) faltan.push('país del exportador');
  // Fuera de la CL505 lo exige la regla C0505 (error 50325); dentro, la AEAT
  // lo pide igualmente como parte de la «direccion completa» (error 50908).
  if (!datos.direccion.cp) {
    faltan.push(sinCodigoPostal(datos.direccion.pais)
      ? `código postal del exportador: la AEAT lo exige aunque ${datos.direccion.pais.toUpperCase()} no use códigos postales; si el exportador tiene EORI, basta con el EORI`
      : 'código postal del exportador');
  }
  return datos;
}

/**
 * Importador, declarante y representante segun la forma de representacion
 * (reglas ESC0638, R0520, ESC0008 y ESC0011): el grupo Representative solo
 * existe en la representacion directa, y entonces el declarante es el propio
 * importador; el contacto va en quien presenta.
 */
function partes(expedition, declarante, faltan) {
  const cliente = expedition.client || {};
  const idImportador = conPais(eoriDe(cliente) || (esEspanola(cliente) && (cliente.taxId || cliente.nif)));
  if (!idImportador) faltan.push(esEspanola(cliente) ? 'EORI o NIF del importador' : 'EORI del importador (no está en España: su NIF no sirve)');
  const idAgente = conPais(declarante?.eori);
  if (!idAgente) faltan.push('EORI del representante');
  const forma = formaRepresentacionDe(declarante, cliente);

  if (forma === '2') {
    return {
      forma,
      importador: { id: idImportador },
      declarante: { id: idImportador },
      representante: { id: idAgente, estado: '2', contacto: contactoDe(declarante?.contact, faltan, 'del representante') }
    };
  }
  const solicitado = regimenDelExpediente(expedition.declaration).slice(0, 2);
  if (forma !== '1' && idAgente !== idImportador && REGIMENES_ESPECIALES.has(solicitado)) {
    faltan.push(`forma de representación: con el régimen ${solicitado} la AEAT no admite la indirecta (regla ESR0521); usa la directa`);
  }
  return {
    forma,
    importador: { id: idImportador },
    declarante: { id: forma === '1' ? idImportador : idAgente, contacto: contactoDe(declarante?.contact, faltan, 'del declarante') },
    representante: null
  };
}

/** Garantia segun el medio de pago (aplazado) y el regimen solicitado (C0616). */
function garantiasDe(pago, faltan) {
  const { medio, grn, tipoGarantia = '1', regimen, adicional, provisionales = false } = pago;
  const solicitado = regimen.slice(0, 2);
  // El 71 (Gibraltar) lleva la garantia en el documento 9018.
  if (regimen === REGIMEN_SIN_GARANTIA || solicitado === '71') return [];
  const porRegimen = REGIMENES_CON_GARANTIA.has(solicitado) && adicional !== ADICIONAL_SIN_GARANTIA;
  // Con pago previo al levante (A) no se declara garantia aunque la agencia
  // tenga una configurada: se mostraba «A» junto a una garantia (UAT 16/Nov/2026).
  if (!porRegimen && !provisionales && !PAGOS_CON_GARANTIA.has(medio)) return [];
  if (GARANTIAS_CON_GRN.has(String(tipoGarantia)) && !texto(grn)) {
    faltan.push(`número de garantía (GRN): es obligatorio con ${porRegimen ? `el régimen ${solicitado}` : provisionales ? 'derechos antidumping o antisubvención provisionales, que se garantizan; se pone en Ajustes > Aduanas' : `el medio de pago «${medio}»`}`);
    return [];
  }
  return [{ tipo: String(tipoGarantia), referencias: [{ grn: texto(grn) }] }];
}

function entregaDe(expedition, paisExpedicion, faltan) {
  const entrega = lugarDeEntrega(expedition, paisExpedicion);
  if (!entrega) { faltan.push('incoterm'); return null; }
  if (!entrega.lugar) faltan.push('lugar del incoterm');
  return entrega;
}

function expedicionDe(expedition, numerosDePartida, modoSinSumaria, faltan) {
  const transporte = expedition.transport || {};
  const modo = String(expedition.transportMode || '').toLowerCase();
  const contenedores = (transporte.containers || []).map((c) => texto(c?.number)).filter(Boolean);
  const ubicacion = ubicacionDe(expedition);
  if (!ubicacion) faltan.push('ubicación de las mercancías (recinto y almacén)');
  if (!modoSinSumaria && !MODO_FRONTERA[modo]) faltan.push('modo de transporte');
  // La nacionalidad del medio activo es obligatoria salvo ferrocarril, postal e instalaciones fijas (ESC0931).
  const nacionalidad = texto(transporte.vehicleNationality);
  if (!nacionalidad && regimenDelExpediente(expedition.declaration).slice(0, 2) !== '71' && modo !== 'rail') faltan.push('nacionalidad del medio de transporte en frontera');
  const documento = documentoDeTransporte(expedition, faltan);

  return {
    contenedores: contenedores.length > 0,
    modoFrontera: modoSinSumaria || MODO_FRONTERA[modo],
    masaBruta: (expedition.goods || []).reduce((s, g) => s + (g.grossWeight || 0), 0),
    ucr: texto(expedition.expeditionId),
    // Cada contenedor debe decir que partidas lleva (ESC0907); LUCI no guarda el reparto: todas.
    equipos: contenedores.map((contenedor) => ({ contenedor, partidas: numerosDePartida })),
    ubicacion: ubicacion ? { tipo: 'B', calificador: 'Y', autorizacion: ubicacion } : null,
    // La AEAT rechaza el medio de llegada si no se declara el modo de transporte interior (50108), y
    // LUCI no pide ese modo en el H1: el buque o vuelo del expediente no se declara.
    medioLlegada: null,
    nacionalidadMedioActivo: nacionalidad ? nacionalidad.toUpperCase() : null,
    documentosTransporte: documento ? [documento] : []
  };
}

/** Sumaria como documento previo N337: MRN, bultos y kilos de la partida, y partida de la sumaria. */
function documentoPrevio(expedition, good, faltan) {
  const sumaria = expedition.transport?.summaryDeclaration;
  const mrn = texto(sumaria?.aeat?.mrn) || (/^\d{2}[A-Z]{2}[A-Z0-9]{14}$/i.test(String(sumaria?.number || '')) ? sumaria.number : null);
  const partida = Number(sumaria?.item);
  if (!mrn) { faltan.push('MRN de la declaración sumaria'); return []; }
  if (!(partida > 0)) { faltan.push('partida de la declaración sumaria'); return []; }
  return [{
    tipo: 'N337', referencia: mrn.toUpperCase(), tipoBultos: good.packages?.type, bultos: good.packages?.quantity,
    unidad: 'KGMG', cantidad: good.grossWeight, partida
  }];
}

const valorEnEuros = (good, cambio) => (cambio.tipo === 1 ? good.invoiceValue || 0 : aEuros(good.invoiceValue || 0, cambio.tipo));

/**
 * Ajustes del valor en aduana de cada partida, en euros y repartidos por su
 * valor: AK (flete y seguro hasta la UE fuera del precio), BA (transporte en
 * la UE dentro del precio) y los opcionales del expediente. Ver `ajustesDelValor.js`.
 */
function ajustesPorPartida(expedition, cambio, cambiosGastos, faltan) {
  const { ajustes, faltan: deLosAjustes } = ajustesDelValor(expedition, { cambios: { ...cambiosGastos, [cambio.divisa]: cambio } });
  faltan.push(...deLosAjustes);
  return ajustesDeLaPartida(ajustes, (expedition.goods || []).map((g) => valorEnEuros(g, cambio)));
}

/**
 * Adicionales 9** (pendencias, separata 37): exigen la autorizacion de declaracion
 * simplificada C512 (PRE 17/11/2026, error 20231 con 9OR). LUCI aun no la declara.
 */
function avisosDelAdicional(adicional, n, faltan) {
  // 9CO en solitario no lleva esa autorizacion (separata 37, regla 5545).
  if (/^9/.test(String(adicional || '')) && String(adicional).toUpperCase() !== '9CO') {
    faltan.push(`autorización de declaración simplificada (C512) para el régimen adicional ${String(adicional).toUpperCase()} de la partida ${n}: LUCI aún no la declara; usa otro adicional o presenta este H1 fuera de LUCI`);
  }
}

/** Sumaria o, si la mercancia viene de otro regimen, la declaracion que la incluyo en el. */
function documentosPreviosDe(expedition, good, n, { especial, gibraltar }, faltan) {
  if (gibraltar?.previos) return gibraltar.previos;
  if (vieneDeOtroRegimen(especial.regimen)) return documentoDelPrecedente(especial, good, n, faltan);
  return [...documentoPrevio(expedition, good, faltan), ...exportacionPrevia(especial, good, n)];
}

/** La medida 109 del Arancel Integrado, anotada al aplicar los datos de la AEAT (error 50928 si no se declaran). */
const exigenciaDeLaAeat = (good, codigo) => (good.aeatTariff?.codigoConUnidadSuplementaria === codigo
  ? { tipo: '', descripcion: 'la unidad de la medida 109 del Arancel Integrado de la AEAT' } : undefined);

function partidaDe(expedition, good, indice, contexto, faltan) {
  const n = indice + 1;
  const codigo = String(good.taricCode || '').replace(/\D/g, '');
  if (codigo.length !== 10) faltan.push(`código TARIC de 10 dígitos de la partida ${n}`);
  const valor = good.invoiceValue || 0;
  const valorEuros = valorEnEuros(good, contexto.cambio);
  // Ajustes A* suman y B* restan; el valor en aduana no puede ser negativo
  // (Informacion complementaria H1 v3.26, punto 5, pag. 63).
  const ajustes = contexto.ajustes[indice] || [];
  const valorAduana = valorConAjustes(valorEuros, ajustes);
  if (valorAduana < 0) {
    const deducido = ajustes.filter((a) => a.codigo.startsWith('B')).reduce((s, a) => s + a.importe, 0);
    faltan.push(`deducciones de la partida ${n} que no superen su valor (${deducido.toFixed(2)} EUR deducidos sobre ${valorEuros.toFixed(2)} EUR): el valor en aduana no puede ser negativo`);
  }
  const { especial, gibraltar } = contexto;
  const importeDe = (codigo) => ajustes.filter((a) => a.codigo === codigo).reduce((s, a) => s + a.importe, 0);
  // Valor estadistico: el de la frontera de la UE (factura + flete y seguro hasta
  // la UE − transporte posterior), sin los demas ajustes (canones, comisiones…).
  const valorFrontera = redondear(valorEuros + importeDe(CODIGO_AJUSTE) - importeDe(CODIGO_TRANSPORTE_TRAS_LA_ENTRADA));
  // Con contingente, el derecho y la preferencia son los de su medida; fuera de el
  // puede haber derechos adicionales (50 % del acero), que van en otro tributo A00.
  const { contingente, adicionales: derechosAdicionales, problemas: delContingente } = evaluarContingente(expedition, good, contexto.contingentes?.[indice], { valorEuros: valorAduana });
  delContingente.forEach((p) => faltan.push(`partida ${n}: ${p}`));
  // Codigo adicional TARIC de la casilla 33 y derechos antidumping o antisubvencion que lleva.
  const { codigos: codigosAdicionales, derechos, problemas: delCodigo, arancelDecidido } = evaluarCodigosAdicionales(expedition, good, contexto.codigosAdicionales?.[indice], { valorEuros: valorAduana });
  delCodigo.forEach((p) => faltan.push(`partida ${n}: ${p}`));
  // El aviso del derecho por peso ya explica por que no hay tipo: no se piden las dos cosas.
  const porPeso = !contingente && !arancelDecidido && comprobarDerechoPorPeso(good, contexto.derechosNoPorcentuales?.[codigo], { n, valorAduana, preferencia: expedition.declaration?.preference }, faltan);
  const venta = partidaDeVentaADistancia(contexto.ventaADistancia, good, { n, valorEuros, medioDePago: contexto.medioDePago }, faltan);
  const tipoArancel = venta.arancel || gibraltar?.preferenciaFija ? 0 : contingente ? contingente.porcentaje || 0 : porPeso ? good.dutyRate || 0 : tipoArancelDe(good, n, faltan);
  const tipoIva = good.vatRate ?? 21;
  const adicional = String(expedition.declaration?.additionalProcedure || '');
  const adicionalDeclarado = /^[A-Z0-9]{3}$/i.test(adicional) && adicional !== '000' ? adicional.toUpperCase() : '';
  // Un derecho que no se paga ni garantiza (retorno, franquicia…) no se declara ni entra en la base del IVA.
  const lineasDeArancel = venta.arancel ? [venta.arancel] : (sinTributo('arancel', especial.regimen, adicionalDeclarado) ? [] : [tipoArancel, ...derechosAdicionales.map((a) => a.porcentaje)])
    .map((tipoImpositivo) => ({ tipoImpositivo, importe: valorAduana, cuota: redondear(valorAduana * tipoImpositivo / 100) }));
  // Los provisionales se garantizan: no entran en la base del IVA que se paga.
  const definitivos = derechos.filter((d) => !d.provisional).reduce((s, d) => s + d.base.cuota, 0);
  const arancel = redondear(lineasDeArancel.reduce((s, l) => s + l.cuota, 0) + definitivos);
  // Base del IVA = valor en aduana (ya sin el BA) + arancel. El transporte
  // deducido NO se vuelve a sumar: asi liquida la AEAT. Comprobado en PRE el
  // 16/11/2026 (DAP 10.000 EUR, BA 1.000: B00 10.080 / 2.116,80; MRN
  // 26ES002801I01BQ0R1, fixture dap-ba-respuesta-real-002801.xml).
  // Impuesto especial (cerveza, alcohol...): codigo nacional adicional y, si
  // se devenga, su tributo; su cuota forma parte de la base del IVA (art. 83
  // LIVA). Comprobado en PRE el 16/11/2026 (MRN 26ES002801I01BQYR8).
  const ie = impuestoEspecialEnH1(good, contexto.medioDePago);
  // Impuesto sobre envases de plastico no reutilizables (ver plasticoEnH1):
  // tributo 1PL a 0,45 EUR/kg, exenciones 1P1-1P5 y certificado de reciclado
  // 1135. La cuota entra en la base del IVA. Comprobado en PRE el 16/11/2026
  // (10 kg: 1PL 4,50 y B00 sobre 5.380,50; MRN 26ES002801I01BRAR7; con otro
  // tipo, error 2878 «El tipo correcto es: 0.45»).
  const plastico = plasticoEnH1(good, contexto.medioDePago, n, faltan);
  // Gastos a añadir a la base del IVA (THC, T3…; codigo CA): no son valor en aduana.
  const baseIva = redondear(valorAduana + arancel + venta.tasa + ie.cuota + plastico.cuota + importeDe(CODIGO_BASE_IVA));
  const tipoBulto = String(good.packages?.type || '').toUpperCase();
  if (!/^[A-Z0-9]{2}$/.test(tipoBulto)) faltan.push(`tipo de bulto (código de dos letras) de la partida ${n}`);
  if (!(good.packages?.quantity > 0)) faltan.push(`número de bultos de la partida ${n}`);
  if (!(good.netWeight > 0)) faltan.push(`masa neta de la partida ${n}`);
  if (!texto(good.originCountry)) faltan.push(`país de origen de la partida ${n}`);
  avisosDelAdicional(adicional, n, faltan);
  comprobarDestinoFinal(expedition.declaration, good, n, faltan, especial.vincula);
  const preferencia = venta.preferencia || gibraltar?.preferenciaFija ? venta.preferencia || gibraltar.preferenciaFija : contingente ? contingente.preferencia : preferenciaDeLaPartida(expedition.declaration, good, n, faltan);
  comprobarPreferencia(gibraltar, { preferencia, origen: texto(good.originCountry)?.toUpperCase(), contingente }, n, faltan);
  const descripcion = texto(good.descriptionEs) || texto(good.description);
  comprobarDescripcion(descripcion, n, faltan);
  comprobarDeforestacion(expedition, good, indice, contexto.deforestacion, contexto.fecha, faltan);
  const documentosC44 = separarDocumentosC44(good.documentosC44);
  // Con su propia factura en la casilla 44, la partida no lleva la del expediente.
  const conFacturaPropia = documentosC44.justificativos.some((d) => d.tipo === 'N380');
  const documentosJustificativos = [
    ...(contexto.factura && !conFacturaPropia ? [{ tipo: 'N380', referencia: contexto.factura }] : []),
    ...documentosC44.justificativos,
    ...plastico.documentos,
    ...documentosDelRegimen(especial, good, n, faltan),
    ...venta.documentos,
    ...documentosDeGibraltar(gibraltar, good, { n, arancel }, faltan)
  ];
  problemasDelRegimen({ regimen: especial.regimen, adicional: adicionalDeclarado, documentos: documentosJustificativos.map((d) => d.tipo) })
    .forEach((p) => faltan.push(`partida ${n}: ${p}`));

  return partidaDeGibraltar(gibraltar, {
    numero: n,
    // El valor estadistico va siempre en euros y es el valor en la frontera de la UE (CIF).
    valorEstadistico: good.statisticalValue && good.statisticalValue !== valor ? good.statisticalValue : valorFrontera,
    regimen: {
      // D.E. 1/10: solicitado + precedente del catalogo (config/regimenesH1); lo guardado antes es 40 + 00.
      solicitado: especial.regimen.slice(0, 2),
      precedente: especial.regimen.slice(2, 4),
      adicionales: [
        ...(adicionalDeclarado ? [adicionalDeclarado] : []),
        ...plastico.adicionales
      ]
    },
    origen: texto(good.originCountry)?.toUpperCase(),
    ...(/^[23]/.test(preferencia) || (/^4/.test(preferencia) && !gibraltar && contexto.admiteOrigen4xx) ? { origenPreferencial: texto(good.originCountry)?.toUpperCase() } : {}),
    ...(contingente ? { numeroContingente: contingente.numeroOrden } : {}),
    descripcion,
    codigo: {
      sa6: codigo.slice(0, 6), nc2: codigo.slice(6, 8), taric2: codigo.slice(8, 10),
      ...(codigosAdicionales.length > 0 ? { adicionalesTaric: codigosAdicionales } : {}),
      ...(ie.adicionalesNacionales.length > 0 ? { adicionalesNacionales: ie.adicionalesNacionales } : {})
    },
    masaBruta: good.grossWeight, masaNeta: good.netWeight,
    unidadesSuplementarias: unidadesDeLaPartida(good, contexto.unidadesExigidas?.[codigo] || exigenciaDeLaAeat(good, codigo), n, faltan),
    // El importe de factura va en la divisa de la factura; las bases, en euros.
    // Una divisa sin tipo del BCE se declara en euros (el contravalor).
    importeFactura: contexto.cambio.sinTipoBce ? valorEuros : valor,
    preferencia,
    tributos: [
      ...lineasDeArancel.map((linea) => ({ tipo: 'A00', medioDePago: contexto.medioDePago, bases: [linea] })),
      ...derechos.map((d) => ({ tipo: d.tributo, medioDePago: contexto.medioDePago, bases: [d.base] })),
      ...venta.tributos,
      ...(ie.tributo ? [ie.tributo] : []),
      ...(plastico.tributo ? [plastico.tributo] : []),
      // Con un 42 o 63, o con un adicional de exencion, no se liquida B00.
      ...(sinTributo('iva', especial.regimen, adicionalDeclarado) ? [] : [{ tipo: 'B00', medioDePago: contexto.medioDePago, bases: [{ tipoImpositivo: tipoIva, importe: baseIva, cuota: redondear(baseIva * tipoIva / 100) }] }])
    ],
    bultos: [{ tipo: tipoBulto, numero: good.packages?.quantity, marcas: texto(good.packages?.marks) || 'S/M' }],
    documentosPrevios: documentosPreviosDe(expedition, good, n, contexto, faltan),
    // Factura (N380) y los documentos de la casilla 44 que la agente ha
    // añadido a la partida a partir del Arancel Integrado de la AEAT.
    documentosJustificativos,
    referenciasAdicionales: [...documentosC44.referencias, ...venta.referencias],
    ...(especial.vincula?.informacion?.length > 0 ? { informacionAdicional: especial.vincula.informacion } : {}),
    valoracion: {
      metodo: String(expedition.valuation?.method || '1'),
      // Guia CAU v3.20 pag. 73: AdditionsAndDeductions (code CSRDC791, amount) solo por partida.
      ajustes
    },
    ...(SIN_INDICADORES_DE_VALORACION.has(especial.regimen.slice(0, 2)) ? {} : { indicadoresValoracion: '0000' }),
    referenciasFiscales: clienteDeLaPartida(contexto.entregaExenta, good, n, faltan)
  });
}

/** Garantias que se declaran en el H1: la del expediente o, si no, la de Ajustes de la agencia. */
function garantiasDelH1(expedition, tenant, faltan = [], { provisionales = false } = {}) {
  const decl = expedition.declaration || {};
  const config = tenant?.customsConfig || {};
  const medio = String(decl.paymentMethod || config.medioDePago || 'A').toUpperCase();
  const regimen = regimenDelExpediente(decl);
  // La garantia de un regimen especial puede ser otra (la del titular): solo se usa con el.
  const delRegimen = REGIMENES_CON_GARANTIA.has(regimen.slice(0, 2)) ? decl.datosRegimen?.garantiaGRN : null;
  return { medio, garantias: garantiasDe({ medio, grn: delRegimen || decl.guaranteeGRN || config.garantiaGRN, tipoGarantia: config.tipoGarantia, regimen, adicional: String(decl.additionalProcedure || '').toUpperCase(), provisionales }, faltan) };
}

/** Garantia que se declara, para enseñarla: null si no se declara o falta. */
function garantiaDeclarada(expedition, tenant) {
  const [garantia] = garantiasDelH1(expedition, tenant).garantias;
  return garantia ? { guaranteeType: garantia.tipo, grn: garantia.referencias[0].grn || null } : null;
}

/**
 * @param {object} expedition
 * @param {{ declarante: object, cambio?: object, cambiosGastos?: object, tenant?: object, mensajeId: string, lrn?: string, fecha?: Date, test?: boolean }} opciones
 *   `cambiosGastos`: tipos oficiales de las divisas del flete y del seguro (`cambiosDeLosGastos`)
 * @returns {object} datos para `buildH1CauXML`
 * @throws {ErrorValidacion} 422 con `faltan`: lo que hay que completar
 */
function expeditionToH1CauData(expedition, { declarante, cambio, cambiosGastos = {}, tenant, mensajeId, lrn, fecha = new Date(), test = true, predeclaracion = null, unidadesExigidas = {}, derechosNoPorcentuales = {}, deforestacion = [], contingentes = [], codigosAdicionales = [] } = {}) {
  // Predeclaracion (tipo D): la activa la aduana cuando la sumaria este activa, o el operador con CC432A.
  if (predeclaracion && !MODOS_ACTIVACION.includes(predeclaracion)) {
    throw new ErrorValidacion(`El modo de activación de la predeclaración debe ser ${MODOS_ACTIVACION.join(' u ')}`, { code: 'MODO_ACTIVACION_NO_VALIDO' });
  }
  const faltan = [];
  const decl = expedition.declaration || {};
  const goods = expedition.goods || [];
  const tipoCambio = cambioObligatorio(expedition, cambio);

  const { medio: medioDePago } = garantiasDelH1(expedition, tenant);

  const personas = partes(expedition, declarante, faltan);
  const ubicacion = ubicacionDe(expedition);
  // La aduana de despacho es la del recinto donde estan las mercancias (los
  // ocho primeros caracteres de la ubicacion, regla ESR0001). Declarar otra es
  // un despacho centralizado nacional, que exige una autorizacion (C513) que
  // LUCI no gestiona: la AEAT lo rechaza con el error 10940. La aduana del
  // expediente solo se usa si no se conoce la ubicacion.
  const aduanaDespacho = (ubicacion ? aduana(`ES${ubicacion.slice(2, 8)}`) : null) || aduana(decl.customsOffice || tenant?.customsConfig?.customsOffice);
  if (!aduanaDespacho) faltan.push('aduana de despacho');
  if (!texto(decl.lrn) && !texto(lrn)) faltan.push('referencia local de la declaración (LRN)');
  if (goods.length === 0) faltan.push('al menos una partida');

  const paisDelExportador = (texto(expedition.exporter?.country) || texto(goods[0]?.originCountry) || '').toUpperCase() || null;
  if (!paisDelExportador) faltan.push('país de expedición');
  const grnDeclarado = decl.datosRegimen?.garantiaGRN || decl.guaranteeGRN || tenant?.customsConfig?.garantiaGRN;
  const gibraltar = gibraltarDe({ declaration: decl, regimen: regimenDelExpediente(decl), aduana: aduanaDespacho, paisExpedicion: paisDelExportador, forma: personas.forma, titular: personas.declarante?.id, grn: grnDeclarado }, faltan);
  const paisExpedicion = gibraltar?.paisExpedicion || paisDelExportador;
  comprobarComercioEspecial(expedition, paisExpedicion, faltan);
  comprobarLoQueLuciNoDeclara(expedition, faltan);
  comprobarDeclaranteEstablecido(expedition, personas.forma, faltan);
  // La provincia de destino puede no ser la del importador (o no tener este una en España).
  // En un 42 o 63 la mercancia va a otro Estado miembro: la region es la de ese pais.
  const entregaExenta = entregaExentaDe(decl, faltan, personas.importador.id);
  const region = entregaExenta ? entregaExenta.region : texto(decl.regionOfDestination) || provinciaDe(expedition.client?.address);
  const haciaGibraltar = vaHaciaGibraltar(decl);
  if (!region && !entregaExenta && !haciaGibraltar) faltan.push('provincia de destino (código postal del importador)');
  if (!entregaExenta && !haciaGibraltar) comprobarProvinciaDestino(region, aduanaDespacho, faltan);
  const factura = texto(decl.invoiceNumber) || texto(expedition.invoiceNumber);
  if (!factura) faltan.push('número de la factura comercial');

  // Autorizacion de despacho (Separata 19, ESR0009): sin representacion o con
  // autorizacion global no se declara nada; por operacion, documento 1005.
  // La mas habitual es la global registrada en la AEAT (UAT 16/Nov/2026): es
  // la que se asume si el expediente no dice otra.
  const ambito = texto(expedition.representative?.dispatchAuthorizationScope) || 'global';
  const referenciaAutorizacion = personas.forma === '1' ? null : AMBITOS_AUTORIZACION[ambito];
  if (personas.forma !== '1' && !(ambito in AMBITOS_AUTORIZACION)) faltan.push('tipo de autorización de despacho (global, OCRE u OSRE)');

  const especial = regimenEspecialDe(decl, { aduanaDespacho, titular: personas.declarante?.id }, faltan);
  const ventaADistancia = ventaADistanciaDe(expedition, goods.map((g) => valorEnEuros(g, tipoCambio)), faltan);
  const autorizaciones = [...especial.autorizaciones, ...(gibraltar?.autorizaciones || [])];
  const numeros = goods.map((_, i) => i + 1);
  const contexto = { ventaADistancia, gibraltar, cambio: tipoCambio, medioDePago, factura, ajustes: ajustesPorPartida(expedition, tipoCambio, cambiosGastos, faltan), unidadesExigidas, derechosNoPorcentuales, deforestacion, contingentes, codigosAdicionales, entregaExenta, especial, fecha, admiteOrigen4xx: test || fecha >= ORIGEN_PREFERENCIAL_4XX_DESDE };
  const partidas = goods.map((g, i) => partidaDe(expedition, g, i, contexto, faltan));
  const provisionales = partidas.some((p) => p.tributos.some((t) => TRIBUTOS_PROVISIONALES.has(t.tipo)));
  const { garantias } = garantiasDelH1(expedition, tenant, faltan, { provisionales });
  const datos = {
    mensaje: { id: mensajeId, fecha, test },
    operacion: 'A',
    aduanaImportacion: aduanaDespacho,
    declaracion: { lrn: texto(lrn) || texto(decl.lrn), tipo: 'IM', tipoAdicional: predeclaracion ? 'D' : 'A', idioma: 'ES' },
    modoActivacion: predeclaracion || null,
    // La aduana de presentacion son los ocho primeros caracteres de la ubicacion (ESR0001).
    ...(especial.aduanaSupervision ? { aduanaSupervision: especial.aduanaSupervision } : {}),
    ...(autorizaciones.length > 0 ? { autorizaciones } : {}),
    aduanaPresentacion: ubicacion ? `ES${ubicacion.slice(2, 8)}` : aduanaDespacho,
    importador: personas.importador,
    declarante: personas.declarante,
    representante: personas.representante,
    formaRepresentacion: personas.forma,
    garantias,
    tipoCambio,
    envio: envioDeGibraltar(gibraltar, {
      naturalezaTransaccion: String(decl.natureOfTransaction || '11'),
      // La AEAT solo admite divisas con tipo del BCE (error 25001 con MAD, AED…).
      divisa: tipoCambio.sinTipoBce ? 'EUR' : tipoCambio.divisa,
      exportador: exportadorDe(expedition.exporter, faltan),
      entrega: entregaDe(expedition, paisExpedicion, faltan),
      paisExpedicion,
      destino: { pais: entregaExenta ? entregaExenta.paisDestino : 'ES', region },
      referenciasFiscales: entregaExenta?.cabecera || ventaADistancia?.referenciasFiscales || [],
      referenciasAdicionales: ventaADistancia?.referenciasAdicionales || [],
      documentosJustificativos: [
        ...(referenciaAutorizacion ? [{ tipo: '1005', referencia: referenciaAutorizacion }] : []),
        // 1017: «Codigo de divisa sin tipo de cambio de referencia en el BCE y cambio aplicado».
        ...(tipoCambio.sinTipoBce ? [{ tipo: DOCUMENTO_DIVISA_SIN_BCE, referencia: `${tipoCambio.divisa} ${tipoCambio.tipo}` }] : [])
      ],
      // I1033 = S: importador particular (AEAT, Informacion complementaria H1 v3.26, separata 5).
      informacionAdicional: [...(expedition.client?.esParticular ? [{ codigo: 'I1033', texto: 'S' }] : []), ...especial.informacion],
      expedicion: expedicionDe(expedition, numeros, gibraltar?.modoFrontera, faltan),
      partidas
    })
  };
  comprobarLimite5kg(goods.filter((g) => g.impuestoPlastico?.exencion === '1P4')
    .reduce((s, g) => s + (Number(g.impuestoPlastico?.kg) || 0), 0), faltan);

  if (faltan.length > 0) {
    const unicos = [...new Set(faltan)];
    const error = new ErrorValidacion(`Faltan datos para presentar el H1: ${unicos.join('; ')}`, { code: 'DATOS_H1_FALTANTES' });
    error.faltan = unicos;
    // La vista previa provisional no conoce el antidumping ni el arancel que dependen del codigo: no los da por calculados.
    error.conCodigoAdicional = codigosAdicionales.some((familias) => familias === SIN_COMPROBAR || familias?.some((f) => f.obligatorio));
    throw error;
  }
  return datos;
}

module.exports = {
  ajustesPorPartida, valorEnEuros, exigenciaDeLaAeat, MODO_FRONTERA, AMBITOS_AUTORIZACION, // los reutiliza el H2 (depositoH2.js)
  expeditionToH1CauData, garantiaDeclarada, partes, conPais, aduana, ubicacionDe, provinciaDe, avisoAduanaDistinta, avisoUbicacionDistinta, PAGOS_CON_GARANTIA
};
