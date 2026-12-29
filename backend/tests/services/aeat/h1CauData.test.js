/**
 * Del expediente a los datos del H1 CAU: representación, garantía,
 * autorización de despacho, divisa y la lista de datos que faltan. El XML
 * resultante se valida además contra el XSD oficial.
 */
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expeditionToH1CauData, conPais, aduana, ubicacionDe, provinciaDe, avisoAduanaDistinta } = require('../../../src/services/aeat/h1CauData');
const { buildH1CauXML } = require('../../../src/services/aeat/h1CauXmlBuilder');

const ESQUEMA = path.join(__dirname, '../../fixtures/aeat-cau/CC415AV1Ent.xsd');
const siHayXmllint = spawnSync('xmllint', ['--version']).status === 0 ? test : test.skip;
const AGENTE = { eori: 'ESB22477020', companyName: 'Agencia SL', contact: { name: 'Ana Ruiz', phone: '+34 910000000', email: 'aduanas@agencia.es' } };
const USD = { divisa: 'USD', tipo: 1.1234, mes: '2026-11', fuente: 'BCE' };

function expediente(cambios = {}) {
  return {
    expeditionId: 'EXP-2026-AAAA0001',
    transportMode: 'maritime',
    client: { companyName: 'Importadora SL', nif: 'B12345674', eori: 'ESB12345674', address: { street: 'Calle 1', city: 'Valencia', postalCode: '46001', country: 'ES' } },
    exporter: { companyName: 'Shenzhen Textiles Ltd', address: '1 Test Road', city: 'Shanghai', postalCode: '200000', country: 'CN' },
    representative: { representationType: 'indirect' },
    incoterm: { code: 'CIF', place: 'Valencia' },
    transport: {
      vehicleId: 'MSC AURORA', vehicleNationality: 'pa', documentType: 'BL', documentNumber: 'MSCU20268198800', arrivalPort: 'Valencia',
      containers: [{ number: 'MSCU1234567' }],
      summaryDeclaration: { number: '28016000001', item: '1', aeat: { mrn: '26ES00280180000014', location: '2801AAAAAA' } }
    },
    declaration: { customsOffice: 'ES002801', lrn: '26ESB28D4A2FC2874376', regime: '40', additionalProcedure: '000', preference: '100', invoiceNumber: 'FAC-2026-118' },
    goods: [{
      itemNumber: 1, description: 'Ropa de cama de punto de algodón', taricCode: '6302100000', originCountry: 'CN',
      grossWeight: 995, netWeight: 900, invoiceValue: 10000, currency: 'USD', dutyRate: 12, vatRate: 21,
      packages: { quantity: 90, type: 'CT', marks: 'S/M' }
    }],
    ...cambios
  };
}
const datos = (exp = expediente(), opciones = {}) =>
  expeditionToH1CauData(exp, { declarante: { ...AGENTE, representationType: exp.representative?.representationType }, cambio: USD, mensajeId: 'LUCI-0001', fecha: new Date('2026-11-12T09:30:00Z'), ...opciones });

function validar(d) {
  const cuerpo = /<soapenv:Body>\s*([\s\S]*?)\s*<\/soapenv:Body>/.exec(buildH1CauXML(d))[1];
  const fichero = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cc415a-')), 'mensaje.xml');
  fs.writeFileSync(fichero, `<?xml version="1.0" encoding="UTF-8"?>\n${cuerpo}`);
  try { execFileSync('xmllint', ['--noout', '--schema', ESQUEMA, fichero], { stdio: 'pipe' }); return null; } catch (e) { return String(e.stderr || e.message); }
}

describe('H1 CAU: quién declara según la representación', () => {
  test('indirecta: el declarante es el agente, con su contacto, y no hay representante', () => {
    const d = datos();
    expect(d.formaRepresentacion).toBe('3');
    expect(d.importador).toEqual({ id: 'ESB12345674' });
    expect(d.declarante).toEqual({ id: 'ESB22477020', contacto: { nombre: 'Ana Ruiz', telefono: '+34 910000000', email: 'aduanas@agencia.es' } });
    expect(d.representante).toBeNull();
  });

  test('directa: el declarante es el importador y el agente va como representante con estado 2', () => {
    const d = datos(expediente({ representative: { representationType: 'direct' } }));
    expect(d.formaRepresentacion).toBe('2');
    expect(d.declarante).toEqual({ id: 'ESB12345674' });
    expect(d.representante).toMatchObject({ id: 'ESB22477020', estado: '2', contacto: { nombre: 'Ana Ruiz' } });
  });

  test('autodespacho: importador y declarante son el mismo, sin representante ni autorización', () => {
    const exp = expediente({ client: { ...expediente().client, nif: 'B22477020', eori: 'ESB22477020' } });
    const d = datos(exp);
    expect(d.formaRepresentacion).toBe('1');
    expect(d.declarante.id).toBe('ESB22477020');
    expect(d.representante).toBeNull();
    expect(d.envio.documentosJustificativos).toEqual([]);
  });
});

describe('H1 CAU: importador particular (H1-26)', () => {
  const particular = () => datos(expediente({ client: { ...expediente().client, esParticular: true } }));

  test('lo declara con I1033 = S en el envío, y a una empresa no', () => {
    expect(buildH1CauXML(particular()).replace(/\s+/g, '').replace(/<(\/?)\w+:/g, '<$1'))
      .toContain('<AdditionalInformation><sequenceNumber>1</sequenceNumber><code>I1033</code><text>S</text></AdditionalInformation>');
    expect(buildH1CauXML(datos())).not.toContain('I1033');
  });

  siHayXmllint('el mensaje cumple el XSD oficial', () => {
    expect(validar(particular())).toBeNull();
  });
});

