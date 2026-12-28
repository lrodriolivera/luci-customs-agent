/**
 * aesData: del expediente a los datos del CC515C (AES).
 *
 * Reglas de la guía de la AEAT «Servicios Web de Exportación AES» V1.25:
 * autodespacho/directa/indirecta (p. 46 y 76-79), messageSender = NIF del
 * firmante (p. 69), PhaseID solo en pruebas (§25.5). Sin valores inventados:
 * lo que falta vuelve en un 422 con la lista y dónde se completa.
 */
const { expeditionToAesData } = require('../../../src/services/aeat/aesData');
const { buildAESExportXML } = require('../../../src/services/aeat/aesXmlBuilder');
const { ErrorValidacion } = require('../../../src/services/forms/identificadorAduanero');
const { TENANT_AGENTE, expedienteAes } = require('../../fixtures/aeat-aes/expedienteAes');

const bloque = (xml, tag) => {
  const i = xml.indexOf(`<ent:${tag}>`);
  return i < 0 ? '' : xml.slice(i, xml.indexOf(`</ent:${tag}>`, i));
};

function faltanDe(expedition, opciones = { tenant: TENANT_AGENTE }) {
  try {
    expeditionToAesData(expedition, opciones);
  } catch (e) {
    expect(e).toBeInstanceOf(ErrorValidacion);
    expect(e.status).toBe(422);
    expect(e.code).toBe('DATOS_AES_FALTANTES');
    return e.faltan;
  }
  throw new Error('no lanzó');
}

describe('forma de representación: Declarant, Representative y status', () => {
  test('directa: Declarant = exportador sin contacto; Representative = agente con status 2 y contacto', () => {
    const datos = expeditionToAesData(expedienteAes(), { tenant: TENANT_AGENTE });
    expect(datos.formaRepresentacion).toBe('2');
    const xml = buildAESExportXML(datos);
    const decl = bloque(xml, 'Declarant');
    expect(decl).toContain('<ent:identificationNumber>ES89890010F</ent:identificationNumber>');
    expect(decl).not.toContain('<ent:ContactPerson>');
    const rep = bloque(xml, 'Representative');
    expect(rep).toContain('<ent:identificationNumber>ESB22477020</ent:identificationNumber>');
    expect(rep).toContain('<ent:status>2</ent:status>');
    expect(rep).toContain('<ent:eMailAddress>despacho@strixai.ai</ent:eMailAddress>');
    expect(bloque(xml, 'Exporter')).toContain('ES89890010F');
  });

  test('indirecta: Declarant = agente con contacto y sin Representative', () => {
    const datos = expeditionToAesData(expedienteAes({ representative: { representationType: 'indirect' } }), { tenant: TENANT_AGENTE });
    expect(datos.formaRepresentacion).toBe('3');
    const xml = buildAESExportXML(datos);
    const decl = bloque(xml, 'Declarant');
    expect(decl).toContain('<ent:identificationNumber>ESB22477020</ent:identificationNumber>');
    expect(decl).toContain('<ent:name>Despacho STRIX</ent:name>');
    expect(xml).not.toContain('<ent:Representative>');
  });

  test('sin tipo elegido se declara indirecta (valor por defecto del tenant)', () => {
    const datos = expeditionToAesData(expedienteAes({ representative: undefined }), { tenant: TENANT_AGENTE });
    expect(datos.formaRepresentacion).toBe('3');
    expect(datos.representative).toBeNull();
  });

  test('autodespacho: exportador = tenant; Declarant = Exporter con contacto y sin Representative', () => {
    const client = { ...expedienteAes().client, eori: 'ESB22477020', nif: 'B22477020' };
    const datos = expeditionToAesData(expedienteAes({ client }), { tenant: TENANT_AGENTE });
    expect(datos.formaRepresentacion).toBe('1');
    const xml = buildAESExportXML(datos);
    expect(bloque(xml, 'Declarant')).toContain('<ent:identificationNumber>ESB22477020</ent:identificationNumber>');
    expect(bloque(xml, 'Declarant')).toContain('<ent:ContactPerson>');
    expect(bloque(xml, 'Exporter')).toContain('ESB22477020');
    expect(xml).not.toContain('<ent:Representative>');
  });

  test('tenant exportador sin EORI de cliente: autodespacho con el EORI del tenant', () => {
    const tenant = { ...TENANT_AGENTE, businessInfo: { type: 'exporter', eori: 'ESB22477020' } };
    const datos = expeditionToAesData(expedienteAes({ client: { companyName: 'X', address: expedienteAes().client.address } }), { tenant });
    expect(datos.exporterEORI).toBe('ESB22477020');
    expect(datos.formaRepresentacion).toBe('1');
  });

  test('el contacto del representante del expediente (con su EORI) prevalece sobre el de la agencia', () => {
    const representative = { eori: 'ESB22477020', companyName: 'STRIX AI SL', representationType: 'indirect', contact: { name: 'Ana', phone: '600000000', email: 'ana@x.es' } };
    const datos = expeditionToAesData(expedienteAes({ representative }), { tenant: TENANT_AGENTE });
    expect(datos.declarantContact).toEqual({ name: 'Ana', phone: '600000000', email: 'ana@x.es' });
  });
});

