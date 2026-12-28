/** Ventas a distancia en el H1 (F48 y F53), como las admitió la AEAT de pruebas el 28/12/2026. */
const { expeditionToH1CauData } = require('../../../src/services/aeat/h1CauData');
const { buildH1CauXML } = require('../../../src/services/aeat/h1CauXmlBuilder');

const AGENTE = { eori: 'ESB22477020', companyName: 'Agencia SL', contact: { name: 'Ana Ruiz', phone: '+34 910000000', email: 'aduanas@agencia.es' }, representationType: 'indirect' };
const PRODUCTO = { idComercial: 'SKU-1', refFabricante: 'FAB-1' };
const PARTIDA = {
  itemNumber: 1, description: 'Ropa de cama de punto', taricCode: '6302100000', originCountry: 'CN', grossWeight: 10, netWeight: 9,
  invoiceValue: 140, currency: 'EUR', dutyRate: 12, vatRate: 21, packages: { quantity: 1, type: 'CT' }, regimen: PRODUCTO
};
const datos = (additionalProcedure, { declaration = {}, partida = {}, goods, esParticular = true } = {}) => expeditionToH1CauData({
  expeditionId: 'EXP-1', transportMode: 'maritime',
  client: { companyName: 'Persona de pruebas', eori: 'ES89890001K', esParticular, address: { city: 'Madrid', postalCode: '28001', country: 'ES' } },
  exporter: { companyName: 'Textiles Ltd', address: '1 Road', city: 'Shanghai', postalCode: '200000', country: 'CN' },
  representative: { representationType: 'indirect', dispatchAuthorizationScope: 'OSRE' }, incoterm: { code: 'CIF', place: 'Valencia' },
  transport: { vehicleNationality: 'PA', documentType: 'BL', documentNumber: 'DOC1', summaryDeclaration: { item: '1', aeat: { mrn: '26ES00280180000014', location: '2801AAAAAA' } } },
  declaration: { lrn: '26ESB28D4A2FC2874376', regime: '4000', additionalProcedure, preference: '100', invoiceNumber: 'FAC-1', ...declaration },
  goods: goods || [{ ...PARTIDA, ...partida }]
}, { declarante: AGENTE, cambio: { divisa: 'EUR', tipo: 1 }, mensajeId: 'LUCI-1' });
function faltan(...a) {
  try { datos(...a); return []; } catch (e) { if (!e.faltan) throw e; return e.faltan; }
}
const tributos = (p) => p.tributos.map((t) => [t.tipo, t.bases[0].cuota]);

test('F53: 3 EUR de derecho, 2 de tasa y el IVA sobre el total (26ES002801I01D2XR5)', () => {
  const d = datos('F53');
  const [p] = d.envio.partidas;
  expect(p.preferencia).toBe('500');
  expect(tributos(p)).toEqual([['A00', 3], ['F00', 2], ['B00', 30.45]]);
  expect(p.tributos[2].bases[0].importe).toBe(145);
  expect(d.envio.referenciasAdicionales).toEqual([expect.objectContaining({ tipo: 'Y126' })]);
  expect(p.documentosJustificativos).toEqual(expect.arrayContaining([
    { tipo: 'C127', referencia: 'SKU-1' }, { tipo: 'C128', referencia: 'FAB-1' }, { tipo: '7007', referencia: 'VALOR INTRINSECO', divisa: 'EUR', importe: 140 }
  ]));
  expect(p.referenciasAdicionales).toEqual([expect.objectContaining({ tipo: 'Y081' })]);
  expect(buildH1CauXML(d)).toMatch(/<currency>EUR<\/currency>\s*<amount>140.00<\/amount>/);
});

test('F48: con el IOSS en cabecera y sin IVA (26ES002801I01D2YR4)', () => {
  const d = datos('F48', { declaration: { datosRegimen: { ioss: 'IM1234567890' } } });
  expect(d.envio.referenciasFiscales).toEqual([{ rol: 'FR5', iva: 'IM1234567890' }]);
  expect(tributos(d.envio.partidas[0])).toEqual([['A00', 3], ['F00', 2]]);
  expect(faltan('F48')).toEqual([expect.stringMatching(/IOSS/)]);
});

test('F53 con origen preferencial: su tipo en vez del derecho fijo (26ES002801I01D2ZR3)', () => {
  const partida = { originCountry: 'VN', dutyRate: 0, aeatTariff: { medidaArancel: '142-PREF', dutyRate: 0 }, documentosC44: [{ tipo: 'U110', referencia: 'FAC-1' }] };
  const [p] = datos('F53', { partida, declaration: { preference: '300' } }).envio.partidas;
  expect(p.preferencia).toBe('300');
  expect(tributos(p)).toEqual([['A00', 0], ['F00', 2], ['B00', 29.82]]);
});

test('con código EAN se declara el C129 en vez del Y081', () => {
  const [p] = datos('F53', { partida: { regimen: { ...PRODUCTO, gtin: '8412345678905', valorIntrinseco: '120' } } }).envio.partidas;
  expect(p.documentosJustificativos).toEqual(expect.arrayContaining([{ tipo: 'C129', referencia: '8412345678905' }, expect.objectContaining({ tipo: '7007', importe: 120 })]));
  expect(p.referenciasAdicionales).toEqual([]);
});

test('dice lo que falta: particular, límite de 150 EUR e identificadores', () => {
  expect(faltan('F53', { esParticular: false })).toEqual([expect.stringMatching(/importador particular/)]);
  expect(faltan('F53', { goods: [PARTIDA, { ...PARTIDA, itemNumber: 2, invoiceValue: 20 }] })).toEqual([expect.stringMatching(/suma 160 EUR/)]);
  expect(faltan('F53', { partida: { regimen: {} } })).toEqual([expect.stringMatching(/C127/), expect.stringMatching(/C128/)]);
});

test('un despacho normal no lleva nada de esto', () => {
  const d = datos('');
  expect(d.envio.referenciasAdicionales).toEqual([]);
  expect(tributos(d.envio.partidas[0]).map(([t]) => t)).toEqual(['A00', 'B00']);
});