describe('H1 CAU: autorización de despacho', () => {
  test('por defecto, autorización global registrada en la AEAT: no se declara documento (UAT 16/Nov/2026)', () => {
    expect(datos().envio.documentosJustificativos).toEqual([]);
  });

  test('por operación sin registro electrónico: documento 1005 OSRE en cabecera', () => {
    const exp = expediente({ representative: { representationType: 'indirect', dispatchAuthorizationScope: 'OSRE' } });
    expect(datos(exp).envio.documentosJustificativos).toEqual([{ tipo: '1005', referencia: 'OSRE' }]);
  });

  test('con registro electrónico, OCRE; con autorización global no se declara nada', () => {
    const con = (ambito) => datos(expediente({ representative: { representationType: 'indirect', dispatchAuthorizationScope: ambito } })).envio.documentosJustificativos;
    expect(con('OCRE')).toEqual([{ tipo: '1005', referencia: 'OCRE' }]);
    expect(con('global')).toEqual([]);
  });
});

describe('H1 CAU: medio de pago y garantía', () => {
  test('por defecto, pago previo al levante (A) y sin garantía', () => {
    const d = datos();
    expect(d.garantias).toEqual([]);
    expect(d.envio.partidas[0].tributos.map((t) => t.medioDePago)).toEqual(['A', 'A']);
  });

  test('con pago aplazado la garantía del tenant es obligatoria y se declara', () => {
    const d = datos(expediente(), { tenant: { customsConfig: { medioDePago: 'R', garantiaGRN: '26ESAGL2800000054' } } });
    expect(d.garantias).toEqual([{ tipo: '1', referencias: [{ grn: '26ESAGL2800000054' }] }]);
    expect(d.envio.partidas[0].tributos[0].medioDePago).toBe('R');
  });

  test('pago aplazado sin GRN: no se presenta', () => {
    expect(() => datos(expediente(), { tenant: { customsConfig: { medioDePago: 'R' } } })).toThrow('GRN');
  });
});

describe('H1 CAU: importes, divisa y documentos', () => {
  const d = datos();
  const [p] = d.envio.partidas;

  test('la factura va en dólares y la liquidación en euros con el tipo oficial', () => {
    expect(d.envio.divisa).toBe('USD');
    expect(p.importeFactura).toBe(10000);
    expect(p.valorEstadistico).toBe(8901.55);
    expect(p.tributos[0].bases[0]).toEqual({ tipoImpositivo: 12, importe: 8901.55, cuota: 1068.19 });
    expect(p.tributos[1].bases[0]).toEqual({ tipoImpositivo: 21, importe: 9969.74, cuota: 2093.65 });
  });

  test('el código TARIC se parte en 6 + 2 + 2', () => {
    expect(p.codigo).toEqual({ sa6: '630210', nc2: '00', taric2: '00' });
  });

  test('la sumaria va como N337 con su MRN y los bultos y kilos de la partida', () => {
    expect(p.documentosPrevios).toEqual([{ tipo: 'N337', referencia: '26ES00280180000014', tipoBultos: 'CT', bultos: 90, unidad: 'KGMG', cantidad: 995, partida: 1 }]);
  });

  // Rechazo real de PRE (26/12/2026): «50108 El valor … de Arrival transport means está presente y no
  // debería estarlo ya que el valor de inlandModeOfTransport contiene alguno de los valores 5 o 7 o blanco».
  test('no declara el medio de llegada mientras no se declare el modo de transporte interior (50108)', () => {
    expect(d.envio.expedicion.modoInterior).toBeUndefined();
    expect(d.envio.expedicion.medioLlegada).toBeNull();
  });

  test('documento de transporte real, factura real y ubicación, sin valores inventados', () => {
    expect(d.envio.expedicion.documentosTransporte).toEqual([{ tipo: 'N705', referencia: 'MSCU20268198800' }]);
    expect(p.documentosJustificativos).toEqual([{ tipo: 'N380', referencia: 'FAC-2026-118' }]);
    expect(d.envio.expedicion.ubicacion).toEqual({ tipo: 'B', calificador: 'Y', autorizacion: 'ES002801AAAAAA' });
    expect(d.aduanaPresentacion).toBe('ES002801');
    expect(d.envio.expedicion.nacionalidadMedioActivo).toBe('PA');
    expect(d.envio.destino).toEqual({ pais: 'ES', region: '46' });
    expect(d.envio.entrega).toEqual({ incoterm: 'CIF', lugar: 'Valencia', pais: 'ES' });
  });

  test('el exportador sin identificador va con nombre y dirección', () => {
    expect(d.envio.exportador).toEqual({ nombre: 'Shenzhen Textiles Ltd', direccion: { calle: '1 Test Road', cp: '200000', ciudad: 'Shanghai', pais: 'CN' } });
  });

  siHayXmllint('el XML que sale de un expediente completo valida contra el XSD oficial', () => {
    expect(validar(datos())).toBeNull();
    expect(validar(datos(expediente({ representative: { representationType: 'direct' } })))).toBeNull();
    expect(validar(datos(expediente(), { tenant: { customsConfig: { medioDePago: 'R', garantiaGRN: '26ESAGL2800000054' } } }))).toBeNull();
  });
});

