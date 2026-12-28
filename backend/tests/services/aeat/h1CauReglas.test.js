/**
 * Hallazgos de la revisión en pantalla de dic/2026: el H1 se daba por completo
 * con datos que la AEAT rechaza o que cambian la liquidación.
 */
const { expeditionToH1CauData, avisoUbicacionDistinta } = require('../../../src/services/aeat/h1CauData');
const { avisosDelH1 } = require('../../../src/services/aeat/h1CauReglas');

const AGENTE = { eori: 'ESB22477020', companyName: 'Agencia SL', contact: { name: 'Ana Ruiz', phone: '+34 910000000', email: 'aduanas@agencia.es' } };
const PARTIDA = {
  itemNumber: 1, description: 'Ropa de cama de punto', taricCode: '6302100000', originCountry: 'CN', grossWeight: 995, netWeight: 900,
  invoiceValue: 10000, currency: 'EUR', dutyRate: 12, vatRate: 21, packages: { quantity: 90, type: 'CT' }
};
const CONTINGENTE = { numeroOrden: '099801', medida: '122', porcentaje: 0, preferencia: '120', certificados: [], saldo: null };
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

describe('preferencia del SPG (2xx) coherente con el origen y la medida (H1-12)', () => {
  const SPGL = 'SPGL SPG - Régimen general';
  const partida = (originCountry, aeatTariff) => ({ ...PARTIDA, originCountry, dutyRate: 0, aeatTariff: aeatTariff && { medidaArancel: '142-PREF', dutyRate: 0, ...aeatTariff } });
  const conPreferencia = (preference, good) => faltan({ declaration: { preference }, goods: [good] });

  test('Egipto no es del SPG: 220 y 200 se rechazan, con o sin medida aplicada; 300 vale', () => {
    expect(conPreferencia('220', partida('EG', {}))).toEqual([expect.stringMatching(/preferencia 220 es la de un contingente/), expect.stringMatching(/220 es del Sistema de Preferencias Generalizadas.*EG no es país beneficiario/)]);
    expect(conPreferencia('200', partida('EG'))).toEqual([expect.stringContaining('EG no es país beneficiario')]);
    expect(conPreferencia('300', partida('EG', {}))).toEqual([]);
  });
  test('beneficiario con la medida del SPG: 200 vale y 300 no', () => {
    expect(conPreferencia('200', partida('IN', { grupoMedida: SPGL }))).toEqual([]);
    expect(conPreferencia('300', partida('IN', { grupoMedida: SPGL }))).toEqual([expect.stringContaining('debe empezar por 2')]);
  });
  test('beneficiario con el tipo de un acuerdo: 200 no vale', () => {
    expect(conPreferencia('200', partida('BD', {}))).toEqual([expect.stringContaining('es el de un acuerdo con BD')]);
  });

  const codigos = (preference, good) => avisosDelH1(expediente({ declaration: { preference }, goods: [{ ...good, documentosC44: [{ tipo: 'N954', referencia: 'A1' }] }] })).map((a) => a.codigo);
  test('avisa si el código es de contingente y la medida no, o al revés', () => {
    expect(codigos('320', partida('EG', {}))).toEqual(['CONTINGENTE_INCOHERENTE']);
    expect(codigos('300', partida('EG', { medidaArancel: '143-PRFQ' }))).toEqual(['CONTINGENTE_INCOHERENTE']);
    expect(codigos('320', partida('EG', { medidaArancel: '143-PRFQ' }))).toEqual([]);
  });
  test('sin medida de la AEAT aplicada avisa de que no se ha podido comprobar', () => {
    expect(codigos('300', partida('EG'))).toEqual(['PREFERENCIA_SIN_CONTRASTAR']);
    expect(codigos('100', partida('EG'))).toEqual([]);
  });
});

describe('número del conocimiento distinto del adjunto (H1-40)', () => {
  const leido = (transporte, extra = {}) => ({ type: 'bill_of_lading', extractedData: { transporte }, ...extra });
  const codigos = (documentNumber, documents) => avisosDelH1({ ...expediente({ transport: { documentNumber } }), documents }).map((a) => a.codigo);
  const BL = leido({ numeroDocumento: 'MSCU20262429328', documentoHijo: 'HBL-77' });

  test.each(['MSCU20262429999', 'XX'])('«%s» avisa y no bloquea', (numero) => {
    expect(codigos(numero, [BL])).toEqual(['DOCUMENTO_DE_TRANSPORTE_DISTINTO']);
    expect(faltan({ transport: { documentNumber: numero }, documents: [BL] })).toEqual([]);
  });
  test('sin aviso si coincide (con espacios o guiones), si es el hijo, o si no hay nada leído', () => {
    expect(codigos('mscu 2026-2429328', [BL])).toEqual([]);
    expect(codigos('HBL77', [BL])).toEqual([]);
    expect(codigos('XX', [])).toEqual([]);
    expect(codigos('XX', [leido({ numeroDocumento: null }), { type: 'commercial_invoice', extractedData: { transporte: { numeroDocumento: 'Z' } } }])).toEqual([]);
  });
});

