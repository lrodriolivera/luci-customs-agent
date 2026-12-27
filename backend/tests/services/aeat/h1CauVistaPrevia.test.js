const { aplicarCauAVistaPrevia, vistaPreviaProvisional } = require('../../../src/services/aeat/h1CauVistaPrevia');

const VISTA = {
  lrn: 'L1',
  declarationHeader: {
    lrn: 'L1', customsOfficeLodgement: 'ES003001', customsOfficePresentation: 'ES003001', customsOfficeEntry: 'ES003001',
    importer: { name: 'Importadora SL', identificationNumber: 'ESB12345674' },
    declarant: { name: 'Agencia SL', identificationNumber: 'ESB22477020', representativeStatus: '3' }
  },
  guarantee: { guaranteeType: '1' },
  dutyTaxFee: { paymentMethod: 'A', paymentMethodDescription: 'Pago al contado', totalDuty: 3161.84 },
  goodsShipment: {
    currency: 'USD', countryOfDestination: 'ES', regionOfDestination: 'ES-VC', goodsLocation: { typeOfLocation: 'B', qualifierOfIdentification: 'T' }, placeOfUnloading: { location: 'Puerto de Algeciras', code: 'ESALG' },
    transportDocument: { type: 'N705', reference: 'MSCU20268198800' }
  },
  goodsItems: [{ itemNumber: 1, customsValue: 8901.55, supportingDocuments: [{ type: 'N380', reference: 'QA-escaneado-factura.pdf' }] }]
};
const CAU = {
  aduanaImportacion: 'ES002801', aduanaPresentacion: 'ES002801',
  declarante: { id: 'ESB22477020' }, representante: null, garantias: [],
  envio: {
    destino: { pais: 'ES', region: '46' },
    documentosJustificativos: [{ tipo: '1005', referencia: 'OSRE' }],
    expedicion: { ubicacion: { tipo: 'B', calificador: 'Y', autorizacion: 'ES002801AAAAAA' }, documentosTransporte: [{ tipo: 'N705', referencia: 'MSCU20268198800' }] },
    partidas: [{ documentosPrevios: [{ tipo: 'N337', referencia: '26ES00280180000014' }], documentosJustificativos: [{ tipo: 'N380', referencia: 'FAC-2026-118' }], tributos: [{ tipo: 'A00', medioDePago: 'A' }] }]
  }
};