describe('H1 CAU: flete y seguro hasta la entrada en la UE (valor CIF)', () => {
  const FOB = { incoterm: { code: 'FOB', place: 'Shanghai' }, transport: { ...expediente().transport, departurePort: 'Shanghai' } };
  const gastos = { freight: { amount: 1123.4, currency: 'USD' }, insurance: { amount: 50, currency: 'EUR' } };

  test('FOB: el flete y el seguro, en euros, van como ajuste AK y entran en el valor estadístico y en las bases', () => {
    const d = datos(expediente({ ...FOB, costs: gastos }));
    const [p] = d.envio.partidas;

    // 10.000 USD / 1,1234 = 8.901,55 EUR; flete 1.123,40 USD = 1.000 EUR; seguro 50 EUR.
    expect(p.valoracion).toEqual({ metodo: '1', ajustes: [{ codigo: 'AK', importe: 1050 }] });
    expect(p.valorEstadistico).toBe(9951.55);
    expect(p.tributos[0].bases[0]).toEqual({ tipoImpositivo: 12, importe: 9951.55, cuota: 1194.19 });
    expect(p.tributos[1].bases[0]).toEqual({ tipoImpositivo: 21, importe: 11145.74, cuota: 2340.61 });
    // El importe de factura sigue en su divisa y sin gastos.
    expect(p.importeFactura).toBe(10000);
  });

  test('con varias partidas el ajuste se reparte por valor y suma exactamente el total', () => {
    const goods = [
      { ...expediente().goods[0], invoiceValue: 6000 },
      { ...expediente().goods[0], invoiceValue: 4000 }
    ];
    const d = datos(expediente({ ...FOB, costs: gastos, goods }));
    const ajustes = d.envio.partidas.map((p) => p.valoracion.ajustes[0].importe);

    expect(ajustes).toEqual([630, 420]);
  });

  test('CIF: nada que sumar, sin ajustes', () => {
    const [p] = datos(expediente({ costs: gastos })).envio.partidas;
    expect(p.valoracion).toEqual({ metodo: '1', ajustes: [] });
    expect(p.valorEstadistico).toBe(8901.55);
  });

  test('FOB sin flete ni seguro: no se presenta y dice qué falta', () => {
    expect.assertions(2);
    try { datos(expediente(FOB)); } catch (e) {
      expect(e.faltan).toContain('flete hasta la entrada en la UE (el incoterm FOB no lo incluye; 0 si no hay)');
      expect(e.faltan).toContain('seguro hasta la entrada en la UE (el incoterm FOB no lo incluye; 0 si no hay)');
    }
  });

  test('flete en una divisa sin tipo recibido: lo pide en vez de tomarlo como euros', () => {
    expect.assertions(1);
    const costs = { freight: { amount: 500, currency: 'GBP' }, insurance: { amount: 0, currency: 'EUR' } };
    try { datos(expediente({ ...FOB, costs })); } catch (e) {
      expect(e.faltan).toContain('tipo de cambio oficial de GBP para el flete');
    }
  });

  test('flete en otra divisa con su tipo oficial', () => {
    const costs = { freight: { amount: 838.25, currency: 'GBP' }, insurance: { amount: 0, currency: 'EUR' } };
    const [p] = datos(expediente({ ...FOB, costs }), { cambiosGastos: { GBP: { divisa: 'GBP', tipo: 0.83825 } } }).envio.partidas;
    expect(p.valoracion.ajustes).toEqual([{ codigo: 'AK', importe: 1000 }]);
  });

  siHayXmllint('el XML con el ajuste valida contra el XSD oficial', () => {
    expect(validar(datos(expediente({ ...FOB, costs: gastos })))).toBeNull();
  });

  test('FOB: el lugar de entrega está en el país de expedición, no en España', () => {
    expect(datos(expediente({ ...FOB, costs: gastos })).envio.entrega).toEqual({ incoterm: 'FOB', lugar: 'Shanghai', pais: 'CN' });
  });
});

describe('H1 CAU: transporte después de la entrada en la UE (deducción BA, art. 72.a CAU)', () => {
  const DAP = { incoterm: { code: 'DAP', place: 'Madrid' } };

  test('DAP: el transporte interior va como deducción BA y sale de la base del arancel y de la del IVA', () => {
    const d = datos(expediente({ ...DAP, costs: { freightAfterEntry: { amount: 1123.4, currency: 'USD' } } }));
    const [p] = d.envio.partidas;

    // 10.000 USD / 1,1234 = 8.901,55 EUR; transporte Valencia-Madrid 1.123,40 USD = 1.000 EUR.
    expect(p.valoracion).toEqual({ metodo: '1', ajustes: [{ codigo: 'BA', importe: 1000 }] });
    expect(p.valorEstadistico).toBe(7901.55);
    expect(p.tributos[0].bases[0]).toEqual({ tipoImpositivo: 12, importe: 7901.55, cuota: 948.19 });
    // IVA: valor en aduana 7.901,55 + arancel 948,19 = 8.849,74 (así liquida la AEAT en PRE, 16/11/2026).
    expect(p.tributos[1].bases[0]).toEqual({ tipoImpositivo: 21, importe: 8849.74, cuota: 1858.45 });
    expect(p.importeFactura).toBe(10000);
    expect(d.envio.entrega).toEqual({ incoterm: 'DAP', lugar: 'Madrid', pais: 'ES' });
  });

  test('DAP sin el dato: no se presenta y dice qué falta', () => {
    expect.assertions(2);
    try { datos(expediente(DAP)); } catch (e) {
      expect(e.code).toBe('DATOS_H1_FALTANTES');
      expect(e.faltan).toContain('transporte desde la entrada en la UE hasta el lugar de entrega (Madrid) incluido en el precio: con DAP no forma parte del valor en aduana (0 si se entrega en el punto de entrada)');
    }
  });

  test('DDP con 0: sin deducción', () => {
    const [p] = datos(expediente({ incoterm: { code: 'DDP', place: 'Valencia' }, costs: { freightAfterEntry: { amount: 0, currency: 'EUR' } } })).envio.partidas;
    expect(p.valoracion.ajustes).toEqual([]);
    expect(p.tributos[0].bases[0].importe).toBe(8901.55);
  });

  test('con varias partidas la deducción se reparte por valor', () => {
    const goods = [{ ...expediente().goods[0], invoiceValue: 6000 }, { ...expediente().goods[0], invoiceValue: 4000 }];
    const d = datos(expediente({ ...DAP, goods, costs: { freightAfterEntry: { amount: 500, currency: 'EUR' } } }));
    expect(d.envio.partidas.map((p) => p.valoracion.ajustes)).toEqual([[{ codigo: 'BA', importe: 300 }], [{ codigo: 'BA', importe: 200 }]]);
  });

  test('deducciones mayores que el valor: no se presenta (el valor en aduana no puede ser negativo)', () => {
    expect.assertions(1);
    try { datos(expediente({ ...DAP, costs: { freightAfterEntry: { amount: 9000, currency: 'EUR' } } })); } catch (e) {
      expect(e.faltan).toContain('deducciones de la partida 1 que no superen su valor (9000.00 EUR deducidos sobre 8901.55 EUR): el valor en aduana no puede ser negativo');
    }
  });

  test('ajustes opcionales del expediente: cánones (AI) suman, comisiones de compra (BF) restan', () => {
    const costs = { freightAfterEntry: { amount: 100, currency: 'EUR' }, otherAdjustments: [{ code: 'AI', amount: 300, currency: 'EUR' }, { code: 'BF', amount: 1.55, currency: 'EUR' }] };
    const [p] = datos(expediente({ ...DAP, costs })).envio.partidas;
    expect(p.valoracion.ajustes).toEqual([{ codigo: 'BA', importe: 100 }, { codigo: 'AI', importe: 300 }, { codigo: 'BF', importe: 1.55 }]);
    expect(p.tributos[0].bases[0].importe).toBe(9100);
    // El valor estadístico es el de la frontera (factura + AK − BA): sin cánones ni comisiones.
    expect(p.valorEstadistico).toBe(8801.55);
  });

  siHayXmllint('el XML con BA (y AK, AI) valida contra el XSD oficial y lleva el código y el importe', () => {
    const d = datos(expediente({ ...DAP, costs: { freightAfterEntry: { amount: 1123.4, currency: 'USD' }, otherAdjustments: [{ code: 'AI', amount: 10, currency: 'EUR' }] } }));
    expect(validar(d)).toBeNull();
    const xml = buildH1CauXML(d);
    expect(xml).toContain('<AdditionsAndDeductions><sequenceNumber>1</sequenceNumber><code>BA</code><amount>1000.00</amount></AdditionsAndDeductions>');
    expect(xml).toContain('<code>AI</code><amount>10.00</amount>');
    const cpt = datos(expediente({ incoterm: { code: 'CPT', place: 'Madrid' }, costs: { insurance: { amount: 50, currency: 'EUR' }, freightAfterEntry: { amount: 200, currency: 'EUR' } } }));
    expect(cpt.envio.partidas[0].valoracion.ajustes).toEqual([{ codigo: 'AK', importe: 50 }, { codigo: 'BA', importe: 200 }]);
    expect(validar(cpt)).toBeNull();
  });
});

