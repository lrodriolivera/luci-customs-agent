/**
 * Vista previa del H1 cuando se presenta por el servicio CAU.
 *
 * La vista previa sale del generador interno (`h1Generator`), que no es el
 * mensaje que recibe la AEAT. En lo que ambos difieren, aqui se sustituye por
 * lo que de verdad se va a enviar: aduanas, ubicacion de las mercancias,
 * documento de transporte y documentos de cada partida. Asi lo que se revisa
 * antes de presentar es lo que se presenta.
 */

const { MEDIOS_DE_PAGO } = require('./h1CauCodigos');
const { partes, ubicacionDe, provinciaDe, garantiaDeclarada } = require('./h1CauData');
const { hayDerechoSinLiquidar } = require('./derechoPorPesoH1');
const { TRIBUTOS_PROVISIONALES } = require('../taric/codigosAdicionales/exigencia');
const documentosDe = (partida, envio) => [
  ...(partida.documentosPrevios || []),
  ...(partida.documentosJustificativos || []),
  ...(envio.expedicion?.documentosTransporte || []),
  ...(envio.documentosJustificativos || [])
].map((d) => ({ type: d.tipo, reference: d.referencia }));

/**
 * @param {object} h1Data  datos de la vista previa (`h1Generator.generate(...).data`)
 * @param {object} datos   datos del mensaje CAU (`expeditionToH1CauData`)
 * @returns {object} copia de `h1Data` con lo que se envia a la AEAT
 */
/**
 * Con una divisa que el BCE no cotiza se declara en euros el contravalor: la
 * vista previa muestra esos importes (la divisa y el cambio, en el 1017).
 */
function enEurosSiSeDeclaraEnEuros(h1Data, envio) {
  const shipment = h1Data.goodsShipment || {};
  if (!envio.divisa || !shipment.currency || envio.divisa === shipment.currency) return h1Data;
  const importes = (envio.partidas || []).map((p) => p.importeFactura || 0);
  const total = Math.round(importes.reduce((s, v) => s + v, 0) * 100) / 100;
  return {
    ...h1Data,
    goodsShipment: { ...shipment, currency: envio.divisa, totalInvoicedAmount: total, exchangeRate: null },
    valuation: h1Data.valuation ? { ...h1Data.valuation, invoiceCurrency: envio.divisa, invoiceValue: total } : h1Data.valuation,
    goodsItems: (h1Data.goodsItems || []).map((item, i) => (importes[i] !== undefined ? { ...item, invoiceValue: importes[i] } : item))
  };
}

const redondear = (n) => Math.round(n * 100) / 100;

/** Base y cuota declaradas de un tributo (A00, B00) sumando todas las partidas; null si no hay bases. */
function tributoDeclarado(partidas, tipo) {
  const bases = partidas.flatMap((p) => (p.tributos || []).filter((t) => t.tipo === tipo).flatMap((t) => t.bases || []));
  if (bases.length === 0) return null;
  return { base: redondear(bases.reduce((s, b) => s + (b.importe || 0), 0)), cuota: redondear(bases.reduce((s, b) => s + (b.cuota || 0), 0)) };
}

const DE_DEFENSA = ['A30', 'A35', 'A40', 'A45'];
/** Derechos antidumping y antisubvencion declarados, por partida; `guaranteed`: provisional, no se paga. */
const derechosDeDefensa = (partidas) => partidas.flatMap((p) => (p.tributos || []).filter((t) => DE_DEFENSA.includes(t.tipo))
  .flatMap((t) => t.bases.map((b) => ({
    item: p.numero, type: t.tipo, rate: b.tipoImpositivo, baseAmount: b.importe ?? null, quantity: b.cantidad ?? null, unit: b.unidad || null,
    payableAmount: b.cuota, guaranteed: TRIBUTOS_PROVISIONALES.has(t.tipo)
  }))));

/** Base del arancel (A00) de una partida: su valor en aduana. */
const valorAduanaDe = (partida) => tributoDeclarado([partida], 'A00')?.base ?? null;

/**
 * Valor en aduana y liquidacion tal como van en el mensaje: el valor de cada
 * partida es la base de su A00 (factura en euros + ajustes A* − B*, ver
 * `ajustesDelValor.js`), con sus ajustes; la liquidacion, la suma de las bases
 * y cuotas declaradas. Sin bases en los datos se deja lo del generador.
 */