describe('messageSender = NIF del firmante (sin ES)', () => {
  test.each([['directa', 'direct'], ['indirecta', 'indirect']])('%s: el NIF del tenant', (_n, tipo) => {
    const datos = expeditionToAesData(expedienteAes({ representative: { representationType: tipo } }), { tenant: TENANT_AGENTE });
    expect(datos.messageSender).toBe('B22477020');
    expect(buildAESExportXML(datos)).toContain('<ent:messageSender>B22477020</ent:messageSender>');
  });

  test('nunca el EORI del exportador cliente', () => {
    const xml = buildAESExportXML(expeditionToAesData(expedienteAes(), { tenant: TENANT_AGENTE }));
    expect(xml).not.toContain('<ent:messageSender>ES89890010F</ent:messageSender>');
    expect(xml).not.toContain('<ent:messageSender>89890010F</ent:messageSender>');
  });

  test('tenant con EORI de otro país: falta el NIF del firmante', () => {
    const tenant = { ...TENANT_AGENTE, businessInfo: { type: 'customs_agent', eori: 'FR12345678901' } };
    expect(faltanDe(expedienteAes(), { tenant }).join(' ')).toMatch(/NIF español del firmante/);
  });
});

describe('PhaseID y valores de pruebas solo en PRE', () => {
  test('PRE: PhaseID="AES1.1" y ubicación de pruebas 2801AAAAAC para ES002801', () => {
    const datos = expeditionToAesData(expedienteAes(), { tenant: TENANT_AGENTE, isPRE: true });
    const xml = buildAESExportXML(datos);
    expect(xml).toContain('<ent:CC515C PhaseID="AES1.1">');
    expect(datos.locationAuthorisationNumber).toBe('2801AAAAAC');
  });

  test('producción: sin PhaseID y sin ubicación por defecto (422)', () => {
    expect(faltanDe(expedienteAes(), { tenant: TENANT_AGENTE, isPRE: false }).join(' ')).toMatch(/ubicación de las mercancías/);
    const decl = { ...expedienteAes().declaration, goodsLocation: '2801XYZ123' };
    const xml = buildAESExportXML(expeditionToAesData(expedienteAes({ declaration: decl }), { tenant: TENANT_AGENTE, isPRE: false }));
    expect(xml).toContain('<ent:CC515C>');
    expect(xml).not.toContain('PhaseID');
    expect(xml).toContain('<ent:authorisationNumber>2801XYZ123</ent:authorisationNumber>');
  });

  test('la ubicación por defecto de PRE no se aplica a otra aduana', () => {
    const decl = { ...expedienteAes().declaration, customsOffice: 'ES004601', officeOfExit: 'ES004601' };
    expect(faltanDe(expedienteAes({ declaration: decl })).join(' ')).toMatch(/ubicación de las mercancías/);
  });

  test('una ubicación de otra aduana se rechaza (4 primeros = 4 últimos de la aduana)', () => {
    const decl = { ...expedienteAes().declaration, goodsLocation: 'ES004601AAAAAC' };
    expect(faltanDe(expedienteAes({ declaration: decl })).join(' ')).toMatch(/no pertenece a la aduana de exportación ES002801/);
  });
});

