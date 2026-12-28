/**
 * Del expediente de LUCI a los datos de la declaracion de exportacion AES
 * (mensaje CC515C, servicio CC515CV1). El XML lo monta `aesXmlBuilder.js`.
 *
 * Fuente: «Guía de Servicios Web de Exportación (Nuevo Sistema AES)» de la
 * AEAT, V1.26 (25/11/2026), apartado 8.4 (mensaje CC515CVxEnt).
 * https://sede.agenciatributaria.gob.es/static_files/Sede/Tema/Aduanas/adu_electronica/info/guias_tecnicas/GuiaWEBExp.pdf
 *
 * No se inventa ningun dato: si falta algo obligatorio se devuelve un unico
 * error 422 con la lista completa de lo que hay que completar y donde. Antes
 * se enviaban valores fijos (destino «US», matricula «TRANSPORT-AES», factura
 * «INV-AES-001», documento de transporte «TD-<fecha>», provincia «28», lugar
 * de entrega «Valencia», origen «ES», aduana de salida = aduana de
 * exportacion, codigo postal «00000») que la AEAT de produccion no debe
 * recibir. El unico valor por defecto que queda es la ubicacion de pruebas
 * «2801AAAAAC» que la AEAT asigno para preproducción, y solo en PRE.
 *
 * Exportador, declarante y representante (guia, p. 46 y 76-79):
 *  - autodespacho (forma 1): EXPORTER = DECLARANT, sin REPRESENTATIVE;
 *    DECLARANT/CONTACT PERSON obligatorio.
 *  - representacion directa (forma 2): EXPORTER = DECLARANT y REPRESENTATIVE
 *    con el agente, `status` «siempre 2» y su CONTACT PERSON; el DECLARANT
 *    no lleva CONTACT PERSON.
 *  - representacion indirecta (forma 3): DECLARANT = agente (distinto del
 *    exportador), sin REPRESENTATIVE; DECLARANT/CONTACT PERSON obligatorio.
 * MESSAGE/Message sender: «NIF del firmante», igual al representante o
 * declarante o su apoderado. El firmante es el titular del certificado con
 * el que LUCI presenta: el tenant.
 */
const {
  ErrorValidacion, eoriDe, exigirEori, declarantePara, representanteDelTenant, formaRepresentacionDe
} = require('../forms/identificadorAduanero');
const { separarDocumentosC44 } = require('./documentosC44');
const { comprobarDeforestacion } = require('../taric/deforestacion/exigencia');
const { unidadesDeLaPartida, codigoAes } = require('./unidadesSuplementariasH1');
const { sinCodigoPostal } = require('./paisesSinCodigoPostal');
const { exigeRegimenIiee, admiteRegimenIiee } = require('../../config/impuestosEspecialesAes');

// Ubicacion «verde» de la AEAT de preproducción para Madrid (aduana ES002801).
const UBICACION_PRE = '2801AAAAAC';
const ADUANA_UBICACION_PRE = 'ES002801';
// Status del grupo REPRESENTATIVE en el CC515C: «Debe venir relleno siempre con un 2».
const STATUS_REPRESENTANTE = '2';
// Modo de transporte (lista CSRDA018) a partir del modo del expediente.
const MODO = { sea: '1', maritime: '1', rail: '2', road: '3', air: '4', postal: '5' };
// Tipo de identificacion del medio (CSRDA219/CSRDA750): su primer digito es el modo.
const TIPO_MEDIO = { 1: '11', 2: '21', 3: '30', 4: '40' };
// Documento de transporte (CSRDA754) por tipo declarado o por modo.
const DOCUMENTO_TRANSPORTE = { BL: 'N705', AWB: 'N740', CMR: 'N730', CIM: 'N720' };
const DOCUMENTO_POR_MODO = { 1: 'N705', 2: 'N720', 3: 'N730', 4: 'N740' };
// Medio en frontera opcional con ferrocarril, correo e instalaciones fijas.
const MODOS_SIN_MEDIO_ACTIVO = new Set(['2', '5', '7']);
// Incoterms cuyo lugar convenido esta en destino.
const INCOTERMS_EN_DESTINO = new Set(['CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP']);
// Bultos (CSRDA017, dos caracteres): equivalencias de los codigos de tres letras del alta.
const BULTOS_TRES_LETRAS = { CTN: 'CT', PLT: 'PX', PAL: 'PX', BOX: 'BX', PKG: 'PK', BAG: 'BG' };