describe('vista previa del H1 por el servicio CAU', () => {
  const vista = aplicarCauAVistaPrevia(VISTA, CAU);

  test('muestra las aduanas que se envían, no las deducidas del puerto', () => {
    expect(vista.declarationHeader).toMatchObject({ customsOfficeLodgement: 'ES002801', customsOfficePresentation: 'ES002801' });
    // La aduana de entrada no va en el mensaje: se conserva.
    expect(vista.declarationHeader.customsOfficeEntry).toBe('ES003001');
  });

  test('muestra la ubicación de las mercancías que se declara', () => {
    expect(vista.goodsShipment.goodsLocation).toEqual({ typeOfLocation: 'B', qualifierOfIdentification: 'Y' });
    expect(vista.goodsShipment.placeOfUnloading).toEqual({ location: 'ES002801AAAAAA', code: 'ESALG' });
    expect(vista.goodsShipment.currency).toBe('USD');
  });

  test('los documentos de la partida son los que se declaran: sumaria, factura, transporte y autorización', () => {
    expect(vista.goodsItems[0].supportingDocuments).toEqual([
      { type: 'N337', reference: '26ES00280180000014' },
      { type: 'N380', reference: 'FAC-2026-118' },
      { type: 'N705', reference: 'MSCU20268198800' },
      { type: '1005', reference: 'OSRE' }
    ]);
    expect(vista.goodsItems[0].customsValue).toBe(8901.55);
  });

  test('marca el servicio y no modifica el original', () => {
    expect(vista.servicio).toBe('CC415AV1');
    expect(VISTA.declarationHeader.customsOfficeLodgement).toBe('ES003001');
    expect(VISTA.servicio).toBeUndefined();
  });

  test('sin ubicación ni documento de transporte conserva lo que había', () => {
    const sin = aplicarCauAVistaPrevia(VISTA, { aduanaImportacion: 'ES002801', aduanaPresentacion: 'ES002801', envio: { partidas: [] } });
    expect(sin.goodsShipment.placeOfUnloading.location).toBe('Puerto de Algeciras');
    expect(sin.goodsShipment.transportDocument).toEqual(VISTA.goodsShipment.transportDocument);
    expect(sin.goodsItems[0].supportingDocuments).toEqual(VISTA.goodsItems[0].supportingDocuments);
  });

  test('en representación indirecta el declarante es la agencia y no hay representante', () => {
    expect(vista.declarationHeader.declarant).toEqual({ name: 'Agencia SL', identificationNumber: 'ESB22477020', representativeStatus: '3' });
    expect(vista.declarationHeader.representative).toBeNull();
  });

  test('en representación directa el declarante es el importador y la agencia va como representante', () => {
    const directa = aplicarCauAVistaPrevia(
      { ...VISTA, declarationHeader: { ...VISTA.declarationHeader, declarant: { ...VISTA.declarationHeader.declarant, representativeStatus: '2' } } },
      { ...CAU, declarante: { id: 'ESB12345674' }, representante: { id: 'ESB22477020', estado: '2' } }
    );

    expect(directa.declarationHeader.declarant).toEqual({ name: 'Importadora SL', identificationNumber: 'ESB12345674', representativeStatus: '2' });
    expect(directa.declarationHeader.representative).toEqual({ name: 'Agencia SL', identificationNumber: 'ESB22477020' });
  });

  test('la región de destino es el código de provincia que se declara', () => {
    expect(vista.goodsShipment.regionOfDestination).toBe('46');
    expect(vista.goodsShipment.countryOfDestination).toBe('ES');
  });

  test('con pago previo al levante no se declara garantía; con pago aplazado, la del mensaje', () => {
    expect(vista.guarantee).toBeNull();
    expect(vista.dutyTaxFee).toEqual({ ...VISTA.dutyTaxFee, paymentMethodDescription: 'Pago previo al levante (modelo 031)' });

    const aplazado = aplicarCauAVistaPrevia(VISTA, {
      ...CAU, garantias: [{ tipo: '1', referencias: [{ grn: '26ESAGL2800000054' }] }],
      envio: { ...CAU.envio, partidas: [{ ...CAU.envio.partidas[0], tributos: [{ tipo: 'A00', medioDePago: 'R' }] }] }
    });
    expect(aplazado.guarantee).toEqual({ guaranteeType: '1', grn: '26ESAGL2800000054' });
    expect(aplazado.dutyTaxFee).toMatchObject({ paymentMethod: 'R', totalDuty: 3161.84 });
    expect(aplazado.dutyTaxFee.paymentMethodDescription).toBe('Pago aplazado con garantía del agente');
  });

  test('el LRN no se muestra hasta presentar: lo asigna LUCI con cada mensaje', () => {
    expect(vista.lrn).toBeNull();
    expect(vista.declarationHeader.lrn).toBeNull();
  });
});

describe('vista previa: de cuándo es el tipo de cambio (H1-29)', () => {
  const conCambio = { ...VISTA, goodsShipment: { ...VISTA.goodsShipment, exchangeRate: 1.0968 } };

  test('lleva el mes en que rige y el día del BCE', () => {
    const cau = { ...CAU, tipoCambio: { divisa: 'USD', tipo: 1.0968, mes: '2026-12', fechaPublicacion: '2026-11-18' } };
    expect(aplicarCauAVistaPrevia(conCambio, cau).goodsShipment.exchangeRatePeriod).toEqual({ month: '2026-12', publishedOn: '2026-11-18' });
  });

  test('con un cambio que no es del BCE no inventa fecha', () => {
    const cau = { ...CAU, tipoCambio: { divisa: 'MAD', tipo: 10.8, sinTipoBce: true } };
    expect(aplicarCauAVistaPrevia(conCambio, cau).goodsShipment.exchangeRatePeriod).toBeNull();
  });
});

describe('vista previa con una divisa que el BCE no cotiza', () => {
  const enDirhams = {
    ...VISTA,
    goodsShipment: { ...VISTA.goodsShipment, currency: 'MAD', totalInvoicedAmount: 100000, exchangeRate: 10.8 },
    valuation: { invoiceCurrency: 'MAD', invoiceValue: 100000 },
    goodsItems: [{ ...VISTA.goodsItems[0], invoiceValue: 100000 }]
  };
  const cau = {
    ...CAU,
    envio: {
      ...CAU.envio, divisa: 'EUR',
      documentosJustificativos: [{ tipo: '1017', referencia: 'MAD 10.8' }],
      partidas: [{ ...CAU.envio.partidas[0], importeFactura: 9259.26 }]
    }
  };

  test('muestra la factura en euros (el contravalor que se declara) y el 1017', () => {
    const vista = aplicarCauAVistaPrevia(enDirhams, cau);
    expect(vista.goodsShipment).toMatchObject({ currency: 'EUR', totalInvoicedAmount: 9259.26, exchangeRate: null });
    expect(vista.valuation).toMatchObject({ invoiceCurrency: 'EUR', invoiceValue: 9259.26 });
    expect(vista.goodsItems[0].invoiceValue).toBe(9259.26);
    expect(vista.goodsItems[0].supportingDocuments).toContainEqual({ type: '1017', reference: 'MAD 10.8' });
  });

  test('con la misma divisa no toca los importes', () => {
    const vista = aplicarCauAVistaPrevia(VISTA, { ...CAU, envio: { ...CAU.envio, divisa: 'USD' } });
    expect(vista.goodsShipment.currency).toBe('USD');
    expect(vista.goodsItems[0].customsValue).toBe(8901.55);
  });
});