describe('H1 CAU: factura en una divisa que el BCE no cotiza', () => {
  // La AEAT rechaza MAD en invoiceCurrency (error 25001, comprobado en PRE el
  // 12/11/2026): se declara en euros con el contravalor y el documento 1017.
  const MAD = { divisa: 'MAD', tipo: 10.8, sinTipoBce: true, fuente: 'cambio aplicado' };
  const enDirhams = (extra = {}) => expediente({ goods: [{ ...expediente().goods[0], invoiceValue: 100000, currency: 'MAD' }], ...extra });

  test('declara EUR con el contravalor y el 1017 con la divisa y el cambio aplicado', () => {
    const d = datos(enDirhams(), { cambio: MAD });
    const [p] = d.envio.partidas;

    expect(d.envio.divisa).toBe('EUR');
    expect(p.importeFactura).toBe(9259.26);
    expect(p.tributos[0].bases[0].importe).toBe(9259.26);
    expect(d.envio.documentosJustificativos).toContainEqual({ tipo: '1017', referencia: 'MAD 10.8' });
  });

  test('el flete en la misma divisa se convierte con el mismo cambio aplicado', () => {
    const exp = enDirhams({
      incoterm: { code: 'FOB', place: 'Casablanca' },
      transport: { ...expediente().transport, departurePort: 'Casablanca' },
      costs: { freight: { amount: 5400, currency: 'MAD' }, insurance: { amount: 0, currency: 'EUR' } }
    });
    const [p] = datos(exp, { cambio: MAD }).envio.partidas;
    expect(p.valoracion.ajustes).toEqual([{ codigo: 'AK', importe: 500 }]);
  });

  test('con una divisa del BCE no se añade el 1017 y la factura va en su divisa', () => {
    const d = datos();
    expect(d.envio.divisa).toBe('USD');
    expect(d.envio.documentosJustificativos.map((x) => x.tipo)).not.toContain('1017');
  });

  siHayXmllint('el XML en euros con el 1017 valida contra el XSD oficial', () => {
    expect(validar(datos(enDirhams(), { cambio: MAD }))).toBeNull();
  });
});

describe('H1 CAU: código postal del exportador', () => {
  const sinCp = (pais) => expediente({ exporter: { ...expediente().exporter, country: pais, postalCode: '' } });
  const faltanDe = (exp) => { try { datos(exp); return []; } catch (e) { return e.faltan; } };

  test('fuera de la CL505 lo pide sin más', () => {
    expect(faltanDe(sinCp('CN'))).toContain('código postal del exportador');
  });

  test('en un país de la CL505 lo sigue pidiendo (la AEAT da 50908 sin él) y explica por qué', () => {
    const faltan = faltanDe(sinCp('HK'));
    expect(faltan).toContain('código postal del exportador: la AEAT lo exige aunque HK no use códigos postales; si el exportador tiene EORI, basta con el EORI');
  });

  test('con EORI del exportador no hace falta dirección', () => {
    const exp = expediente({ exporter: { ...expediente().exporter, country: 'HK', postalCode: '', eori: 'HK123456789' } });
    expect(faltanDe(exp)).toEqual([]);
  });
});

describe('H1 CAU: datos que faltan', () => {
  test('dice de una vez todo lo que hay que completar, sin inventar nada', () => {
    expect.assertions(4);
    const incompleto = expediente({
      transport: {}, declaration: { customsOffice: 'ES002801' },
      client: { nif: 'B12345674', address: {} }
    });
    try {
      expeditionToH1CauData(incompleto, { declarante: { eori: 'ESB22477020', contact: { name: 'Ana' } }, cambio: USD, mensajeId: 'X' });
    } catch (error) {
      expect(error.status).toBe(422);
      expect(error.code).toBe('DATOS_H1_FALTANTES');
      expect(error.faltan).toEqual(expect.arrayContaining([
        'teléfono de la persona de contacto del declarante', 'correo de la persona de contacto del declarante',
        'referencia local de la declaración (LRN)', 'provincia de destino (código postal del importador)', 'número de la factura comercial',
        'ubicación de las mercancías (recinto y almacén)', 'nacionalidad del medio de transporte en frontera',
        'documento de transporte (tipo y número)', 'MRN de la declaración sumaria'
      ]));
      expect(error.message).toContain('Faltan datos para presentar el H1');
    }
  });

  test('un exportador sin identificador necesita código postal (la AEAT lo rechaza sin él)', () => {
    const exp = expediente({ exporter: { companyName: 'Shenzhen Textiles Ltd', address: '1 Test Road', city: 'Shanghai', country: 'CN' } });
    expect(() => datos(exp)).toThrow('código postal del exportador');
    // Con identificador no hace falta dirección.
    expect(datos(expediente({ exporter: { vatNumber: 'ESB22477020' } })).envio.exportador).toEqual({ id: 'ESB22477020' });
  });

  test('una factura en dólares sin tipo de cambio no se convierte a 1', () => {
    expect(() => expeditionToH1CauData(expediente(), { declarante: AGENTE, mensajeId: 'X' })).toThrow('USD');
  });
});