function valoracionDelMensaje(h1Data, partidas) {
  const arancel = tributoDeclarado(partidas, 'A00');
  const iva = tributoDeclarado(partidas, 'B00');
  if (!arancel) return h1Data;
  const tributos = h1Data.dutyTaxFee || {};
  const defensa = derechosDeDefensa(partidas);
  const otros = (tributos.exciseDuty?.payableAmount || 0) + defensa.filter((d) => !d.guaranteed).reduce((s, d) => s + d.payableAmount, 0);
  return {
    ...h1Data,
    valuation: { ...h1Data.valuation, customsValue: arancel.base },
    dutyTaxFee: {
      ...tributos,
      // El del mensaje: el generador no conoce el codigo adicional ni los tributos A30 a A45.
      antidumpingDuty: null,
      tradeDefenceDuties: defensa,
      importDuty: { ...tributos.importDuty, baseAmount: arancel.base, payableAmount: arancel.cuota },
      // Sin B00 en el mensaje (42 y 63) la importacion va exenta: no se enseña la cuota del generador.
      vat: iva ? { ...tributos.vat, baseAmount: iva.base, payableAmount: iva.cuota } : { ...tributos.vat, exento: true, rate: 0, baseAmount: 0, payableAmount: 0 },
      totalDuty: redondear(arancel.cuota + (iva?.cuota || 0) + otros)
    },
    goodsItems: (h1Data.goodsItems || []).map((item, i) => {
      const partida = partidas[i];
      if (!partida || valorAduanaDe(partida) === null) return item;
      return {
        ...item,
        customsValue: valorAduanaDe(partida),
        // El del mensaje: el generador lo reparte del total y podia bailar un centimo (H1-05).
        statisticalValue: partida.valorEstadistico ?? item.statisticalValue,
        valuationAdjustments: (partida.valoracion?.ajustes || []).map((a) => ({ code: a.codigo, amount: a.importe }))
      };
    })
  };
}

/** Numeros de IVA de un 42 o 63, para enseñarlos. */
const ivaParaVista = (referencias) => (referencias || []).map((r) => ({ role: r.rol, vatNumber: r.iva }));

function aplicarCauAVistaPrevia(vistaGenerada, datos) {
  const envio = datos.envio || {};
  const h1Data = valoracionDelMensaje(enEurosSiSeDeclaraEnEuros(vistaGenerada, envio), envio.partidas || []);
  const entrega = envio.entrega;
  const ubicacion = envio.expedicion?.ubicacion;
  const transporte = envio.expedicion?.documentosTransporte?.[0];
  const shipment = h1Data.goodsShipment || {};
  const cabecera = h1Data.declarationHeader || {};
  const garantia = datos.garantias?.[0];
  const medioDePago = envio.partidas?.[0]?.tributos?.[0]?.medioDePago;

  // En representacion directa el declarante es el importador y la agencia va
  // como representante; en autodespacho e indirecta no hay representante.
  const agencia = cabecera.declarant || {};
  const declarante = datos.representante
    ? { name: cabecera.importer?.name, identificationNumber: datos.declarante?.id, representativeStatus: agencia.representativeStatus }
    : { ...agencia, identificationNumber: datos.declarante?.id || agencia.identificationNumber };

  return {
    ...h1Data,
    servicio: 'CC415AV1',
    // El LRN lo asigna LUCI al presentar (uno nuevo por mensaje): hasta entonces no hay.
    lrn: null,
    // Solo se declara garantia con pago aplazado; con pago previo al levante, ninguna.
    guarantee: garantia ? { guaranteeType: garantia.tipo, grn: garantia.referencias?.[0]?.grn || null } : null,
    // La forma de pago es la que va en el mensaje CAU, con su nombre CAU
    // (la tabla del generador anterior decia «Pago al contado»).
    dutyTaxFee: h1Data.dutyTaxFee && medioDePago
      ? { ...h1Data.dutyTaxFee, paymentMethod: medioDePago, paymentMethodDescription: MEDIOS_DE_PAGO[medioDePago] }
      : h1Data.dutyTaxFee,
    declarationHeader: {
      ...cabecera,
      lrn: null,
      declarant: declarante,
      representative: datos.representante ? { name: agencia.name, identificationNumber: datos.representante.id } : null,
      // La aduana de entrada (por donde entro la mercancia en la UE) no va en
      // el mensaje CAU: se deja la que calculo el generador.
      customsOfficeLodgement: datos.aduanaImportacion,
      customsOfficePresentation: datos.aduanaPresentacion
    },
    goodsShipment: {
      ...shipment,
      // Mes en que rige el tipo oficial y dia del BCE del que sale (H1-29).
      exchangeRatePeriod: shipment.exchangeRate && datos.tipoCambio?.mes
        ? { month: datos.tipoCambio.mes, publishedOn: datos.tipoCambio.fechaPublicacion || null }
        : null,
      // Region de destino: el codigo de provincia que se declara.
      // Con un 42 o 63 el destino es otro Estado miembro y no lleva provincia.
      countryOfDestination: envio.destino?.pais || shipment.countryOfDestination,
      regionOfDestination: envio.destino?.pais && envio.destino.pais !== 'ES' ? null : envio.destino?.region || shipment.regionOfDestination,
      fiscalReferences: ivaParaVista(envio.referenciasFiscales),
      goodsLocation: ubicacion
        ? { ...shipment.goodsLocation, typeOfLocation: ubicacion.tipo, qualifierOfIdentification: ubicacion.calificador }
        : shipment.goodsLocation,
      placeOfUnloading: ubicacion ? { ...shipment.placeOfUnloading, location: ubicacion.autorizacion } : shipment.placeOfUnloading,
      transportDocument: transporte ? { type: transporte.tipo, reference: transporte.referencia } : shipment.transportDocument,
      // Incoterm, lugar y pais del lugar tal como van en DeliveryTerms (guia CAU
      // v3.20 pag. 52; regla C0596: location + country). El generador ponia ES
      // por defecto aunque con FOB el lugar este en el pais de expedicion.
      deliveryTerms: entrega
        ? { ...shipment.deliveryTerms, code: entrega.incoterm, location: entrega.lugar, country: entrega.pais }
        : shipment.deliveryTerms
    },
    goodsItems: (h1Data.goodsItems || []).map((item, i) => (
      envio.partidas?.[i] ? { ...item, supportingDocuments: documentosDe(envio.partidas[i], envio), fiscalReferences: ivaParaVista(envio.partidas[i].referenciasFiscales) } : item
    ))
  };
}

