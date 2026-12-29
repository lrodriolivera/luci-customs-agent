/** Acuerdo de Gibraltar en el H1, como lo admitió la AEAT de pruebas el 28/12/2026. */
const { expeditionToH1CauData } = require('../../../src/services/aeat/h1CauData');
const { buildH1CauXML } = require('../../../src/services/aeat/h1CauXmlBuilder');
const { catalogoGibraltar } = require('../../../src/services/aeat/gibraltarH1');

const AGENTE = { eori: 'ESB22477020', companyName: 'Agencia SL', contact: { name: 'Ana Ruiz', phone: '+34 910000000', email: 'aduanas@agencia.es' }, representationType: 'indirect' };
const T2GI = '26GI000101T2000017';
const MAR = { ubicacionGibraltar: '1167GIPE00', fechaEntradaGibraltar: '2026-12-28' };
const GRN = '26ESAGL2800000054';
const ROPA = { itemNumber: 1, description: 'Ropa de cama', taricCode: '6302100000', originCountry: 'CN', grossWeight: 900, netWeight: 850, invoiceValue: 10000, currency: 'EUR', dutyRate: 12, vatRate: 21, packages: { quantity: 80, type: 'CT' }, regimen: { referenciaMercancia: 'P1' } };
const GASOIL = { ...ROPA, description: 'Gasoil para buques', taricCode: '2710194890', dutyRate: 0 };

const datos = (regime, additionalProcedure, datosRegimen = {}, { good = ROPA, declaration = {}, pais = 'CN', tipo = 'indirect' } = {}) => expeditionToH1CauData({
  expeditionId: 'EXP-1', transportMode: 'maritime',
  client: { companyName: 'Importador SL', eori: 'ESB12345674', vatNumber: 'ESB12345674', address: { city: 'Madrid', postalCode: '28001', country: 'ES' } },
  exporter: { companyName: 'Exportador Ltd', address: '1 Road', city: 'Ciudad', postalCode: '200000', country: pais },
  representative: { representationType: tipo }, incoterm: { code: 'CIF', place: 'Valencia' },
  transport: { vehicleNationality: 'PA', documentType: 'BL', documentNumber: 'DOC1', summaryDeclaration: { item: '1', aeat: { mrn: '26ES00280180000014', location: '1167AAAAAA' } } },
  declaration: { lrn: '26ESB28D4A2FC2874376', regime, additionalProcedure, preference: '100', invoiceNumber: 'FAC-1', datosRegimen, ...declaration },
  goods: [good]
}, { declarante: { ...AGENTE, representationType: tipo }, cambio: { divisa: 'EUR', tipo: 1 }, mensajeId: 'LUCI-1' });
function faltan(...a) {
  try { datos(...a); return []; } catch (e) { if (!e.faltan) throw e; return e.faltan; }
}

test('40 con destino Gibraltar, entrada directa: solo arancel (26ES001167I000LLR3)', () => {
  const d = datos('4000', '5GI', MAR);
  const [p] = d.envio.partidas;
  expect(d.aduanaImportacion).toBe('ES001167');
  expect(d.envio.destino).toEqual({ pais: 'GI', region: null });
  expect(d.envio.expedicion).toMatchObject({ modoFrontera: '9', ubicacion: { autorizacion: 'ES001167GIPE00' } });
  expect(p.documentosPrevios).toEqual([{ tipo: '9ZZZ', referencia: '20261228' }]);
  expect(p.tributos.map((t) => t.tipo)).toEqual(['A00']);
});

test('40 con destino Gibraltar por tierra: con la sumaria del recinto español', () => {
  const [p] = datos('4000', '5GI').envio.partidas;
  expect(p.documentosPrevios[0].tipo).not.toBe('9ZZZ');
});

test('71 para avituallamiento: sin factura, valoración ni tributos (26ES001167I000LKR5)', () => {
  const d = datos('7100', '5GA', MAR, { good: GASOIL });
  const [p] = d.envio.partidas;
  expect(p.tributos).toEqual([]);
  expect(p.documentosJustificativos).toEqual(expect.arrayContaining([
    { tipo: '7018', referencia: 'DEUDA ADUANERA', divisa: 'EUR', importe: 0 }, { tipo: '7025', referencia: 'MASA NETA', unidad: 'KGM', cantidad: 850 }
  ]));
  const xml = buildH1CauXML(d);
  ['invoiceCurrency', 'InvoiceLine', 'CustomsValuation', 'ActiveBorderTransportMeans'].forEach((e) => expect(xml).not.toContain(`<${e}>`));
  expect(xml).not.toMatch(/<Exporter>/);
});

test('71 con deuda: la garantía va en la cabecera', () => {
  const con = { good: { ...GASOIL, dutyRate: 3.5 } };
  expect(faltan('7100', '5GA', MAR, con)).toEqual([expect.stringMatching(/GRN/)]);
  const d = datos('7100', '5GA', { ...MAR, garantiaGRN: GRN }, con);
  expect(d.envio.documentosJustificativos).toContainEqual({ tipo: '9018', referencia: GRN });
  expect(d.garantias).toEqual([]);
  expect(d.envio.partidas[0].documentosJustificativos).toContainEqual(expect.objectContaining({ tipo: '7018', importe: 350 }));
});