describe('H1 CAU: aduana de despacho sin ubicación de las mercancías', () => {
  const sinUbicacion = (customsOffice) => {
    const base = expediente();
    return { ...base, transport: { ...base.transport, summaryDeclaration: { number: '28016000001', item: '1' } }, declaration: { ...base.declaration, customsOffice } };
  };
  const faltanDe = (exp, tenant) => {
    try { datos(exp, { tenant }); return []; } catch (e) { if (!e.faltan) throw e; return e.faltan; }
  };

  test('sin aduana en el expediente se usa la de Ajustes de la agencia', () => {
    expect(faltanDe(sinUbicacion(undefined), { customsConfig: { customsOffice: 'ES002801' } })).not.toContain('aduana de despacho');
  });

  test('sin aduana en ningún sitio se pide, no da un error interno', () => {
    expect(faltanDe(sinUbicacion(undefined), undefined)).toContain('aduana de despacho');
  });
});

describe('H1 CAU: importador de otro país sin EORI', () => {
  test('pide el EORI y no declara su NIF como identificador', () => {
    const base = expediente();
    const exp = { ...base, client: { ...base.client, eori: '', nif: 'CHE123456', address: { ...base.client.address, country: 'CH' } } };
    let error;
    try { datos(exp); } catch (e) { error = e; }
    expect(error?.faltan?.join(' ')).toContain('EORI del importador');
  });
});

describe('H1 CAU: ayudantes', () => {
  test('los identificadores llevan prefijo de país', () => {
    expect(conPais('B12345674')).toBe('ESB12345674');
    expect(conPais('ESB12345674')).toBe('ESB12345674');
    expect(conPais('cn 000-000001')).toBe('CN000000001');
    expect(conPais('')).toBeNull();
  });

  test('sin aduana de despacho indicada toma la del recinto de la ubicación', () => {
    const exp = expediente({ declaration: { invoiceNumber: 'FAC-1', lrn: 'L1' } });
    expect(datos(exp).aduanaImportacion).toBe('ES002801');
  });

  test('la aduana de despacho es la del recinto de la ubicación aunque el expediente diga otra', () => {
    // Con otra aduana la AEAT lo trata como despacho centralizado y lo rechaza (error 10940).
    const exp = expediente({ declaration: { customsOffice: 'ES003001', invoiceNumber: 'FAC-1', lrn: 'L1' } });
    const d = datos(exp);
    expect(d.aduanaImportacion).toBe('ES002801');
    expect(d.aduanaPresentacion).toBe('ES002801');
  });

  test('aduana, ubicación y provincia', () => {
    expect(aduana('002801')).toBe('ES002801');
    expect(aduana('ES002801')).toBe('ES002801');
    expect(aduana('2801')).toBeNull();
    expect(ubicacionDe({ declaration: { goodsLocation: 'es002801aaaaac' } })).toBe('ES002801AAAAAC');
    expect(ubicacionDe({ transport: { summaryDeclaration: { aeat: { location: '2801AAAAAA' } } } })).toBe('ES002801AAAAAA');
    expect(ubicacionDe({})).toBeNull();
    expect(provinciaDe({ postalCode: '46001', country: 'ES' })).toBe('46');
    expect(provinciaDe({ postalCode: '1012', country: 'NL' })).toBeNull();
  });
});

describe('H1 CAU: aviso cuando la aduana elegida no es la del recinto', () => {
  const conUbicacion = (customsOffice) => ({ declaration: { goodsLocation: 'ES00280123AAAA', customsOffice } });

  test('aduana distinta: avisa y dice en cuál se presentará', () => {
    expect(avisoAduanaDistinta(conUbicacion('ES003001'))).toEqual({
      codigo: 'ADUANA_DISTINTA_DEL_RECINTO',
      elegida: 'ES003001',
      recinto: 'ES002801',
      texto: 'La aduana elegida (ES003001) no es la del recinto donde están las mercancías (ES002801): '
        + 'el H1 se presentará en ES002801. Presentarlo en otra aduana es despacho centralizado y exige '
        + 'la autorización C513 de la AEAT, que LUCI no gestiona.'
    });
  });

  test('la ubicación también puede venir de la sumaria', () => {
    const exp = { declaration: { customsOffice: '003001' }, transport: { summaryDeclaration: { aeat: { location: '280123AAAA' } } } };
    expect(avisoAduanaDistinta(exp)).toMatchObject({ elegida: 'ES003001', recinto: 'ES002801' });
  });

  test('misma aduana (con o sin «ES»): sin aviso', () => {
    expect(avisoAduanaDistinta(conUbicacion('ES002801'))).toBeNull();
    expect(avisoAduanaDistinta(conUbicacion('002801'))).toBeNull();
    expect(avisoAduanaDistinta(conUbicacion(' es002801 '))).toBeNull();
  });

  test('sin aduana en el expediente: sin aviso', () => {
    expect(avisoAduanaDistinta(conUbicacion(undefined))).toBeNull();
    expect(avisoAduanaDistinta(conUbicacion(''))).toBeNull();
  });

  test('sin ubicación de las mercancías: sin aviso', () => {
    expect(avisoAduanaDistinta({ declaration: { customsOffice: 'ES003001' } })).toBeNull();
    expect(avisoAduanaDistinta({})).toBeNull();
  });
});