const DONDE = {
  cliente: 'ficha del cliente',
  destinatario: 'expediente › destinatario',
  declaracion: 'expediente › declaración AES',
  transporte: 'expediente › transporte',
  contenedores: 'expediente › declaración AES, contenedores y precintos',
  incoterm: 'expediente › incoterm',
  factura: 'expediente › declaración AES',
  mercancias: 'expediente › mercancías',
  contacto: 'Ajustes › Empresa (persona de contacto)'
};

const PAIS_EXPORTACION = 'ES';
// Exportador particular (guia AES V1.26, pp. 76-78 y 90): NIF o NIE en vez de
// EORI, clave I1033 en la cabecera y naturaleza de la transaccion 2X o 99. El
// pasaporte del Censo de Aduanas, que la AEAT tambien admite, no esta cubierto.
const CLAVE_PARTICULAR = 'I1033';
const NIF_PERSONA_FISICA = /^(\d{8}|[KLMXYZ]\d{7})[A-Z]$/;

const texto = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const numero = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null));
const falta = (dato, donde) => `${dato} (${donde})`;

/** «002801» o «ES002801» -> «ES002801»; otro formato -> null. */
function aduana(valor) {
  const limpio = String(valor || '').toUpperCase().replace(/\s/g, '');
  if (/^[A-Z]{2}\d{6}$/.test(limpio)) return limpio;
  return /^\d{6}$/.test(limpio) ? `ES${limpio}` : null;
}

/** Identificador con prefijo de pais («B22477020» -> «ESB22477020»). */
function conPais(id) {
  const limpio = String(id || '').toUpperCase().replace(/[\s.-]/g, '');
  if (!limpio) return null;
  return /^[A-Z]{2}[A-Z0-9]/.test(limpio) && !/^[A-Z]\d{7}[A-Z0-9]$/.test(limpio) ? limpio : `ES${limpio}`;
}

/** NIF del firmante (sin «ES») si es un NIF español de 9 caracteres; si no, null. */
function nifDelFirmante(id) {
  const limpio = conPais(id);
  if (!limpio || !limpio.startsWith('ES')) return null;
  const nif = limpio.slice(2);
  return /^[A-Z0-9]{9}$/.test(nif) ? nif : null;
}

/** Ubicacion con calificador Y: «RRRRAAAAAA» (10 caracteres) o «ES00» + esos 10. */
function ubicacion(valor) {
  const limpio = String(valor || '').toUpperCase().replace(/\s/g, '');
  if (/^[A-Z0-9]{10}$/.test(limpio)) return limpio;
  return /^ES00[A-Z0-9]{10}$/.test(limpio) ? limpio.slice(4) : null;
}

/** Provincia (TPROVINC, dos cifras) de la direccion del exportador. */
function provinciaDe(direccion) {
  const provincia = texto(direccion?.province);
  if (provincia && /^\d{2}$/.test(provincia)) return provincia;
  const cp = String(direccion?.postalCode || '').trim();
  return /^\d{5}$/.test(cp) && (direccion?.country || 'ES') === 'ES' ? cp.slice(0, 2) : null;
}

function contactoDe(contacto, faltan, quien) {
  const c = { name: texto(contacto?.name), phone: texto(contacto?.phone), email: texto(contacto?.email) };
  if (!c.name) faltan.push(falta(`nombre de la persona de contacto ${quien}`, DONDE.contacto));
  if (!c.phone) faltan.push(falta(`teléfono de la persona de contacto ${quien}`, DONDE.contacto));
  if (!c.email) faltan.push(falta(`correo de la persona de contacto ${quien}`, DONDE.contacto));
  return c;
}

/**
 * Lo que cambia en la cabecera con un exportador particular. Si despacha un
 * representante, la AEAT exige la autorizacion por operacion (documento 1005,
 * error 1302): OCRE u OSRE. La elige la agente; no se supone ninguna.
 */
