/**
 * Hallazgos de la revisión en pantalla de dic/2026: el H1 se daba por completo
 * con datos que la AEAT rechaza o que cambian la liquidación.
 */
const { expeditionToH1CauData } = require('../../../src/services/aeat/h1CauData');
const { avisosDelH1 } = require('../../../src/services/aeat/h1CauReglas');

const AGENTE = { eori: 'ESB22477020', companyName: 'Agencia SL', contact: { name: 'Ana Ruiz', phone: '+34 910000000', email: 'aduanas@agencia.es' } };
const PARTIDA = {
  itemNumber: 1, description: 'Ropa de cama de punto', taricCode: '6302100000', originCountry: 'CN', grossWeight: 995, netWeight: 900,
  invoiceValue: 10000, currency: 'EUR', dutyRate: 12, vatRate: 21, packages: { quantity: 90, type: 'CT' }
};
const PREFERENCIAL = { ...PARTIDA, originCountry: 'VN', dutyRate: 0, aeatTariff: { medidaArancel: '142-PREF', dutyRate: 0 } };

function expediente(cambios = {}) {
  const base = {
    expeditionId: 'EXP-1', transportMode: 'maritime',
    client: { companyName: 'Importadora SL', eori: 'ESB12345674', address: { city: 'Valencia', postalCode: '46001', country: 'ES' } },
    exporter: { companyName: 'Textiles Ltd', address: '1 Road', city: 'Shanghai', postalCode: '200000', country: 'CN' },
    representative: { representationType: 'indirect' }, incoterm: { code: 'CIF', place: 'Valencia' },
    transport: {
      vehicleId: 'MSC AURORA', vehicleNationality: 'PA', documentType: 'BL', documentNumber: 'DOC1',
      summaryDeclaration: { item: '1', aeat: { mrn: '26ES00280180000014', location: '2801AAAAAA' } }
    },
    declaration: { lrn: '26ESB28D4A2FC2874376', regime: '40', preference: '100', invoiceNumber: 'FAC-1' }, goods: [PARTIDA]
  };
  return { ...base, ...cambios, declaration: { ...base.declaration, ...cambios.declaration }, transport: { ...base.transport, ...cambios.transport } };
}
const datos = (exp) => expeditionToH1CauData(exp, {
  declarante: { ...AGENTE, representationType: exp.representative.representationType }, cambio: { divisa: 'EUR', tipo: 1 }, mensajeId: 'LUCI-1'
});
function faltan(cambios) {
  try { datos(expediente(cambios)); return []; } catch (e) { if (!e.faltan) throw e; return e.faltan; }
}

describe('tipo de arancel sin calcular (H1-01, H1-03, H1-13, H1-43)', () => {
  test('sin tipo no se declara un 0 %: se pide', () => {
    expect(faltan({ goods: [{ ...PARTIDA, dutyRate: undefined }] })).toEqual([expect.stringContaining('tipo de arancel de la partida 1')]);
  });
  test('un 0 % puesto a propósito vale', () => expect(faltan({ goods: [{ ...PARTIDA, dutyRate: 0 }] })).toEqual([]));
});

describe('documento de transporte por carretera, avión y ferrocarril (H1-04, H1-22, H1-27)', () => {
  test.each([['road', 'CMR (N730)'], ['air', 'AWB (N740)'], ['rail', 'CIM (N720)'], ['maritime', 'BL (N705)']])('%s sin tipo de documento: se propone %s y no se declara', (transportMode, propuesto) => {
    const pedido = faltan({ transportMode, transport: { documentType: undefined } });
    expect(pedido).toEqual([expect.stringContaining('tipo del documento de transporte')]);
    expect(pedido[0]).toContain(propuesto);
  });
  test('con el tipo confirmado y sin número, solo se pide el número', () => {
    expect(faltan({ transport: { documentNumber: '' } })).toEqual(['número del documento de transporte']);
  });
  test('si el expediente dice el tipo, manda', () => {
    expect(datos(expediente({ transportMode: 'road', transport: { documentType: 'BL' } })).envio.expedicion.documentosTransporte[0].tipo).toBe('N705');
  });
  test('la ubicación de diez caracteres escrita en el expediente se completa con ES00', () => {
    const d = datos(expediente({ declaration: { goodsLocation: '4601abcdef' } }));
    expect(d.envio.expedicion.ubicacion.autorizacion).toBe('ES004601ABCDEF');
  });
});