describe('H1 CAU: documentos de la casilla 44 de la partida (Arancel Integrado)', () => {
  const conDocumentos = () => expediente({
    goods: [{ ...expediente().goods[0], documentosC44: [{ tipo: 'N003', referencia: 'CAL-2026-77', medida: 'COM-COMER' }, { tipo: 'Y081' }] }]
  });

  test('sin el certificado de deforestación exigido no se presenta; con él, va en la partida', () => {
    const deforestacion = [{ medida: '776', vigente: true, certificados: ['C716', 'Y129'] }];
    expect(() => datos(expediente(), { deforestacion })).toThrow(/deforestación, partida 1: falta el certificado/);
    const con = expediente({ goods: [{ ...expediente().goods[0], documentosC44: [{ tipo: 'C716', referencia: '26ESABCD123456' }] }] });
    expect(datos(con, { deforestacion }).envio.partidas[0].documentosJustificativos).toContainEqual({ tipo: 'C716', referencia: '26ESABCD123456' });
    expect(() => datos(expediente(), { deforestacion: [{ ...deforestacion[0], vigente: false }] })).not.toThrow();
  });

  test('los documentos van tras la factura y los Y como referencia adicional', () => {
    const p = datos(conDocumentos()).envio.partidas[0];
    expect(p.documentosJustificativos).toEqual([{ tipo: 'N380', referencia: 'FAC-2026-118' }, { tipo: 'N003', referencia: 'CAL-2026-77' }]);
    expect(p.referenciasAdicionales).toEqual([{ tipo: 'Y081' }]);
  });

  test('no se repite la factura si la agente la añadió también', () => {
    const exp = expediente({ goods: [{ ...expediente().goods[0], documentosC44: [{ tipo: 'N380', referencia: 'FAC-2026-118' }] }] });
    expect(datos(exp).envio.partidas[0].documentosJustificativos).toEqual([{ tipo: 'N380', referencia: 'FAC-2026-118' }]);
  });

  test('sin documentos no cambia nada', () => {
    expect(datos().envio.partidas[0].referenciasAdicionales).toEqual([]);
  });

  siHayXmllint('el mensaje con documentos y referencias adicionales cumple el XSD', () => {
    expect(validar(datos(conDocumentos()))).toBeNull();
  });
});

describe('H1 CAU: impuesto especial de la partida', () => {
  const cerveza = () => expediente({
    goods: [{ ...expediente().goods[0], taricCode: '2203000100', currency: 'EUR', invoiceValue: 4800, dutyRate: 0,
      impuestoEspecial: { medida: 'IA3', epigrafe: '0A3', clave: '0', tipo: 7.48, unidad: 'HLT', cantidad: 8 } }]
  });

  test('código nacional 0A30, tributo 0A3 y la cuota en la base del IVA (como liquidó la AEAT en PRE)', () => {
    const p = datos(cerveza()).envio.partidas[0];
    expect(p.codigo.adicionalesNacionales).toEqual(['0A30']);
    expect(p.tributos.map((t) => t.tipo)).toEqual(['A00', '0A3', 'B00']);
    expect(p.tributos[1].bases).toEqual([{ tipoImpositivo: 7.48, unidad: 'HLT', cantidad: 8, cuota: 59.84 }]);
    expect(p.tributos[2].bases[0]).toMatchObject({ tipoImpositivo: 21, importe: 4859.84, cuota: 1020.57 });
  });

  siHayXmllint('el mensaje con impuesto especial cumple el XSD', () => {
    expect(validar(datos(cerveza()))).toBeNull();
  });
});

describe('H1 CAU: con pago previo al levante no se declara la garantía de la agencia', () => {
  test('A con GRN configurado en Ajustes: sin garantía; R: con ella', () => {
    const tenant = { customsConfig: { medioDePago: 'A', garantiaGRN: '26ESAGL2800000054', tipoGarantia: '1' } };
    expect(datos(expediente(), { tenant }).garantias).toEqual([]);
    const conR = datos(expediente({ declaration: { ...expediente().declaration, paymentMethod: 'R' } }), { tenant });
    expect(conR.garantias).toEqual([{ tipo: '1', referencias: [{ grn: '26ESAGL2800000054' }] }]);
  });
});

describe('H1 CAU: impuesto sobre envases de plástico no reutilizables (1PL)', () => {
  test('tributo 1PL a 0,45 EUR/kg y su cuota en la base del IVA (como liquidó la AEAT en PRE)', () => {
    const exp = expediente({ goods: [{ ...expediente().goods[0], currency: 'EUR', invoiceValue: 4800, impuestoPlastico: { kg: 10 } }] });
    const p = datos(exp).envio.partidas[0];
    const pl = p.tributos.find((t) => t.tipo === '1PL');
    expect(pl.bases).toEqual([{ tipoImpositivo: 0.45, unidad: 'KGM', cantidad: 10, cuota: 4.5 }]);
    const a00 = p.tributos.find((t) => t.tipo === 'A00').bases[0];
    const b00 = p.tributos.find((t) => t.tipo === 'B00').bases[0];
    expect(b00.importe).toBeCloseTo(a00.importe + a00.cuota + 4.5, 2);
  });

  test('0 kg o sin dato: sin tributo 1PL', () => {
    const exp = expediente({ goods: [{ ...expediente().goods[0], impuestoPlastico: { kg: 0 } }] });
    expect(datos(exp).envio.partidas[0].tributos.map((t) => t.tipo)).toEqual(['A00', 'B00']);
  });

  siHayXmllint('el mensaje con 1PL cumple el XSD', () => {
    const exp = expediente({ goods: [{ ...expediente().goods[0], impuestoPlastico: { kg: 10 } }] });
    expect(validar(datos(exp))).toBeNull();
  });
});