function cabeceraDeParticular(aes, forma, faltan) {
  if (!aes?.exportadorParticular) return {};
  const autorizacion = texto(aes.autorizacionDespacho);
  if (forma !== '1' && !autorizacion) faltan.push(falta('autorización de despacho por operación del particular (OCRE u OSRE)', DONDE.declaracion));
  return {
    natureOfTransaction: texto(aes.naturalezaTransaccion) || '99',
    claves: [CLAVE_PARTICULAR],
    justificativos: forma !== '1' && autorizacion ? [{ tipo: '1005', referencia: autorizacion }] : []
  };
}

/** NIF del particular con «ES» delante. Una sociedad no es un particular: necesita EORI. */
function particularDe(client, faltan) {
  const nif = String(client.nif || client.eori || '').toUpperCase().replace(/[\s.-]/g, '').replace(/^ES/, '');
  if (!NIF_PERSONA_FISICA.test(nif)) {
    faltan.push(falta('NIF o NIE de persona física del exportador: una empresa necesita EORI, y LUCI no declara particulares con pasaporte', DONDE.cliente));
  }
  return `ES${nif}`;
}

/**
 * Exportador, declarante, representante y remitente del mensaje.
 * @returns {{ forma: '1'|'2'|'3', exportador: string, declarante: { id, contacto }, representante: { id, status, contacto }|null, remitente: string }}
 */
function partes(expedition, tenant, faltan) {
  const client = expedition.client || {};
  const tenantEsExportador = !!tenant && (tenant.businessInfo?.type || 'customs_agent') !== 'customs_agent';
  const delTenant = representanteDelTenant(tenant);
  // El exportador es el cliente; el tenant solo cuando el tenant ES el exportador.
  const exportador = expedition.declaration?.aes?.exportadorParticular ? particularDe(client, faltan) : conPais(exigirEori(eoriDe(client) || (tenantEsExportador ? delTenant.eori : null), 'cliente'));
  const agente = declarantePara(expedition, tenant);
  const idAgente = conPais(agente.eori);
  // Sin contacto propio en el expediente, el de la agencia.
  const contacto = {
    name: agente.contact?.name || delTenant.contact.name,
    phone: agente.contact?.phone || delTenant.contact.phone,
    email: agente.contact?.email || delTenant.contact.email
  };
  const forma = formaRepresentacionDe({ ...agente, eori: idAgente }, { eori: exportador });

  const remitente = nifDelFirmante(delTenant.eori || idAgente);
  if (!remitente) {
    faltan.push(falta('NIF español del firmante (titular del certificado con el que se presenta)', 'Ajustes › Aduanas'));
  }

  if (forma === '2') {
    return {
      forma,
      exportador,
      declarante: { id: exportador, contacto: null },
      representante: { id: idAgente, status: STATUS_REPRESENTANTE, contacto: contactoDe(contacto, faltan, 'del representante') },
      remitente
    };
  }
  return {
    forma,
    exportador,
    declarante: { id: forma === '1' ? exportador : idAgente, contacto: contactoDe(contacto, faltan, 'del declarante') },
    representante: null,
    remitente
  };
}

function destinatarioDe(expedition, faltan) {
  const c = expedition.consignee || {};
  const dir = c.address || {};
  const pais = texto(dir.country) || texto(c.country);
  const paisMayus = pais ? pais.toUpperCase() : null;
  // Identificador: EORI, o NIF español con «ES» delante (guia, CONSIGNEE).
  const id = texto(c.eori) ? conPais(c.eori) : (texto(c.nif) && paisMayus === 'ES' ? conPais(c.nif) : null);
  if (id) return { id, pais: paisMayus };
  const datos = { id: null, nombre: texto(c.companyName), calle: texto(dir.street), cp: texto(dir.postalCode), ciudad: texto(dir.city), pais: paisMayus };
  if (!datos.nombre) faltan.push(falta('nombre del destinatario (o su EORI)', DONDE.destinatario));
  if (!datos.calle) faltan.push(falta('dirección del destinatario', DONDE.destinatario));
  if (!datos.ciudad) faltan.push(falta('ciudad del destinatario', DONDE.destinatario));
  if (!datos.cp && !sinCodigoPostal(paisMayus)) faltan.push(falta('código postal del destinatario', DONDE.destinatario));
  return datos;
}