describe('vista previa: incoterm y valor en aduana iguales a los del mensaje', () => {
  const conIncoterm = {
    ...VISTA,
    goodsShipment: { ...VISTA.goodsShipment, deliveryTerms: { code: 'FOB', location: 'Shanghai', country: 'ES' } },
    valuation: { valuationMethod: '1', customsValue: 8901.55 },
    dutyTaxFee: {
      ...VISTA.dutyTaxFee,
      importDuty: { type: 'A00', rate: 12, baseAmount: 8901.55, payableAmount: 1068.19 },
      vat: { type: 'B00', rate: 21, baseAmount: 9969.74, payableAmount: 2093.65 },
      totalDuty: 3161.84
    }
  };
  const tributos = (base, cuota, baseIva, cuotaIva) => [
    { tipo: 'A00', medioDePago: 'A', bases: [{ tipoImpositivo: 12, importe: base, cuota }] },
    { tipo: 'B00', medioDePago: 'A', bases: [{ tipoImpositivo: 21, importe: baseIva, cuota: cuotaIva }] }
  ];

  test('el país del incoterm es el que va en el XML (FOB Shanghai → CN), no ES por defecto', () => {
    const vista = aplicarCauAVistaPrevia(conIncoterm, { ...CAU, envio: { ...CAU.envio, entrega: { incoterm: 'FOB', lugar: 'Shanghai', pais: 'CN' } } });
    expect(vista.goodsShipment.deliveryTerms).toEqual({ code: 'FOB', location: 'Shanghai', country: 'CN' });
  });

  test('DAP con BA: valor en aduana, ajustes y liquidación de la partida son los del mensaje', () => {
    const partida = {
      ...CAU.envio.partidas[0],
      valoracion: { metodo: '1', ajustes: [{ codigo: 'BA', importe: 1000 }] },
      tributos: tributos(7901.55, 948.19, 8849.74, 1858.45)
    };
    const vista = aplicarCauAVistaPrevia(conIncoterm, {
      ...CAU, envio: { ...CAU.envio, entrega: { incoterm: 'DAP', lugar: 'Madrid', pais: 'ES' }, partidas: [partida] }
    });

    expect(vista.goodsShipment.deliveryTerms).toEqual({ code: 'DAP', location: 'Madrid', country: 'ES' });
    expect(vista.goodsItems[0]).toMatchObject({ customsValue: 7901.55, valuationAdjustments: [{ code: 'BA', amount: 1000 }] });
    expect(vista.valuation.customsValue).toBe(7901.55);
    expect(vista.dutyTaxFee.importDuty).toMatchObject({ rate: 12, baseAmount: 7901.55, payableAmount: 948.19 });
    expect(vista.dutyTaxFee.vat).toMatchObject({ rate: 21, baseAmount: 8849.74, payableAmount: 1858.45 });
    expect(vista.dutyTaxFee.totalDuty).toBe(2806.64);
  });

  test('el valor estadístico es el del mensaje, no el reparto del total (H1-05: 7.020,06 frente a 7.020,05)', () => {
    const partida = { ...CAU.envio.partidas[0], valorEstadistico: 7020.05, valoracion: { metodo: '1', ajustes: [] }, tributos: tributos(7020.05, 842.41, 7862.46, 1651.12) };
    const vista = aplicarCauAVistaPrevia({ ...conIncoterm, goodsItems: [{ ...VISTA.goodsItems[0], statisticalValue: 7020.06 }] },
      { ...CAU, envio: { ...CAU.envio, partidas: [partida] } });
    expect(vista.goodsItems[0]).toMatchObject({ customsValue: 7020.05, statisticalValue: 7020.05 });
  });

  test('varias partidas: suma las bases y las cuotas de todas', () => {
    const partidas = [
      { ...CAU.envio.partidas[0], valoracion: { metodo: '1', ajustes: [] }, tributos: tributos(100, 12, 112, 23.52) },
      { ...CAU.envio.partidas[0], valoracion: { metodo: '1', ajustes: [{ codigo: 'AK', importe: 5 }] }, tributos: tributos(200, 24, 224, 47.04) }
    ];
    const vista = aplicarCauAVistaPrevia({ ...conIncoterm, goodsItems: [VISTA.goodsItems[0], VISTA.goodsItems[0]] }, { ...CAU, envio: { ...CAU.envio, partidas } });
    expect(vista.valuation.customsValue).toBe(300);
    expect(vista.dutyTaxFee.importDuty).toMatchObject({ baseAmount: 300, payableAmount: 36 });
    expect(vista.dutyTaxFee.vat).toMatchObject({ baseAmount: 336, payableAmount: 70.56 });
    expect(vista.dutyTaxFee.totalDuty).toBe(106.56);
    expect(vista.goodsItems.map((i) => i.valuationAdjustments)).toEqual([[], [{ code: 'AK', amount: 5 }]]);
  });
});