describe('H1 CAU: plástico exento y reciclado (AEAT IMPORT_IEPNR, comprobado en PRE el 17/11/2026)', () => {
  const conPlastico = (impuestoPlastico, extra = {}) => expediente({ goods: [{ ...expediente().goods[0], currency: 'EUR', invoiceValue: 4800, impuestoPlastico, ...extra }] });
  const faltanDe = (exp) => { try { datos(exp); return []; } catch (e) { return e.details?.faltan || e.faltan || [e.message]; } };

  test('exento 1P1: código en el procedimiento adicional y 1PL con los kg y cuota cero; no suma al IVA', () => {
    const p = datos(conPlastico({ kg: 10, exencion: '1P1' })).envio.partidas[0];
    expect(p.regimen.adicionales).toContain('1P1');
    expect(p.tributos.find((t) => t.tipo === '1PL').bases[0]).toMatchObject({ cantidad: 10, tipoImpositivo: 0.45, cuota: 0 });
    const a00 = p.tributos.find((t) => t.tipo === 'A00').bases[0];
    expect(p.tributos.find((t) => t.tipo === 'B00').bases[0].importe).toBeCloseTo(a00.importe + a00.cuota, 2);
  });

  test('reciclado parcial: certificado 1135 con los kg reciclados y 1PL solo por los no reciclados', () => {
    const p = datos(conPlastico({ kg: 6, kgReciclado: 4, certificadoReciclado: 'CERT-001' })).envio.partidas[0];
    expect(p.documentosJustificativos).toContainEqual({ tipo: '1135', referencia: 'CERT-001', unidad: 'KGM', cantidad: 4 });
    expect(p.tributos.find((t) => t.tipo === '1PL').bases[0]).toMatchObject({ cantidad: 6, cuota: 2.7 });
  });

  test('todo reciclado: solo el 1135, sin tributo 1PL', () => {
    const p = datos(conPlastico({ kg: 0, kgReciclado: 10, certificadoReciclado: 'CERT-001' })).envio.partidas[0];
    expect(p.tributos.map((t) => t.tipo)).toEqual(['A00', 'B00']);
    expect(p.documentosJustificativos.map((d) => d.tipo)).toContain('1135');
  });

  test('kg reciclados sin número de certificado: pide el certificado', () => {
    expect(faltanDe(conPlastico({ kgReciclado: 4 })).join(' ')).toMatch(/certificado de plástico reciclado \(1135\)/);
  });

  test('1P4 con más de 5 kg en la declaración: la AEAT lo rechazaría, LUCI lo pide antes', () => {
    expect(faltanDe(conPlastico({ kg: 6, exencion: '1P4' })).join(' ')).toMatch(/1P4/);
    expect(faltanDe(conPlastico({ kg: 4, exencion: '1P4' }))).toEqual([]);
  });

  siHayXmllint('exento y reciclado cumplen el XSD', () => {
    expect(validar(datos(conPlastico({ kg: 6, exencion: '1P1', kgReciclado: 4, certificadoReciclado: 'CERT-001' })))).toBeNull();
  });
});


describe('H1 CAU: régimen solicitado y precedente (D.E. 1/10)', () => {
  test('lo guardado antes, solo «40», va como 40 + 00', () => {
    expect(datos().envio.partidas[0].regimen).toMatchObject({ solicitado: '40', precedente: '00', adicionales: [] });
  });

  // Con precedente la AEAT exige el documento previo (21104/21155) y LUCI lo
  // pide antes de enviar; los datos generados llevan igualmente el precedente.
  test('con precedente elegido (40.53) se declara el precedente, no 00, y se pide el documento previo', () => {
    const exp = expediente();
    exp.declaration = { ...exp.declaration, regime: '40', previousRegime: '53' };
    let error;
    try { datos(exp); } catch (e) { error = e; }
    expect(error.faltan.join(' ')).toMatch(/precedente 53/);
  });

  test('el régimen adicional elegido va en additionalProcedure', () => {
    const exp = expediente();
    exp.declaration = { ...exp.declaration, additionalProcedure: 'C08' };
    expect(datos(exp).envio.partidas[0].regimen.adicionales).toEqual(['C08']);
  });
});
describe('H1 CAU: gastos a añadir a la base del IVA (código CA)', () => {
  test('CA por partida: no cambia el valor en aduana ni el arancel y sube la base del IVA', () => {
    const base = expediente({ goods: [{ ...expediente().goods[0], currency: 'EUR', invoiceValue: 4800 }] });
    const sin = datos(base).envio.partidas[0];
    const con = datos({ ...base, costs: { ...(base.costs || {}), vatAdditions: [{ concept: 'THC', amount: 200, currency: 'EUR' }, { concept: 'T3', amount: 100, currency: 'EUR' }] } }).envio.partidas[0];
    const a00 = (p) => p.tributos.find((t) => t.tipo === 'A00').bases[0];
    const b00 = (p) => p.tributos.find((t) => t.tipo === 'B00').bases[0];
    expect(a00(con)).toEqual(a00(sin));
    expect(b00(con).importe).toBeCloseTo(b00(sin).importe + 300, 2);
    expect(con.valoracion.ajustes).toContainEqual({ codigo: 'CA', importe: 300 });
  });
});

describe('H1 CAU: regímenes que la AEAT acepta solo con datos que LUCI aún no declara (PRE 17/11/2026)', () => {
  const faltanDe = (exp) => { try { datos(exp); return []; } catch (e) { return e.faltan || [e.message]; } };

  test('adicional 9** (pendencia): avisa de la autorización C512 en vez de esperar el error 20231', () => {
    const exp = expediente();
    exp.declaration = { ...(exp.declaration || {}), additionalProcedure: '9OR' };
    expect(faltanDe(exp).join(' ')).toMatch(/C512/);
  });

  test('precedente 71: avisa del documento previo NMRN en vez de esperar el error 21155', () => {
    const exp = expediente();
    exp.declaration = { ...(exp.declaration || {}), regime: '40', previousRegime: '71' };
    expect(faltanDe(exp).join(' ')).toMatch(/precedente 71/);
  });
});