function entregaDe(expedition, destino, faltan) {
  const decl = expedition.declaration || {};
  const inc = typeof expedition.incoterm === 'object' && expedition.incoterm ? expedition.incoterm : { code: expedition.incoterm };
  const codigo = texto(inc.code) || texto(decl.incoterm);
  if (!codigo) faltan.push(falta('incoterm', DONDE.incoterm));
  const lugar = texto(inc.place) || texto(decl.incotermLocation);
  if (!lugar) faltan.push(falta('lugar convenido del incoterm', DONDE.incoterm));
  const enDestino = codigo ? INCOTERMS_EN_DESTINO.has(codigo.toUpperCase()) : false;
  // Pais del lugar convenido: el de destino o España (pais de exportacion), segun el incoterm.
  const pais = texto(inc.country) || texto(decl.incotermCountry) || (enDestino ? destino : 'ES');
  return { codigo: codigo ? codigo.toUpperCase() : null, lugar: lugar ? lugar.slice(0, 35) : null, pais };
}

function transporteDe(expedition, directa, faltan) {
  const t = expedition.transport || {};
  const decl = expedition.declaration || {};
  const modoExpediente = MODO[String(expedition.transportMode || '').toLowerCase()] || (/^\d$/.test(String(t.mode || '')) ? String(t.mode) : null);
  const modoFrontera = texto(t.borderTransportMode) || modoExpediente;
  const interior = decl.aes || {};
  // Hasta la aduana de salida la mercancia suele ir en otro medio que el que
  // cruza la frontera: solo por carretera o ferrocarril puede ser el mismo.
  // Con buque o avion hay que declararlo aparte (antes se copiaba el buque).
  const mismoMedio = ['2', '3'].includes(modoFrontera);
  const modoInterior = texto(interior.inlandTransportMode) || texto(t.inlandTransportMode) || (mismoMedio ? modoExpediente : null);
  if (!modoFrontera) faltan.push(falta('modo de transporte', DONDE.transporte));

  const medio = texto(t.vehicleId) || texto(t.plateNumber);
  const nacionalidad = texto(t.vehicleNationality) || texto(t.country);
  const conMedioActivo = modoFrontera && !MODOS_SIN_MEDIO_ACTIVO.has(modoFrontera);
  // El medio de salida (interior) solo existe con salida indirecta.
  const heredaMedio = !interior.inlandVehicleId && modoInterior === modoFrontera && mismoMedio;
  const pideMedio = conMedioActivo || (!directa && heredaMedio);
  const medioInterior = heredaMedio ? medio : texto(interior.inlandVehicleId);
  const nacionalidadInterior = texto(interior.inlandVehicleNationality) || (heredaMedio ? nacionalidad : null);
  // Correo e instalaciones fijas: DEPARTURE TRANSPORT MEANS opcional (guia, p. 102).
  const interiorSinMedio = modoInterior === '5' || modoInterior === '7';
  if (!directa && !modoInterior) faltan.push(falta('modo de transporte interior, hasta la aduana de salida (salida indirecta)', DONDE.declaracion));
  if (!directa && modoInterior && !interiorSinMedio && !heredaMedio) {
    if (!medioInterior) faltan.push(falta('matrícula o identificación del medio de transporte interior (salida indirecta)', DONDE.declaracion));
    if (!nacionalidadInterior) faltan.push(falta('nacionalidad del medio de transporte interior (salida indirecta)', DONDE.declaracion));
  }
  if (pideMedio && !medio) faltan.push(falta('identificación del medio de transporte (matrícula, buque o vuelo)', DONDE.transporte));
  if (pideMedio && !nacionalidad) faltan.push(falta('nacionalidad del medio de transporte', DONDE.transporte));

  // Tipo de identificacion del medio: solo se deduce para mar, ferrocarril, carretera y aire.
  const modoSinTipo = (conMedioActivo || medio) && !TIPO_MEDIO[modoFrontera] ? modoFrontera
    : (!directa && modoInterior && !interiorSinMedio && !TIPO_MEDIO[modoInterior] ? modoInterior : null);
  if (modoSinTipo) faltan.push(falta(`tipo de identificación del medio de transporte para el modo ${modoSinTipo}: LUCI solo lo deduce para mar, ferrocarril, carretera y aire`, DONDE.transporte));

  const tipoDoc = DOCUMENTO_TRANSPORTE[String(t.documentType || '').toUpperCase()] || texto(decl.transportDocType) || DOCUMENTO_POR_MODO[modoFrontera];
  const numeroDoc = texto(t.documentNumber) || texto(decl.transportDocRef);
  if (!tipoDoc || !numeroDoc) faltan.push(falta('documento de transporte (tipo y número)', DONDE.transporte));

  return {
    modoFrontera,
    modoInterior: directa ? null : modoInterior,
    medioActivo: conMedioActivo || medio ? { tipo: TIPO_MEDIO[modoFrontera], id: medio ? medio.toUpperCase() : null, pais: nacionalidad ? nacionalidad.toUpperCase() : null } : null,
    medioSalida: directa || interiorSinMedio ? null : { tipo: TIPO_MEDIO[modoInterior], id: medioInterior ? medioInterior.toUpperCase() : null, pais: nacionalidadInterior ? nacionalidadInterior.toUpperCase() : null },
    documento: { tipo: tipoDoc || null, referencia: numeroDoc }
  };
}