describe('vista previa provisional, con datos que faltan (H1-04, H1-10, H1-19)', () => {
  const expedition = {
    client: { eori: 'ESB12345674', address: { postalCode: '46001', country: 'ES' } }, goods: [{ dutyRate: undefined }], declaration: {}
  };
  const declarante = { eori: 'ESB22477020', representationType: 'direct' };
  const vista = vistaPreviaProvisional(VISTA, { expedition, declarante, faltan: ['incoterm'] });

  test('se marca y no enseña aduana ni ubicación deducidas del puerto', () => {
    expect(vista).toMatchObject({ provisional: true, faltan: ['incoterm'] });
    expect(vista.declarationHeader).toMatchObject({ customsOfficeLodgement: null, customsOfficePresentation: null });
    expect(vista.goodsShipment).toMatchObject({ goodsLocation: null, placeOfUnloading: null, regionOfDestination: '46' });
  });

  test('en representación directa el declarante es el importador', () => {
    expect(vista.declarationHeader.declarant).toMatchObject({ name: 'Importadora SL', identificationNumber: 'ESB12345674' });
    expect(vista.declarationHeader.representative).toEqual({ name: 'Agencia SL', identificationNumber: 'ESB22477020' });
  });

  test('la garantía es la que se declararía, no el «1» del generador (H1-13)', () => {
    const con = (paymentMethod, garantiaGRN) => vistaPreviaProvisional(VISTA, {
      expedition: { ...expedition, declaration: { paymentMethod } }, declarante, faltan: [], tenant: { customsConfig: { garantiaGRN } }
    }).guarantee;
    expect(vista.guarantee).toBeNull();
    expect(con('R', '26ESAGL2800000054')).toEqual({ guaranteeType: '1', grn: '26ESAGL2800000054' });
    expect(con('R', undefined)).toBeNull();
    expect(con('A', '26ESAGL2800000054')).toBeNull();
  });

  test('sin arancel calculado no da liquidación; con él, la conserva', () => {
    expect(vista.dutyTaxFee).toMatchObject({ pendiente: true, importDuty: null, vat: null, totalDuty: null });
    const con = vistaPreviaProvisional(VISTA, { expedition: { ...expedition, goods: [{ dutyRate: 0 }] }, declarante, faltan: [] });
    expect(con.dutyTaxFee.totalDuty).toBe(3161.84);
  });
});

describe('vistaPreviaProvisional con un derecho que no es un porcentaje', () => {
  const { comprobarDerechoPorPeso } = require('../../../src/services/aeat/derechoPorPesoH1');
  const ACEITE = { taricCode: '1509200010', dutyRate: 0, vatRate: 21, netWeight: 8280 };
  const tributos = { importDuty: { rate: 0, amount: 0 }, vat: { rate: 21, amount: 8097.6 }, totalDuty: 8097.6 };
  const vistaCon = (faltan) => vistaPreviaProvisional({ dutyTaxFee: tributos }, {
    expedition: { goods: [ACEITE], client: {}, declaration: {} }, declarante: { id: 'ESB22477020' }, faltan
  }).dutyTaxFee;

  it('no liquida un 0 % ni un IVA de menos aunque el expediente guarde un arancel 0', () => {
    const faltan = [];
    comprobarDerechoPorPeso(ACEITE, { thirdCountry: '124.500 EUR/100 kg' }, { n: 1, valorAduana: 38560 }, faltan);
    expect(faltan).toHaveLength(1);
    expect(vistaCon(faltan)).toMatchObject({ pendiente: true, importDuty: null, vat: null, totalDuty: null });
  });

  it('con otros datos pendientes, un 0 % elegido se sigue liquidando', () => {
    expect(vistaCon(['incoterm'])).toEqual(tributos);
  });
});