describe('H1 CAU: unidades suplementarias que exige el código (error 50928)', () => {
  test('con el código en la lista de exigidos y la cantidad en piezas, va la cantidad', () => {
    const base = expediente();
    const exp = expediente({ goods: [{ ...base.goods[0], taricCode: '8471300000', quantity: 480, unit: 'PCS', supplementaryUnits: undefined }] });
    const d = datos(exp, { unidadesExigidas: { '8471300000': { tipo: 'p/st', descripcion: 'Numero de articulos' } } });
    expect(d.envio.partidas[0].unidadesSuplementarias).toBe(480);
  });

  test('con un derecho por peso no se presenta con arancel 0 (H1-17)', () => {
    const exp = expediente();
    const codigo = String(exp.goods[0].taricCode).replace(/\D/g, '');
    const derechosNoPorcentuales = { [codigo]: { thirdCountry: 0, specific: { amount: 124.5, unit: 'EUR/100 kg' } } };
    let error;
    try { datos(exp, { derechosNoPorcentuales }); } catch (e) { error = e; }
    expect(error?.faltan?.join(' ')).toMatch(/arancel de la partida 1: .*124,5 EUR\/100 kg/);
    // Sin tipo guardado se dice una sola vez, con el derecho real.
    const sinTipo = expediente({ goods: [{ ...exp.goods[0], dutyRate: undefined }] });
    try { datos(sinTipo, { derechosNoPorcentuales }); } catch (e) { error = e; }
    expect(error.faltan.filter((f) => /arancel de la partida 1/.test(f))).toHaveLength(1);
  });

  test('si no se puede deducir, LUCI lo pide antes de enviar', () => {
    const base = expediente();
    const exp = expediente({ goods: [{ ...base.goods[0], taricCode: '8471300000', quantity: 864, unit: 'KG', supplementaryUnits: undefined }] });
    let error;
    try { datos(exp, { unidadesExigidas: { '8471300000': { tipo: 'p/st', descripcion: 'Numero de articulos' } } }); } catch (e) { error = e; }
    expect(error.faltan.join(' ')).toMatch(/unidades suplementarias de la partida 1/);
  });
});

describe('H1 CAU: destino Ceuta o Melilla (error 26501 de la AEAT, 27/12/2026)', () => {
  const deCeuta = (declaracion = {}, ubicacion = '2801AAAAAA') => {
    const base = expediente();
    return expediente({
      client: { ...base.client, address: { street: 'Calle Real, 45', city: 'Ceuta', postalCode: '51001', country: 'ES' } },
      declaration: { ...base.declaration, ...declaracion },
      transport: { ...base.transport, summaryDeclaration: { ...base.transport.summaryDeclaration, aeat: { ...base.transport.summaryDeclaration.aeat, location: ubicacion } } }
    });
  };

  test('importador de Ceuta despachando en Madrid: lo avisa antes de enviar', () => {
    expect(() => datos(deCeuta())).toThrow(/no admite Ceuta ni Melilla \(51\) si se despacha en ES002801/);
  });

  test('con otra provincia de destino indicada por la agente, sale', () => {
    expect(datos(deCeuta({ regionOfDestination: '28' })).envio.destino).toEqual({ pais: 'ES', region: '28' });
  });

  test('despachando en la aduana de Ceuta no se bloquea', () => {
    expect(datos(deCeuta({}, '5511AAAAAA')).envio.destino.region).toBe('51');
  });
});

describe('H1 CAU: regímenes 42 y 63 (entrega exenta a otro Estado miembro)', () => {
  const con42 = (datosRegimen = {}, cambios = {}, regime = '42') => {
    const base = expediente();
    return expediente({
      declaration: { ...base.declaration, regime, datosRegimen: { ivaImportador: 'ESB12345674', ivaCliente: 'FR 12 345678901', paisDestino: 'FR', regionDestino: '75', ...datosRegimen } },
      ...cambios
    });
  };
  const faltanDe = (exp) => { try { datos(exp); return []; } catch (e) { return e.faltan; } };

  test('FR1 en el envío, FR2 en la partida, destino sin provincia y sin IVA', () => {
    const { envio } = datos(con42());
    expect(envio.destino).toEqual({ pais: 'FR', region: '75' });
    expect(envio.referenciasFiscales).toEqual([{ rol: 'FR1', iva: 'ESB12345674' }]);
    expect(envio.partidas[0].referenciasFiscales).toEqual([{ rol: 'FR2', iva: 'FR12345678901' }]);
    expect(envio.partidas[0].tributos.map((t) => t.tipo)).toEqual(['A00']);
  });

  test('representante fiscal: FR3', () => {
    const { envio } = datos(con42({ ivaImportador: '', ivaRepresentanteFiscal: 'ESB12345674' }));
    expect(envio.referenciasFiscales).toEqual([{ rol: 'FR3', iva: 'ESB12345674' }]);
  });

  test('una partida con su propio cliente', () => {
    const [good] = expediente().goods;
    const { envio } = datos(con42({}, { goods: [good, { ...good, itemNumber: 2, ivaCliente: 'EL123456789' }] }));
    expect(envio.partidas.map((p) => p.referenciasFiscales[0].iva)).toEqual(['FR12345678901', 'EL123456789']);
  });

  test.each([
    [{ ivaImportador: '' }, /FR1.*FR3/],
    [{ ivaRepresentanteFiscal: 'ESB22477020' }, /un solo número de IVA español/],
    [{ ivaImportador: 'FR12345678901' }, /prefijo ES/],
    // PRE, 29/12/2026: error 14009 con el FR1 de otra persona.
    [{ ivaImportador: 'ESB22477020' }, /FR1.*no es el del importador del expediente/],
    [{ ivaCliente: '' }, /FR2.*partida 1/],
    [{ ivaCliente: 'ESB12345674' }, /no es de otro Estado miembro/],
    [{ paisDestino: 'ES' }, /otro Estado miembro/],
    // PRE, 28/12/2026: error 50585 con Francia sin región.
    [{ regionDestino: '' }, /región de destino en FR/],
    [{ paisDestino: 'DE', regionDestino: '75' }, /región de destino en DE/]
  ])('avisa con %j', (cambio, texto) => {
    expect(faltanDe(con42(cambio))).toEqual([expect.stringMatching(texto)]);
  });

  test('un 40 no lleva números de IVA aunque queden guardados', () => {
    const { envio } = datos(con42({}, {}, '40'));
    expect(envio.destino).toEqual({ pais: 'ES', region: '46' });
    expect(envio.referenciasFiscales).toEqual([]);
    expect(envio.partidas[0].tributos.map((t) => t.tipo)).toEqual(['A00', 'B00']);
  });

  siHayXmllint('el mensaje cumple el esquema oficial', () => expect(validar(datos(con42()))).toBeNull());
});