/** Precintos de un contenedor: varios separados por comas, punto y coma o barra. */
const precintosDe = (valor) => [...new Set(String(valor || '').split(/[,;/\n]+/).map((p) => p.trim().toUpperCase()).filter(Boolean))];

/**
 * TRANSPORT EQUIPMENT: contenedores y precintos del expediente (guia V1.26).
 * Una linea sin numero de contenedor y con precintos es un vehiculo precintado.
 * @returns {{ numero: string|null, precintos: string[], partidas: number[] }[]}
 */
function equiposDe(expedition, faltan) {
  const t = expedition.transport || {};
  const totalPartidas = (expedition.goods || []).length;
  const equipos = (t.containers || []).map((c) => ({
    numero: (texto(c.number) || '').toUpperCase().replace(/[\s-]/g, '') || null,
    precintos: precintosDe(c.sealNumber),
    partidas: [...new Set(Array.from(c.goodsItems || []).map(Number))].filter((n) => n > 0)
  })).filter((e) => e.numero || e.precintos.length > 0);

  if (equipos.length === 0 && t.loadType === 'FCL') {
    faltan.push(falta('número del contenedor (la carga es de contenedor completo, FCL)', DONDE.contenedores));
  }
  const numeros = equipos.map((e) => e.numero).filter(Boolean);
  [...new Set(numeros.filter((n, i) => numeros.indexOf(n) !== i))]
    .forEach((n) => faltan.push(falta(`el contenedor ${n} está repetido`, DONDE.contenedores)));
  if (numeros.length > 0 && numeros.length < equipos.length) {
    faltan.push(falta('número del contenedor al que pertenece cada precinto', DONDE.contenedores));
  }
  return equipos.map((e) => {
    const quien = e.numero ? `contenedor ${e.numero}` : 'vehículo precintado';
    if (e.numero && !/^[A-Z0-9]{1,17}$/.test(e.numero)) faltan.push(falta(`número de contenedor «${e.numero}»: hasta 17 letras o cifras`, DONDE.contenedores));
    if (e.precintos.some((p) => p.length > 20)) faltan.push(falta(`precintos del ${quien}: cada uno admite hasta 20 caracteres; sepáralos con comas`, DONDE.contenedores));
    if (e.partidas.some((n) => n > totalPartidas)) faltan.push(falta(`partidas del ${quien}: el expediente solo tiene ${totalPartidas}`, DONDE.contenedores));
    if (e.partidas.length > 0) return e;
    // Con una sola partida, o un unico contenedor, no hay duda de que lleva.
    if (totalPartidas <= 1 || equipos.length === 1) return { ...e, partidas: Array.from({ length: totalPartidas }, (_, i) => i + 1) };
    faltan.push(falta(`qué partidas van en el ${quien}`, DONDE.contenedores));
    return e;
  });
}

