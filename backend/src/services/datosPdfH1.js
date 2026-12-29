/**
 * Datos de las casillas del PDF del H1. Salen de la declaracion generada
 * (`declaration.h1Data`, la misma que enseña la vista previa) y, si aun no la
 * hay, del expediente. Lo que no se sabe queda en blanco: no se rellena.
 */
const { eoriDe } = require('./forms/identificadorAduanero');

const FORMA = { 2: '[2] ', 3: '[3] ', direct: '[2] ', indirect: '[3] ' };
const suma = (goods, leer) => goods.reduce((s, g) => s + (Number(leer(g)) || 0), 0);
const primero = (...valores) => valores.find((v) => v !== undefined && v !== null && v !== '');
/** El valor comun a todas las partidas, o null si varia o falta. */
const comun = (goods, campo) => (goods.length > 0 && goods.every((g) => g[campo] === goods[0][campo]) ? goods[0][campo] ?? null : null);

/** Tributos: los del H1 generado; sin el, los calculados en el expediente. */
function tributosDe(expedition, goods, valorFactura) {
  const h1 = expedition.declaration?.h1Data?.dutyTaxFee;
  const calc = expedition.calculations || {};
  if (h1?.pendiente) return { pendiente: true };
  if (h1?.importDuty && h1?.vat) {
    return {
      defensa: h1.tradeDefenceDuties || [],
      base: h1.importDuty.baseAmount, arancel: h1.importDuty.payableAmount,
      baseIva: h1.vat.baseAmount, iva: h1.vat.payableAmount, total: h1.totalDuty, medioDePago: h1.paymentMethod || ''
    };
  }
  const base = calc.customsValue || calc.invoiceTotal || valorFactura || 0;
  const arancel = calc.totalDuties || suma(goods, (g) => g.dutyAmount);
  const iva = calc.totalVat || suma(goods, (g) => g.vatAmount);
  return { base, arancel, baseIva: base + arancel, iva, total: calc.totalTaxes || arancel + iva, medioDePago: expedition.declaration?.paymentMethod || '' };
}

/** Casilla 44: documentos de todas las partidas, sin repetir. */
function documentosDe(h1Data, goods) {
  const delH1 = (h1Data.goodsItems || []).flatMap((i) => i.supportingDocuments || []).map((d) => [d.type, d.reference]);
  const pares = delH1.length > 0 ? delH1 : goods.flatMap((g) => g.documentosC44 || []).map((d) => [d.tipo, d.referencia]);
  return [...new Set(pares.map((p) => p.filter(Boolean).join(' ')).filter(Boolean))].join(', ');
}

/**
 * Casilla 46: valor estadistico de cada partida, siempre en euros. El del H1
 * generado; sin el, el importe de factura solo si ya esta en euros (antes salian
 * los dolares de la factura como valor estadistico, H1-18).
 */
function valoresEstadisticosDe(h1Data, goods) {
  return goods.map((g, i) => {
    const enEuros = String(g.currency || 'EUR').toUpperCase() === 'EUR' ? g.statisticalValue || g.invoiceValue || g.value : null;
    const valor = Number(primero(h1Data.goodsItems?.[i]?.statisticalValue, enEuros));
    return valor > 0 ? valor : null;
  });
}

/**
 * @param {object} expedition
 * @param {{ companyName?: string, eori?: string }} agencia  representante del tenant
 */
function datosPdfH1(expedition, agencia = {}) {
  const decl = expedition.declaration || {};
  const h1Data = decl.h1Data || {};
  const cabecera = h1Data.declarationHeader || {};
  const envio = h1Data.goodsShipment || {};
  const goods = expedition.goods || [];
  const rep = expedition.representative || {};
  const nombre = rep.companyName || agencia.companyName;
  const eori = eoriDe(rep) || agencia.eori;
  const forma = FORMA[cabecera.declarant?.representativeStatus] || FORMA[rep.representationType] || '';
  const valorFactura = suma(goods, (g) => g.invoiceValue || g.value);
  const exportador = expedition.exporter || {};
  const contenedores = (expedition.transport?.containers || []).length > 0 || Boolean(expedition.transport?.containerNumber);
  return {
    exportador: [exportador.companyName || expedition.shipper?.name, [exportador.city, exportador.country].filter(Boolean).join(', ')].filter(Boolean).join('\n'),
    declarante: nombre && eori ? `${forma}${nombre}\n${eori}` : 'Sin datos',
    firmante: nombre || '',
    paisExpedicion: primero(envio.countryOfDispatch, exportador.country, expedition.origin?.country, ''),
    divisa: primero(envio.currency, goods[0]?.currency, expedition.calculations?.invoiceCurrency, ''),
    importeFactura: primero(envio.totalInvoicedAmount, valorFactura),
    bultos: primero(cabecera.totalPackages, expedition.goodsSummary?.totalPackages, suma(goods, (g) => g.packages?.quantity || g.numberOfPackages) || undefined, ''),
    contenedores,
    ubicacion: primero(envio.placeOfUnloading?.location, h1Data.provisional ? undefined : expedition.transport?.warehouseCode, decl.goodsLocation, ''),
    documentos: documentosDe(h1Data, goods),
    valoresEstadisticos: valoresEstadisticosDe(h1Data, goods),
    tipoArancel: comun(goods, 'dutyRate'),
    tipoIva: comun(goods, 'vatRate'),
    tributos: tributosDe(expedition, goods, valorFactura)
  };
}

module.exports = { datosPdfH1 };