describe('destinatario', () => {
  test('sin EORI: nombre y dirección, sin identificationNumber vacío', () => {
    const xml = buildAESExportXML(expeditionToAesData(expedienteAes(), { tenant: TENANT_AGENTE }));
    const c = bloque(xml, 'Consignee');
    expect(c).not.toContain('<ent:identificationNumber>');
    expect(c).toContain('<ent:name>US Corp</ent:name>');
    expect(c).toContain('<ent:postcode>10001</ent:postcode>');
  });

  test('con EORI: solo el identificador', () => {
    const consignee = { eori: 'ES89890010F', address: { country: 'US' } };
    const c = bloque(buildAESExportXML(expeditionToAesData(expedienteAes({ consignee }), { tenant: TENANT_AGENTE })), 'Consignee');
    expect(c).toContain('<ent:identificationNumber>ES89890010F</ent:identificationNumber>');
    expect(c).not.toContain('<ent:Address>');
  });

  test('país sin código postal (CL505): no se exige ni se emite', () => {
    const consignee = { companyName: 'HK Ltd', address: { street: '1 Queen Rd', city: 'Hong Kong', country: 'HK' } };
    const c = bloque(buildAESExportXML(expeditionToAesData(expedienteAes({ consignee }), { tenant: TENANT_AGENTE })), 'Consignee');
    expect(c).not.toContain('<ent:postcode>');
  });
});