/** Itinerario (COUNTRY OF ROUTING): origen, escalas y destino, en orden. */
function rutaDe(expedition, destino, faltan) {
  const paises = Array.from(expedition.declaration?.aes?.routingCountries || []).map((p) => String(p).trim().toUpperCase()).filter(Boolean);
  if (paises.length === 0) return [PAIS_EXPORTACION, destino];
  if (paises.some((p) => !/^[A-Z]{2}$/.test(p))) faltan.push(falta('países de la ruta: usa códigos de dos letras (ES, MA, US…)', DONDE.declaracion));
  if (destino && !paises.includes(destino)) faltan.push(falta(`países de la ruta: falta el de destino, ${destino}`, DONDE.declaracion));
  return paises;
}

/** EORI opcional del transportista o del expedidor. */
function eoriOpcional(valor, quien, faltan) {
  const eori = texto(valor) ? valor.toUpperCase().replace(/[\s.-]/g, '') : null;
  if (eori && !/^[A-Z]{2}[A-Z0-9]{1,15}$/.test(eori)) faltan.push(falta(`EORI válido del ${quien} («${eori}» no lo es)`, DONDE.declaracion));
  return eori || '';
}

function bultosDe(g, unaPartida, expedition) {
  const cantidad = numero(g.packages?.quantity) ?? numero(g.numberOfPackages) ?? (unaPartida ? numero(expedition.goodsSummary?.totalPackages) : null);
  const tipo = texto(g.packages?.type) || texto(g.packageType);
  const tipoMayus = tipo ? tipo.toUpperCase() : null;
  return {
    cantidad: cantidad !== null && cantidad > 0 ? Math.round(cantidad) : null,
    // «PK» (paquete) cuando el alta no dice el tipo: es un codigo generico valido de la CSRDA017.
    tipo: tipoMayus ? (BULTOS_TRES_LETRAS[tipoMayus] || tipoMayus) : 'PK',
    // «N/M» (sin marcas) es la convencion cuando los bultos no van marcados.
    marcas: texto(g.packages?.marks) || 'N/M'
  };
}

/** Importe en euros con el tipo de cambio oficial del expediente, o null si no lo hay. */
function aEurosSiHayTipo(valor, { divisa, cambio }) {
  return valor > 0 && cambio?.divisa === divisa && cambio.tipo > 0 ? Math.round((valor / cambio.tipo) * 100) / 100 : null;
}

function partidaDe(expedition, g, i, contexto, faltan) {
  const n = i + 1;
  const donde = `${DONDE.mercancias}, partida ${n}`;
  const taric = String(g.taricCode || '').replace(/\D/g, '');
  if (!texto(g.description)) faltan.push(falta('descripción de la mercancía', donde));
  // descriptionOfGoods an..512: no se recorta en silencio lo que se declara.
  if ((texto(g.description) || '').length > 512) faltan.push(falta(`descripción de 512 caracteres como máximo (tiene ${texto(g.description).length})`, donde));
  if (taric.length < 8) faltan.push(falta('código TARIC (al menos 8 cifras)', donde));
  const regimenIiee = texto(expedition.declaration?.aes?.regimenIiee);
  if (exigeRegimenIiee(taric) && !regimenIiee) faltan.push(falta(`impuestos especiales de la partida ${n}: elige qué ocurre con el impuesto al exportar`, DONDE.declaracion));
  const bruto = numero(g.grossWeight);
  const neto = numero(g.netWeight);
  if (!(bruto > 0)) faltan.push(falta('peso bruto', donde));
  if (!(neto > 0)) faltan.push(falta('peso neto', donde));
  // Valor facturado en la divisa de la factura; el valor estadistico, siempre en euros.
  const valor = numero(g.invoiceValue) ?? numero(g.value);
  if (!(valor > 0)) faltan.push(falta('valor de la mercancía', donde));
  const estadistico = numero(g.statisticalValue) ?? (contexto.divisa === 'EUR' ? valor : aEurosSiHayTipo(valor, contexto));
  if (contexto.divisa !== 'EUR' && !(estadistico > 0)) {
    faltan.push(falta(`valor estadístico en euros (la factura va en ${contexto.divisa})`, donde));
  }
  const bultos = bultosDe(g, contexto.unaPartida, expedition);
  if (!bultos.cantidad) faltan.push(falta('número de bultos', donde));
  if (!/^[A-Z0-9]{2}$/.test(bultos.tipo)) faltan.push(falta(`tipo de bulto «${bultos.tipo}»: debe ser un código de dos caracteres`, donde));
  const region = texto(g.regionOfDispatch) || contexto.region;
  const origen = texto(g.originCountry) || texto(g.countryOfOrigin);
  const sinUnidades = [];
  const unidades = unidadesDeLaPartida(g, contexto.unidadesExigidas[codigoAes(g)], n, sinUnidades);
  sinUnidades.forEach((dato) => faltan.push(`${dato}: ${donde}`));
  comprobarDeforestacion(expedition, g, i, contexto.deforestacion, contexto.fecha, faltan);
  return {
    description: texto(g.description),
    taricCode: taric,
    regimenAdicional: admiteRegimenIiee(taric) ? regimenIiee : null,
    grossWeight: bruto || 0,
    netWeight: neto || 0,
    value: valor || 0,
    statisticalValue: estadistico || 0,
    packages: bultos.cantidad,
    packageType: bultos.tipo,
    shippingMarks: bultos.marcas,
    countryOfOrigin: origen ? origen.toUpperCase() : null,
    regionOfDispatch: region,
    invoiceRef: contexto.factura,
    // Casilla 44 de la partida: certificados con numero y codigos Y.
    documentos: separarDocumentosC44(Array.from(g.documentosC44 || [])),
    // AEAT error 2149: el TARIC exige unidades suplementarias para algunos codigos.
    // Misma regla que el H1: la cantidad solo vale si el codigo pide piezas.
    supplementaryUnits: unidades ?? undefined
  };
}