test('ubicación distinta de la de la sumaria: avisa (H1-10)', () => {
  expect(avisoUbicacionDistinta(expediente({ declaration: { goodsLocation: '4611ZZZZZZ' } })))
    .toMatchObject({ codigo: 'UBICACION_DISTINTA_DE_LA_SUMARIA', texto: expect.stringMatching(/4611ZZZZZZ.*2801AAAAAA/) });
  expect(avisoUbicacionDistinta(expediente({ declaration: { goodsLocation: 'ES002801aaaaaa' } }))).toBeNull();
  expect(avisoUbicacionDistinta(expediente())).toBeNull();
  expect(avisoUbicacionDistinta({ declaration: { goodsLocation: '4611ZZZZZZ' } })).toBeNull();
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
    const representative = { representationType: 'direct' };
    const declaration = { regime: '44', guaranteeGRN: '26ESAGL2800000054' };
    expect(faltan({ representative, declaration })).toEqual([expect.stringContaining('autorización de destino final de la partida 1')]);
    expect(faltan({ representative, declaration, goods: [{ ...PARTIDA, documentosC44: [{ tipo: '1501', referencia: 'AUT-1' }] }] })).toEqual([]);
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

describe('contingente y derecho adicional en la partida (NI 30/2026)', () => {
  const exigencia = {
    candidatos: [CONTINGENTE, { ...CONTINGENTE, numeroOrden: '090255', medida: '143', preferencia: '320' }], obligatorio: false, alDia: true, fusion: null,
    adicionales: [{ medida: '696', norma: 'Reglamento (UE) 2026/1384', porcentaje: 50 }]
  };
  const con = (contingente, declaration) => {
    const exp = expediente({ declaration, goods: [{ ...PARTIDA, dutyRate: 0, contingente }] });
    return expeditionToH1CauData(exp, {
      declarante: { ...AGENTE, representationType: 'indirect' }, cambio: { divisa: 'EUR', tipo: 1 }, mensajeId: 'LUCI-1', contingentes: [exigencia]
    });
  };

  test('con contingente: número de orden, preferencia de su medida y sin adicional', () => {
    const [p] = con({ numeroOrden: '099801', medida: '122' }).envio.partidas;
    expect([p.numeroContingente, p.preferencia, p.origenPreferencial, p.tributos.map((t) => t.tipo)]).toEqual(['099801', '120', undefined, ['A00', 'B00']]);
  });

  test('un contingente de acuerdo declara también el país de origen preferencial', () => {
    const [p] = con({ numeroOrden: '090255', medida: '143' }).envio.partidas;
    expect([p.preferencia, p.origenPreferencial]).toEqual(['320', 'CN']);
  });

  test('fuera de contingente: el 50 % va en otro A00 y entra en la base del IVA', () => {
    const [p] = con({ fueraDeContingente: true }).envio.partidas;
    expect(p.tributos.map((t) => [t.tipo, t.bases[0].tipoImpositivo, t.bases[0].cuota])).toEqual([['A00', 0, 0], ['A00', 50, 5000], ['B00', 21, 3150]]);
    expect(p.numeroContingente).toBeUndefined();
  });

  test('sin elegir no se presenta', () => expect(() => con(undefined)).toThrow(/elige el contingente o confirma/));

  test('9CO en solitario no pide la autorización de declaración simplificada', () => {
    expect(() => con({ numeroOrden: '099801', medida: '122' }, { additionalProcedure: '9CO' })).not.toThrow();
  });
});

describe('reglas de importación v4.11: garantía y origen preferencial', () => {
  const con = (declaration, opciones = {}) => expeditionToH1CauData(expediente({ declaration, ...opciones.expediente }), {
    declarante: { ...AGENTE, representationType: 'indirect' }, cambio: { divisa: 'EUR', tipo: 1 }, mensajeId: 'LUCI-1', ...opciones
  });
  const pedido = (...a) => { try { con(...a); return []; } catch (e) { if (!e.faltan) throw e; return e.faltan; } };
  const GRN = '26ESAGL2800000054';

  test('destino final (44) pide garantía aunque se pague al contado; el 40, no', () => {
    expect(pedido({ regime: '44', paymentMethod: 'A' })).toEqual(expect.arrayContaining([expect.stringMatching(/GRN.*régimen 44/)]));
    expect(pedido({ regime: '44', paymentMethod: 'A', guaranteeGRN: GRN }).filter((f) => /GRN/.test(f))).toEqual([]);
    expect(con({ regime: '40', paymentMethod: 'A', guaranteeGRN: GRN }).garantias).toEqual([]);
  });

  test('destino final no admite representación indirecta; directa y régimen 40, sí', () => {
    const indirecta = expect.stringMatching(/ESR0521/);
    expect(pedido({ regime: '44', guaranteeGRN: GRN })).toEqual(expect.arrayContaining([indirecta]));
    expect(pedido({ regime: '44', guaranteeGRN: GRN }, { declarante: { ...AGENTE, representationType: 'direct' } })).not.toEqual(expect.arrayContaining([indirecta]));
    expect(pedido({ regime: '40' })).toEqual([]);
  });

  test.each([
    ['300', false, '2026-12-28', true], ['400', true, '2026-12-28', true],
    ['400', false, '2027-01-12', false], ['400', false, '2027-01-13', true], ['100', true, '2027-01-13', false]
  ])('preferencia %s, pruebas=%s, %s → lleva origen preferencial: %s', (preference, test, dia, lleva) => {
    const [p] = con({ preference }, { test, fecha: new Date(`${dia}T10:00:00Z`) }).envio.partidas;
    expect(p.origenPreferencial).toBe(lleva ? 'CN' : undefined);
  });
});