test('71 con entrada en un depósito: exige su autorización', () => {
  expect(faltan('7100', '5GD', MAR, { good: GASOIL })).toEqual([expect.stringMatching(/C517, C518 o C519/)]);
  expect(faltan('7100', '5GD', { ...MAR, depositoTipo: 'C517', autorizacionNumero: 'GICWP00001' }, { good: GASOIL })).toEqual([expect.stringMatching(/C517/)]);
  const d = datos('7100', '5GD', { ...MAR, depositoTipo: 'C518', autorizacionNumero: 'GICW100001' }, { good: { ...GASOIL, dutyRate: 3.5 } });
  expect(d.autorizaciones).toEqual([expect.objectContaining({ tipo: 'C518', referencia: 'GICW100001' })]);
  expect(d.envio.partidas[0].documentosJustificativos).toContainEqual(expect.objectContaining({ tipo: '7018', importe: 0 }));
});

test('51 y 53 por el puerto de Gibraltar: circunstancias excepcionales (1249)', () => {
  const simplificada = { ...MAR, autorizacionModo: 'simplificada', garantiaGRN: GRN };
  expect(faltan('5300', '5GT', simplificada, { tipo: 'direct' })).toEqual([expect.stringMatching(/1249/)]);
  const [p] = datos('5100', '5GP', { ...simplificada, motivoGibraltar: 'AVERIA' }, { tipo: 'direct' }).envio.partidas;
  expect(p.documentosJustificativos).toContainEqual({ tipo: '1249', referencia: 'AVERIA' });
});

test('despacho en Gibraltar tras una importación temporal (40.53)', () => {
  const d = datos('4053', '5GI', { ubicacionGibraltar: '1167GIAB00', previoMrn: '26ES001167I000KQR0', previoFechaFin: '2027-06-01' });
  expect(d.envio.paisExpedicion).toBe('GI');
  expect(d.envio.partidas[0].documentosPrevios).toEqual([expect.objectContaining({ tipo: 'NMRN', referencia: 'DUA26ES001167I000KQR020270601' })]);
});

test('desde Gibraltar en libre práctica: preferencia 400, sin arancel y con el T2GI', () => {
  const [p] = datos('4000', '', { mrnGibraltar: T2GI }, { pais: 'GI' }).envio.partidas;
  expect(p.preferencia).toBe('400');
  expect(p.origenPreferencial).toBeUndefined();
  expect(p.documentosJustificativos).toContainEqual({ tipo: '1240', referencia: T2GI });
  expect(p.tributos.map((t) => t.bases[0].cuota)).toEqual([0, 2100]);
  expect(faltan('4000', '', {}, { pais: 'GI' })).toEqual([expect.stringMatching(/T2GI/)]);
});

test('retorno desde Gibraltar: dice de qué régimen viene', () => {
  const good = { ...ROPA, documentosC44: [{ tipo: '1220', referencia: '26ES00280110000001' }] };
  expect(faltan('6110', 'F01', { mrnGibraltar: T2GI }, { pais: 'GI', good })).toEqual([expect.stringMatching(/1241/)]);
  expect(datos('6110', 'F01', { mrnGibraltar: T2GI, documentoGibraltar: '1241' }, { pais: 'GI', good }).envio.partidas[0].documentosJustificativos).toContainEqual({ tipo: '1241', referencia: T2GI });
});

test('avisa antes de enviar: aduana, preferencia, carburante y combinaciones no admitidas', () => {
  expect(faltan('4000', '5GI', {}, { declaration: { goodsLocation: '2801AAAAAA' } })).toEqual([expect.stringMatching(/ES001167/)]);
  expect(faltan('4000', '', { mrnGibraltar: T2GI }, { pais: 'GI', declaration: { goodsLocation: '1131AAAAAA' } })).toEqual([expect.stringMatching(/aduana del acuerdo/)]);
  expect(faltan('4000', '5GI', MAR, { declaration: { preference: '400' } })).toEqual(expect.arrayContaining([expect.stringMatching(/preferencia 100/)]));
  expect(faltan('7100', '5GA', MAR)).toEqual(expect.arrayContaining([expect.stringMatching(/carburante/)]));
  expect(faltan('4000', '5GI', { ubicacionGibraltar: '1167GIPE00' })).toEqual([expect.stringMatching(/fecha de entrada/)]);
  expect(faltan('5300', 'D06', { autorizacionModo: 'simplificada', mrnGibraltar: T2GI }, { pais: 'GI', tipo: 'direct' })).toEqual([expect.stringMatching(/5GS/)]);
});

test('el catálogo trae las aduanas y ubicaciones de la AEAT', () => {
  const c = catalogoGibraltar();
  expect(c.aduanas.filter((a) => a.desde).map((a) => a.codigo)).toEqual(['ES001167']);
  expect(c.ubicaciones).toHaveLength(111);
});