describe('sin valores ficticios: 422 con la lista de lo que falta y dónde', () => {
  test('expediente vacío de datos de envío: lista completa', () => {
    const faltan = faltanDe(expedienteAes({
      declaration: { type: 'AES' }, consignee: {}, incoterm: {}, invoiceNumber: '', transport: {},
      client: { companyName: 'Exp', eori: 'ES89890010F' },
      goods: [{ description: 'X', taricCode: '6302100000', invoiceValue: 10 }]
    }), { tenant: TENANT_AGENTE, isPRE: false });
    const todo = faltan.join(' | ');
    for (const patron of [
      /aduana de exportación \(expediente › declaración AES\)/,
      /aduana de salida \(expediente › declaración AES\)/,
      /ubicación de las mercancías/,
      /país de destino \(expediente › destinatario\)/,
      /nombre del destinatario/,
      /incoterm \(expediente › incoterm\)/,
      /lugar convenido del incoterm/,
      /identificación del medio de transporte/,
      /nacionalidad del medio de transporte/,
      /documento de transporte \(tipo y número\) \(expediente › transporte\)/,
      /número de la factura comercial/,
      /peso bruto \(expediente › mercancías, partida 1\)/,
      /peso neto/,
      /número de bultos/,
      /provincia de expedición: código postal español del exportador \(ficha del cliente\)/
    ]) expect(todo).toMatch(patron);
  });

  test('sin contacto en la agencia ni en el expediente: falta el contacto', () => {
    const tenant = { ...TENANT_AGENTE, primaryContact: undefined };
    expect(faltanDe(expedienteAes(), { tenant }).join(' ')).toMatch(/teléfono de la persona de contacto del representante \(Ajustes › Empresa/);
  });

  test('sin país de origen no se inventa ES (es opcional); la provincia sale del código postal', () => {
    const goods = [{ ...expedienteAes().goods[0], originCountry: undefined }];
    const xml = buildAESExportXML(expeditionToAesData(expedienteAes({ goods }), { tenant: TENANT_AGENTE }));
    const origen = bloque(xml, 'Origin');
    expect(origen).not.toContain('<ent:countryOfOrigin>');
    expect(origen).toContain('<ent:regionOfDispatch>28</ent:regionOfDispatch>');
  });

  test('aduana de salida distinta: salida indirecta con medio de salida y modo interior', () => {
    const decl = { ...expedienteAes().declaration, officeOfExit: 'ES004601' };
    const datos = expeditionToAesData(expedienteAes({ declaration: decl }), { tenant: TENANT_AGENTE });
    expect(datos.directExport).toBe(false);
    const xml = buildAESExportXML(datos);
    expect(xml).toContain('<ent:inlandModeOfTransport>3</ent:inlandModeOfTransport>');
    expect(bloque(xml, 'DepartureTransportMeans')).toContain('<ent:identificationNumber>1234ABC</ent:identificationNumber>');
  });

  test('aduana de salida igual: salida directa sin medio de salida', () => {
    const xml = buildAESExportXML(expeditionToAesData(expedienteAes(), { tenant: TENANT_AGENTE }));
    expect(xml).not.toContain('<ent:DepartureTransportMeans>');
    expect(xml).not.toContain('<ent:inlandModeOfTransport>');
    expect(bloque(xml, 'ActiveBorderTransportMeans')).toContain('<ent:nationality>ES</ent:nationality>');
  });

  test('incoterm en destino: el país del lugar convenido es el de destino', () => {
    const datos = expeditionToAesData(expedienteAes({ incoterm: { code: 'dap', place: 'New York' } }), { tenant: TENANT_AGENTE });
    expect(datos.incotermCode).toBe('DAP');
    expect(datos.incotermCountry).toBe('US');
  });

  test('tipo de bulto de tres letras del alta se traduce (CTN -> CT)', () => {
    const goods = [{ ...expedienteAes().goods[0], packages: { quantity: 3, type: 'CTN' } }];
    const xml = buildAESExportXML(expeditionToAesData(expedienteAes({ goods }), { tenant: TENANT_AGENTE }));
    expect(xml).toContain('<ent:typeOfPackages>CT</ent:typeOfPackages>');
  });

  test('factura en USD: divisa USD, total en USD y valor estadístico en euros obligatorio', () => {
    const goods = [{ ...expedienteAes().goods[0], currency: 'USD', invoiceValue: 1100 }];
    expect(faltanDe(expedienteAes({ goods })).join(' ')).toMatch(/valor estadístico en euros \(la factura va en USD\)/);
    const conEstadistico = [{ ...goods[0], statisticalValue: 1000 }];
    const xml = buildAESExportXML(expeditionToAesData(expedienteAes({ goods: conEstadistico }), { tenant: TENANT_AGENTE }));
    expect(xml).toContain('<ent:invoiceCurrency>USD</ent:invoiceCurrency>');
    expect(xml).toContain('<ent:totalAmountInvoiced>1100.00</ent:totalAmountInvoiced>');
    expect(xml).toContain('<ent:statisticalValue>1000.00</ent:statisticalValue>');
  });

  test('partidas en divisas distintas: 422', () => {
    const g = expedienteAes().goods[0];
    const goods = [{ ...g, currency: 'USD', statisticalValue: 900 }, { ...g, currency: 'EUR' }];
    expect(faltanDe(expedienteAes({ goods })).join(' ')).toMatch(/una sola divisa de factura \(hay USD, EUR\)/);
  });

  test('modo de transporte sin tipo de medio conocido (correo con medio): pide el tipo, no inventa 30', () => {
    const faltan = faltanDe(expedienteAes({ transportMode: 'postal' }));
    expect(faltan.join(' ')).toMatch(/tipo de identificación del medio de transporte para el modo 5/);
  });

  test('sin EORI del exportador: 422 del cliente (antes de la lista)', () => {
    expect(() => expeditionToAesData(expedienteAes({ client: { companyName: 'X' } }), { tenant: TENANT_AGENTE }))
      .toThrow(/Falta el EORI del cliente/);
  });
});

describe('contenedores, precintos, transporte interior, ruta y seguridad (guía V1.26)', () => {
  const xmlDe = (cambios, opciones = {}) => buildAESExportXML(expeditionToAesData(expedienteAes(cambios), { tenant: TENANT_AGENTE, ...opciones }));
  const transporte = (extra) => ({ ...expedienteAes().transport, ...extra });
  const declaracion = (aes, extra = {}) => ({ ...expedienteAes().declaration, ...extra, aes });
  const dosPartidas = () => [expedienteAes().goods[0], { ...expedienteAes().goods[0], itemNumber: 2 }];

  test('sin contenedor: containerIndicator 0 y sin TransportEquipment', () => {
    const xml = xmlDe({});
    expect(xml).toContain('<ent:containerIndicator>0</ent:containerIndicator>');
    expect(xml).not.toContain('TransportEquipment');
  });

  test('contenedor con dos precintos: containerIndicator 1 y los dos precintos', () => {
    const xml = xmlDe({ transport: transporte({ containers: [{ number: 'mscu 123456-5', sealNumber: 'ES001234, ES001235' }] }) });
    expect(xml).toContain('<ent:containerIndicator>1</ent:containerIndicator>');
    const equipo = bloque(xml, 'TransportEquipment');
    expect(equipo).toContain('<ent:containerIdentificationNumber>MSCU1234565</ent:containerIdentificationNumber>');
    expect(equipo).toContain('<ent:numberOfSeals>2</ent:numberOfSeals>');
    expect(equipo).toContain('<ent:identifier>ES001234</ent:identifier>');
    expect(equipo).toContain('<ent:identifier>ES001235</ent:identifier>');
  });

  test('varios contenedores y varias partidas: pide qué partidas van en cada uno', () => {
    const containers = [{ number: 'MSCU1234565' }, { number: 'TGHU8842210' }];
    expect(faltanDe(expedienteAes({ goods: dosPartidas(), transport: transporte({ containers }) })).join(' '))
      .toMatch(/qué partidas van en el contenedor MSCU1234565.*TGHU8842210/);
    const asignados = [{ number: 'MSCU1234565', goodsItems: [1] }, { number: 'TGHU8842210', goodsItems: [2] }];
    expect(xmlDe({ goods: dosPartidas(), transport: transporte({ containers: asignados }) }))
      .toContain('<ent:declarationGoodsItemNumber>2</ent:declarationGoodsItemNumber>');
  });

  test('contenedor completo (FCL) sin número: falta', () => {
    expect(faltanDe(expedienteAes({ transport: transporte({ loadType: 'FCL' }) })).join(' ')).toMatch(/número del contenedor/);
  });

  test('salida indirecta por mar: no copia el buque como transporte interior, lo pide', () => {
    const cambios = { transportMode: 'maritime', transport: transporte({ vehicleId: 'MSC ANNA', vehicleNationality: 'PA' }) };
    const faltan = faltanDe(expedienteAes({ ...cambios, declaration: declaracion(undefined, { officeOfExit: 'ES004601' }) })).join(' ');
    expect(faltan).toMatch(/modo de transporte interior/);
    const xml = xmlDe({
      ...cambios,
      declaration: declaracion({ inlandTransportMode: '3', inlandVehicleId: '1234bcd', inlandVehicleNationality: 'es' }, { officeOfExit: 'ES004601' })
    });
    expect(xml).toContain('<ent:inlandModeOfTransport>3</ent:inlandModeOfTransport>');
    expect(xml).toContain('<ent:modeOfTransportAtTheBorder>1</ent:modeOfTransportAtTheBorder>');
    expect(bloque(xml, 'DepartureTransportMeans')).toMatch(/>30<[\s\S]*>1234BCD<[\s\S]*>ES</);
    expect(bloque(xml, 'ActiveBorderTransportMeans')).toMatch(/>11<[\s\S]*>MSC ANNA<[\s\S]*>PA</);
  });

  test('escalas: los países de la ruta van en su orden; sin el destino, falta', () => {
    const xml = xmlDe({ declaration: declaracion({ routingCountries: ['ES', 'MA', 'US'] }) });
    expect([...xml.matchAll(/<ent:CountryOfRoutingOfConsignment>[\s\S]*?<ent:country>(..)</g)].map((m) => m[1])).toEqual(['ES', 'MA', 'US']);
    expect(faltanDe(expedienteAes({ declaration: declaracion({ routingCountries: ['ES', 'MA'] }) })).join(' ')).toMatch(/falta el de destino, US/);
  });

  test('transportista y expedidor por su EORI; el transportista no puede ser el declarante', () => {
    const xml = xmlDe({ declaration: declaracion({ carrierEori: 'NL123456789', consignorEori: 'ESB12345674' }) });
    expect(bloque(xml, 'Carrier')).toContain('NL123456789');
    expect(bloque(xml, 'Consignor')).toContain('ESB12345674');
    expect(faltanDe(expedienteAes({ declaration: declaracion({ carrierEori: 'ES89890010F' }) })).join(' ')).toMatch(/no puede ser el mismo que el declarante/);
  });

  test('factura en divisa: valor estadístico en euros con el tipo oficial', () => {
    const goods = [{ ...expedienteAes().goods[0], currency: 'CAD' }];
    const datos = expeditionToAesData(expedienteAes({ goods }), { tenant: TENANT_AGENTE, cambio: { divisa: 'CAD', tipo: 1.6 } });
    expect(datos.goodsItems[0]).toMatchObject({ value: 1000, statisticalValue: 625 });
  });

  test('descripción de más de 512 caracteres: se pide acortarla, no se recorta en silencio', () => {
    const goods = [{ ...expedienteAes().goods[0], description: 'x'.repeat(513) }];
    expect(faltanDe(expedienteAes({ goods })).join(' ')).toMatch(/512 caracteres como máximo \(tiene 513\)/);
  });
});

describe('exportador particular, sin EORI (AES-10; guía AES V1.26, pp. 76-78 y 90)', () => {
  const base = expedienteAes();
  const particular = (nif, autorizacionDespacho = 'OSRE') => expedienteAes({
    client: { ...base.client, nif, eori: undefined },
    representative: { representationType: 'direct' },
    declaration: { ...base.declaration, aes: { ...base.declaration.aes, exportadorParticular: true, naturalezaTransaccion: '99', autorizacionDespacho } }
  });

  test('con representante lleva la autorización por operación, documento 1005 (error 1302 de la AEAT)', () => {
    const xml = buildAESExportXML(expeditionToAesData(particular('89890001K'), { tenant: TENANT_AGENTE }));
    expect(xml).toMatch(/<ent:type>1005<\/ent:type>\s*<ent:referenceNumber>OSRE</);
    expect(faltanDe(particular('89890001K', '')).join()).toMatch(/autorización de despacho por operación/);
  });

  test('declara su NIF o NIE, la clave I1033 en la cabecera y la naturaleza 99', () => {
    ['89890001K', 'X1234567L'].forEach((nif) => {
      const xml = buildAESExportXML(expeditionToAesData(particular(nif), { tenant: TENANT_AGENTE }));
      expect(bloque(xml, 'Exporter')).toContain(`<ent:identificationNumber>ES${nif}</ent:identificationNumber>`);
      expect(bloque(xml, 'Exporter')).not.toContain('<ent:Address>');
      expect(bloque(xml, 'AdditionalInformation')).toContain('<ent:code>I1033</ent:code>');
      expect(xml).toContain('<ent:natureOfTransaction>99</ent:natureOfTransaction>');
    });
  });

  test('una sociedad o un pasaporte no pasan por particular', () => {
    ['A50123892', 'AB1234567'].forEach((nif) => {
      expect(faltanDe(particular(nif)).join()).toMatch(/persona física del exportador: una empresa necesita EORI/);
    });
  });

  test('sin marcar la casilla no hay clave y la naturaleza sigue siendo 11', () => {
    const xml = buildAESExportXML(expeditionToAesData(expedienteAes(), { tenant: TENANT_AGENTE }));
    expect(xml).not.toContain('AdditionalInformation');
    expect(xml).toContain('<ent:natureOfTransaction>11</ent:natureOfTransaction>');
  });
});