/**
 * Vista previa cuando faltan datos y no se puede montar el mensaje: se marca
 * como provisional y se quita lo que el generador interno rellena por defecto
 * (aduana deducida del puerto, ubicacion, arancel al 0 %). Declarante y
 * representante son los que se presentarian.
 * @param {object} h1Data
 * @param {{ expedition: object, declarante: object, faltan: string[], tenant?: object }} contexto
 */
function vistaPreviaProvisional(h1Data, { expedition, declarante, faltan, tenant, conCodigoAdicional = false }) {
  const cabecera = h1Data.declarationHeader || {};
  const shipment = h1Data.goodsShipment || {};
  const ubicacion = ubicacionDe(expedition);
  const oficina = ubicacion ? `ES${ubicacion.slice(2, 8)}` : null;
  const personas = partes(expedition, declarante, []);
  const agencia = cabecera.declarant || {};
  const directa = Boolean(personas.representante);
  const arancelPendiente = (expedition.goods || []).some((g) => typeof g.dutyRate !== 'number') || hayDerechoSinLiquidar(faltan) || conCodigoAdicional;
  return {
    ...h1Data,
    provisional: true,
    faltan,
    // La que se declararia de verdad; el generador interno ponia un «1» sin numero.
    guarantee: garantiaDeclarada(expedition, tenant),
    dutyTaxFee: arancelPendiente ? { ...h1Data.dutyTaxFee, pendiente: true, importDuty: null, vat: null, totalDuty: null } : h1Data.dutyTaxFee,
    declarationHeader: {
      ...cabecera,
      customsOfficeLodgement: oficina,
      customsOfficePresentation: oficina,
      declarant: directa
        ? { name: cabecera.importer?.name, identificationNumber: personas.declarante.id, representativeStatus: agencia.representativeStatus }
        : agencia,
      representative: directa ? { name: agencia.name, identificationNumber: personas.representante.id } : null
    },
    goodsShipment: {
      ...shipment,
      regionOfDestination: expedition.declaration?.regionOfDestination || provinciaDe(expedition.client?.address),
      goodsLocation: ubicacion ? { typeOfLocation: 'B', qualifierOfIdentification: 'Y' } : null,
      placeOfUnloading: ubicacion ? { ...shipment.placeOfUnloading, location: ubicacion } : null
    }
  };
}

module.exports = { aplicarCauAVistaPrevia, vistaPreviaProvisional };