describe('preferencia (H1-12)', () => {
  test('tipo preferencial con preferencia 100: se pide el código', () => {
    expect(faltan({ goods: [PREFERENCIAL] })).toEqual([expect.stringContaining('código de preferencia de la partida 1')]);
  });
  test('en un envío mixto la partida del arancel general va con 100', () => {
    const general = { ...PARTIDA, aeatTariff: { medidaArancel: '103-DTP', dutyRate: 12 } };
    const d = datos(expediente({ declaration: { preference: '300' }, goods: [PREFERENCIAL, general] }));
    expect(d.envio.partidas.map((p) => p.preferencia)).toEqual(['300', '100']);
  });
  test('sin prueba de origen en la casilla 44 avisa; con ella, no', () => {
    const codigos = (good) => avisosDelH1(expediente({ declaration: { preference: '300' }, goods: [good] })).map((a) => a.codigo);
    expect(codigos(PREFERENCIAL)).toEqual(['SIN_PRUEBA_DE_ORIGEN']);
    expect(codigos({ ...PREFERENCIAL, documentosC44: [{ tipo: 'N954', referencia: 'A1' }] })).toEqual([]);
  });
});

describe('importador no establecido en la Unión (H1-19)', () => {
  const client = { companyName: 'Fromage SA', eori: 'ESN1234567A', address: { city: 'Gruyères', postalCode: '1663', country: 'CH' } };
  test('representación directa: se pide la indirecta', () => {
    expect(faltan({ client, representative: { representationType: 'direct' }, declaration: { regionOfDestination: '28' } }))
      .toEqual([expect.stringContaining('artículo 170.2')]);
  });
  test('indirecta con la provincia indicada: completo', () => {
    expect(datos(expediente({ client, declaration: { regionOfDestination: '28' } })).envio.destino).toEqual({ pais: 'ES', region: '28' });
  });
  test('sin provincia, se pide', () => expect(faltan({ client })).toEqual([expect.stringContaining('provincia de destino')]));
});

describe('régimen y regímenes adicionales (H1-07, H1-09)', () => {
  test('44 sin autorización de destino final: se pide; con la nacional, vale', () => {
    const declaration = { regime: '44' };
    expect(faltan({ declaration })).toEqual([expect.stringContaining('autorización de destino final de la partida 1')]);
    expect(faltan({ declaration, goods: [{ ...PARTIDA, documentosC44: [{ tipo: '1501', referencia: 'AUT-1' }] }] })).toEqual([]);
  });
  test('F15 exige una declaración CO, que LUCI no presenta', () => {
    expect(faltan({ declaration: { additionalProcedure: 'F15' } })).toEqual([expect.stringContaining('tipo CO')]);
  });
  test('F16 exige preferencia 4xx y país de la unión aduanera', () => {
    expect(faltan({ declaration: { additionalProcedure: 'F16' } })).toEqual([expect.stringContaining('empiece por 4'), expect.stringContaining('Turquía')]);
    const exporter = { companyName: 'X', address: 'Y', city: 'Izmir', postalCode: '35000', country: 'TR' };
    expect(faltan({ exporter, declaration: { additionalProcedure: 'F16', preference: '400' } })).toEqual([]);
  });
});

describe('partidas (H1-21, H1-41)', () => {
  test('una partida con su propia factura no declara además la del expediente', () => {
    const propia = { ...PARTIDA, documentosC44: [{ tipo: 'N380', referencia: 'FAC-2' }] };
    const d = datos(expediente({ goods: [PARTIDA, propia] }));
    expect(d.envio.partidas.map((p) => p.documentosJustificativos)).toEqual([[{ tipo: 'N380', referencia: 'FAC-1' }], [{ tipo: 'N380', referencia: 'FAC-2' }]]);
  });
  test('más de 512 caracteres de descripción: se avisa antes de enviar', () => {
    expect(faltan({ goods: [{ ...PARTIDA, description: 'a'.repeat(600) }] })).toEqual([expect.stringContaining('512 caracteres')]);
  });
});

test('sin medio de transporte avisa, sin bloquear (H1-29, H1-43)', () => {
  expect(avisosDelH1(expediente()).map((a) => a.codigo)).toEqual([]);
  expect(avisosDelH1(expediente({ transport: { vehicleId: '' } })).map((a) => a.codigo)).toEqual(['SIN_MEDIO_DE_TRANSPORTE']);
  expect(faltan({ transport: { vehicleId: '' } })).toEqual([]);
});

test('unidades suplementarias que exige la AEAT (medida 109): se piden aunque el catálogo no lo diga (H1-04, H1-39)', () => {
  const con = (extra) => ({ goods: [{ ...PARTIDA, aeatTariff: { codigoConUnidadSuplementaria: '6302100000' }, ...extra }] });
  expect(faltan(con({}))).toEqual([expect.stringContaining('unidades suplementarias de la partida 1')]);
  expect(faltan(con({ supplementaryUnits: 25 }))).toEqual([]);
  expect(faltan(con({ taricCode: '6302210089' }))).toEqual([]);
});