/**
 * Datos de `buildAESExportXML` a partir del expediente.
 *
 * @param {object} expedition
 * @param {{ tenant?: object, isPRE?: boolean, cambio?: { divisa: string, tipo: number }, unidadesExigidas?: object }} opciones
 *   `cambio`: tipo oficial (unidades de divisa por euro) para el valor estadistico
 *   `unidadesExigidas`: codigos que piden unidades suplementarias (`exigenciasDeUnidadesAes`)
 *   `deforestacion`: exigencia del EUDR por partida (`exigenciasDeforestacion`)
 * @throws ErrorValidacion 422: EORI del exportador o del representante
 *   (`EORI_FALTANTE`) o lista de datos que faltan (`DATOS_AES_FALTANTES`, `faltan`).
 */
function expeditionToAesData(expedition, { tenant, isPRE = true, cambio = null, unidadesExigidas = {}, deforestacion = [], fecha = new Date() } = {}) {
  const exp = expedition || {};
  const decl = exp.declaration || {};
  const client = exp.client || {};
  const faltan = [];

  const personas = partes(exp, tenant, faltan);
  const particular = cabeceraDeParticular(decl.aes, personas.forma, faltan);

  const oficinaExportacion = aduana(decl.customsOffice);
  if (!oficinaExportacion) faltan.push(falta('aduana de exportación', DONDE.declaracion));
  const oficinaSalida = aduana(decl.officeOfExit);
  if (!oficinaSalida) faltan.push(falta('aduana de salida', DONDE.declaracion));
  // Salida directa: la mercancia sale de la UE por la propia aduana de exportacion.
  const directa = decl.directExport !== undefined && decl.directExport !== null
    ? Boolean(decl.directExport)
    : (!!oficinaSalida && oficinaSalida === oficinaExportacion);

  // Ubicacion (calificador Y): sus 4 primeros caracteres son los 4 ultimos de la aduana de exportacion.
  let ubic = ubicacion(decl.goodsLocation || decl.locationAuthorisationNumber);
  if (!ubic && isPRE && oficinaExportacion === ADUANA_UBICACION_PRE) ubic = UBICACION_PRE;
  if (!ubic) {
    faltan.push(falta('ubicación de las mercancías (código de 10 caracteres de la AEAT)', DONDE.declaracion));
  } else if (oficinaExportacion && ubic.slice(0, 4) !== oficinaExportacion.slice(-4)) {
    faltan.push(falta(`ubicación ${ubic}: no pertenece a la aduana de exportación ${oficinaExportacion}`, DONDE.declaracion));
  }

  const destinatario = destinatarioDe(exp, faltan);
  const destino = destinatario.pais;
  if (!destino) faltan.push(falta('país de destino', DONDE.destinatario));

  const entrega = entregaDe(exp, destino, faltan);
  const transporte = transporteDe(exp, directa || !oficinaSalida, faltan); // sin aduana de salida aun no se sabe
  const equipos = equiposDe(exp, faltan);
  const paisesRuta = rutaDe(exp, destino, faltan);
  const transportista = eoriOpcional(decl.aes?.carrierEori, 'transportista', faltan);
  // Guia V1.26, CARRIER: «debe ser distinto del DECLARANT».
  if (transportista && transportista === personas.declarante.id) {
    faltan.push(falta('el transportista no puede ser el mismo que el declarante: deja vacío su EORI', DONDE.declaracion));
  }
  const expedidor = eoriOpcional(decl.aes?.consignorEori, 'expedidor', faltan);

  const factura = texto(exp.invoiceNumber) || texto(decl.invoiceRef);
  if (!factura) faltan.push(falta('número de la factura comercial', DONDE.factura));

  const region = provinciaDe(client.address);
  const goods = exp.goods || [];
  if (goods.length === 0) faltan.push(falta('al menos una partida de mercancía', DONDE.mercancias));
  // Divisa de la factura: la de las partidas (EUR por defecto); todas iguales.
  const divisas = [...new Set(goods.map((g) => (texto(g.currency) || 'EUR').toUpperCase()))];
  if (divisas.length > 1) faltan.push(falta(`una sola divisa de factura (hay ${divisas.join(', ')})`, DONDE.mercancias));
  const divisa = divisas[0] || 'EUR';
  const partidas = goods.map((g, i) => partidaDe(exp, g, i, { unaPartida: goods.length === 1, region, factura, divisa, cambio, unidadesExigidas, deforestacion, fecha }, faltan));
  if (partidas.some((p) => !p.regionOfDispatch)) {
    faltan.push(falta('provincia de expedición: código postal español del exportador', DONDE.cliente));
  }

  if (faltan.length > 0) {
    const unicos = [...new Set(faltan)];
    const error = new ErrorValidacion(`Faltan datos para presentar el AES: ${unicos.join('; ')}`, { code: 'DATOS_AES_FALTANTES' });
    error.faltan = unicos;
    throw error;
  }

  const { declarante, representante } = personas;
  return {
    test: isPRE,
    // PhaseID solo existe en pruebas (guia §25.5): «AES1.1» = periodo definitivo.
    phaseId: isPRE ? 'AES1.1' : null,
    messageSender: personas.remitente,
    formaRepresentacion: personas.forma,
    lrn: texto(decl.lrn) || '',
    invoiceCurrency: divisa,
    directExport: directa,
    customsOfficeExport: oficinaExportacion,
    customsOfficeExit: oficinaSalida,
    exporterEORI: personas.exportador,
    ...particular,
    declarantEORI: declarante.id,
    declarantContact: declarante.contacto,
    representative: representante ? { id: representante.id, status: representante.status, contact: representante.contacto } : null,
    consigneeEORI: destinatario.id || '',
    consigneeName: destinatario.nombre || '',
    consigneeStreet: destinatario.calle || '',
    consigneeCity: destinatario.ciudad || '',
    consigneePostcode: destinatario.cp || '',
    consigneeCountry: destino,
    destinationCountry: destino,
    incotermCode: entrega.codigo,
    incotermLocation: entrega.lugar,
    incotermCountry: entrega.pais,
    modeOfTransportAtBorder: transporte.modoFrontera,
    inlandModeOfTransport: transporte.modoInterior,
    activeBorderTransport: transporte.medioActivo,
    departureTransport: transporte.medioSalida,
    transportDocType: transporte.documento.tipo,
    transportDocRef: transporte.documento.referencia,
    locationAuthorisationNumber: ubic,
    equipos,
    paisesRuta,
    carrierEORI: transportista,
    consignorEORI: expedidor,
    goodsItems: partidas
  };
}

module.exports = { expeditionToAesData, aduana, ubicacion, nifDelFirmante, STATUS_REPRESENTANTE, UBICACION_PRE };
