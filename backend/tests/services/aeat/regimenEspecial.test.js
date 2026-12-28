/**
 * Regímenes especiales y precedentes en el H1. Los mensajes de estos casos se
 * enviaron a la AEAT de pruebas el 28/12/2026 (MRN junto a cada uno).
 */
const { expeditionToH1CauData } = require('../../../src/services/aeat/h1CauData');
const { buildH1CauXML } = require('../../../src/services/aeat/h1CauXmlBuilder');
const { problemasDelRegimen, sinTributo, siglaDe } = require('../../../src/services/aeat/reglasDelRegimen');

const AGENTE = { eori: 'ESB22477020', companyName: 'Agencia SL', contact: { name: 'Ana Ruiz', phone: '+34 910000000', email: 'aduanas@agencia.es' }, representationType: 'direct' };
const GRN = { guaranteeGRN: '26ESAGL2800000054', paymentMethod: 'R' };
const PREVIO = { previoMrn: '26ES002801I01D10R3', previoFechaFin: '2027-06-01' };
const PEDIDO = { regimen: { referenciaMercancia: 'PEDIDO1' } };

function expediente(regime, { datosRegimen = {}, adicional = '', partida = {}, declaration = {} } = {}) {
  return {
    expeditionId: 'EXP-1', transportMode: 'maritime',
    client: { companyName: 'Importadora SL', eori: 'ESB12345674', address: { city: 'Valencia', postalCode: '46001', country: 'ES' } },
    exporter: { companyName: 'Textiles Ltd', address: '1 Road', city: 'Shanghai', postalCode: '200000', country: 'CN' },
    representative: { representationType: 'direct' }, incoterm: { code: 'CIF', place: 'Valencia' },
    transport: {
      vehicleId: 'MSC AURORA', vehicleNationality: 'PA', documentType: 'BL', documentNumber: 'DOC1',
      summaryDeclaration: { item: '1', aeat: { mrn: '26ES00280180000014', location: '2801AAAAAA' } }
    },
    declaration: { lrn: '26ESB28D4A2FC2874376', regime, additionalProcedure: adicional, preference: '100', invoiceNumber: 'FAC-1', datosRegimen, ...declaration },
    goods: [{
      itemNumber: 1, description: 'Ropa de cama de punto', taricCode: '6302100000', originCountry: 'CN', grossWeight: 995, netWeight: 900,
      invoiceValue: 10000, currency: 'EUR', dutyRate: 12, vatRate: 21, packages: { quantity: 90, type: 'CT' }, ...partida
    }]
  };
}
const datos = (...a) => expeditionToH1CauData(expediente(...a), { declarante: AGENTE, cambio: { divisa: 'EUR', tipo: 1 }, mensajeId: 'LUCI-1' });
const partidaDe = (...a) => datos(...a).envio.partidas[0];
function faltan(...a) {
  try { datos(...a); return []; } catch (e) { if (!e.faltan) throw e; return e.faltan; }
}
const SIMPLIFICADA = { autorizacionModo: 'simplificada' };

describe('vinculación a un régimen especial', () => {
  test('53 simplificado con D06, sin garantía ni valoración (26ES002801I01D12R1)', () => {
    const d = datos('5300', { datosRegimen: SIMPLIFICADA, adicional: 'D06' });
    expect(d).toMatchObject({ aduanaSupervision: 'ES002801', garantias: [], envio: { informacionAdicional: [{ codigo: '00100' }] } });
    expect(d).not.toHaveProperty('autorizaciones');
    expect(d.envio.partidas[0].documentosJustificativos).toContainEqual({ tipo: '7016', referencia: 'ESTEAI:', unidad: 'KGM', cantidad: 900 });
    expect(d.envio.partidas[0]).not.toHaveProperty('indicadoresValoracion');
    expect(buildH1CauXML(d)).toMatch(/SupervisingCustomsOffice/);
  });

  test('51 con autorización concedida: C601, 7016 con la referencia de la mercancía y garantía', () => {
    const d = datos('5100', { datosRegimen: { autorizacionModo: 'numero', autorizacionNumero: 'ESIPO02026000001', aduanaSupervision: 'ES004601' }, partida: PEDIDO, declaration: GRN });
    expect(d.autorizaciones).toEqual([{ tipo: 'C601', referencia: 'ESIPO02026000001', titular: 'ESB12345674' }]);
    expect(d.aduanaSupervision).toBe('ES004601');
    expect(d.garantias).toEqual([{ tipo: '1', referencias: [{ grn: GRN.guaranteeGRN }] }]);
    expect(d.envio.informacionAdicional).toEqual([]);
    expect(d.envio.partidas[0].documentosJustificativos).toContainEqual({ tipo: '7016', referencia: 'ESIPO02026000001:PEDIDO1', unidad: 'KGM', cantidad: 900 });
    expect(d.envio.partidas[0].tributos.map((t) => t.tipo)).toEqual(['A00', 'B00']);
  });

  test('autorización fiscal (Canarias): documento 1507, no C601', () => {
    const p = partidaDe('5100', { datosRegimen: { autorizacionModo: 'numero', autorizacionNumero: 'ESIPOF2026000001' }, partida: PEDIDO, declaration: GRN });
    expect(p.documentosJustificativos).toContainEqual({ tipo: '1507', referencia: 'ESIPOF2026000001' });
    expect(faltan('5100', { datosRegimen: { autorizacionModo: 'simplificadaFiscal' }, partida: PEDIDO, declaration: GRN })).toEqual([]);
  });

  test.each(['4600', '4800'])('%s: sigla OPO, por unidades si la autorización se controla así', (r) => {
    const p = partidaDe(r, { datosRegimen: { ...SIMPLIFICADA, unidadRegimen: 'NAR' }, partida: { ...PEDIDO, supplementaryUnits: 40 }, declaration: GRN });
    expect(p.documentosJustificativos).toContainEqual({ tipo: '7016', referencia: 'ESOPOI:PEDIDO1', unidad: 'NAR', cantidad: 40 });
  });

  test('dice lo que falta', () => {
    expect(faltan('5100', { declaration: GRN })).toEqual([expect.stringMatching(/autorización del régimen 51/)]);
    expect(faltan('5100', { datosRegimen: SIMPLIFICADA, declaration: GRN })).toEqual([expect.stringMatching(/referencia de la mercancía de la partida 1/)]);
    expect(faltan('5100', { datosRegimen: SIMPLIFICADA, partida: PEDIDO })).toEqual([expect.stringMatching(/GRN/)]);
    expect(faltan('5100', { datosRegimen: { autorizacionModo: 'numero', autorizacionNumero: 'ESTEA01' }, partida: PEDIDO, declaration: GRN })).toEqual([expect.stringMatching(/sigla IPO/)]);
    expect(faltan('4600', { datosRegimen: { ...SIMPLIFICADA, unidadRegimen: 'NAR' }, partida: PEDIDO, declaration: GRN })).toEqual([expect.stringMatching(/número de unidades/)]);
  });
});

describe('destino final (44)', () => {
  test('autorización de la Unión: en Authorisation y 7016', () => {
    const d = datos('4400', { datosRegimen: { autorizacionNumero: 'ESEUS02026000001', tipoDestinoFinal: 'N990' }, declaration: GRN });
    expect(d.autorizaciones).toEqual([{ tipo: 'N990', referencia: 'ESEUS02026000001', titular: 'ESB12345674' }]);
    expect(d.envio.partidas[0].documentosJustificativos).toContainEqual(expect.objectContaining({ tipo: '7016', referencia: 'ESEUS02026000001:' }));
  });
  test('autorización del censo español: información adicional A…, y 00100 si es simplificada', () => {
    const d = datos('4400', { datosRegimen: { autorizacionNumero: 'ESDS28000001', tipoDestinoFinal: 'C990' }, declaration: GRN });
    expect(d.envio.partidas[0].informacionAdicional).toEqual([{ codigo: 'AC990', texto: 'ESDS28000001' }]);
    expect(d.envio.informacionAdicional).toEqual([expect.objectContaining({ codigo: '00100' })]);
  });
  test('sin tipo o con otra sigla, se dice', () => {
    expect(faltan('4400', { datosRegimen: { autorizacionNumero: 'ESDE31000001' }, declaration: GRN })).toEqual([expect.stringMatching(/tipo de destino final/)]);
    expect(faltan('4400', { datosRegimen: { autorizacionNumero: 'ESIPO1', tipoDestinoFinal: 'N990' }, declaration: GRN })).toEqual(expect.arrayContaining([expect.stringMatching(/ESDE, ESDS/)]));
  });
});

describe('mercancía que viene de otro régimen', () => {
  test('40.53: la declaración anterior con la fecha de fin, en vez de la sumaria (26ES002801I01D13R0)', () => {
    const p = partidaDe('4053', { datosRegimen: PREVIO });
    expect(p.documentosPrevios).toEqual([{ tipo: 'NMRN', referencia: 'DUA26ES002801I01D10R320270601', unidad: 'KGMG', cantidad: 995, partida: 1 }]);
    expect(p.documentosJustificativos.map((d) => d.tipo)).toEqual(['N380']);
  });
  test('40.51: además, el 7017 de la autorización que se ultima', () => {
    const p = partidaDe('4051', { datosRegimen: { ...PREVIO, ultimacionModo: 'simplificada' }, partida: PEDIDO });
    expect(p.documentosJustificativos).toContainEqual(expect.objectContaining({ tipo: '7017', referencia: 'ESIPOI:PEDIDO1' }));
  });
  test('40.71: el depósito, sin fecha; cada partida puede traer su declaración', () => {
    expect(partidaDe('4071', { datosRegimen: { previoMrn: '26ES002801D00001R0' } }).documentosPrevios[0]).toMatchObject({ referencia: 'DVD26ES002801D00001R0' });
    expect(partidaDe('4071', { partida: { regimen: { previoMrn: '26ES002801D00002R0', previoPartida: '4' } } }).documentosPrevios[0]).toMatchObject({ referencia: 'DVD26ES002801D00002R0', partida: 4 });
  });
  test('sin MRN o sin fecha, se dice', () => {
    expect(faltan('4053')).toEqual([expect.stringMatching(/MRN de la declaración del régimen precedente 53/)]);
    expect(faltan('4053', { datosRegimen: { previoMrn: PREVIO.previoMrn } })).toEqual([expect.stringMatching(/fecha en que termina/)]);
  });
  test('51.11: sin garantía y con la autorización concedida (error 20725)', () => {
    const datosRegimen = { ultimacionModo: 'numero', ultimacionNumero: 'ESIPO02026000001' };
    const d = datos('5111', { datosRegimen, partida: PEDIDO });
    expect(d).toMatchObject({ garantias: [], autorizaciones: [{ tipo: 'C601', referencia: 'ESIPO02026000001' }] });
    expect(faltan('5111', { datosRegimen: { ultimacionModo: 'simplificada' }, partida: PEDIDO })).toEqual([expect.stringMatching(/no admite la simplificada/)]);
  });
  test('51.51: vincula y ultima a la vez, solo con número', () => {
    const datosRegimen = { ...PREVIO, ...SIMPLIFICADA, ultimacionModo: 'simplificada' };
    expect(faltan('5151', { datosRegimen, partida: PEDIDO, declaration: GRN })).toEqual([expect.stringMatching(/no vale la simplificada/)]);
  });
});

describe('retornos (61 y 63)', () => {
  const RETORNO = { documentosC44: [{ tipo: '1220', referencia: '26ES00280110000001' }] };
  test('61.10 con F01: sin derechos, con la sumaria y la exportación (26ES002801I01D17R7)', () => {
    const p = partidaDe('6110', { adicional: 'F01', datosRegimen: { previoMrn: '26ES002801I0000017' }, partida: RETORNO });
    expect(p.tributos.map((t) => t.tipo)).toEqual(['B00']);
    expect(p.tributos[0].bases[0].importe).toBe(10000);
    expect(p.documentosPrevios).toEqual([expect.objectContaining({ tipo: 'N337' }), { tipo: 'NMRN', referencia: 'DUE26ES002801I0000017', partida: 1 }]);
  });
  test('sin la prueba de la exportación, se pide', () => {
    expect(faltan('6110', { adicional: 'F01' })).toEqual([expect.stringMatching(/uno de estos documentos.*1220/)]);
  });
  test('61.21 con B02 (26ES002801I01D16R8)', () => {
    const d = datos('6121', { adicional: 'B02', datosRegimen: { ultimacionModo: 'simplificada' }, partida: PEDIDO });
    expect(d.aduanaSupervision).toBe('ES002801');
    expect(d.envio.partidas[0].documentosJustificativos).toContainEqual(expect.objectContaining({ tipo: '7017', referencia: 'ESOPOI:PEDIDO1' }));
  });
});

describe('tabla oficial de regímenes', () => {
  test.each(['6100', '6300', '6800', '4300', '4500', '__proto__', 'constructor'])('%s no se admite', (regimen) => {
    expect(problemasDelRegimen({ regimen, documentos: [] })).toEqual([expect.stringMatching(/no está en su tabla/)]);
  });
  test('adicional incompatible u obligatorio', () => {
    expect(problemasDelRegimen({ regimen: '6121', adicional: 'B06', documentos: [] })).toEqual([expect.stringMatching(/no admite el B06/)]);
    expect(problemasDelRegimen({ regimen: '5371', documentos: [] })).toEqual([expect.stringMatching(/es obligatorio/)]);
    expect(problemasDelRegimen({ regimen: '4000', adicional: 'C08', documentos: [] })).toEqual([]);
  });
  test('tributos que no se declaran', () => {
    expect(sinTributo('iva', '0100')).toBe(true);
    expect(sinTributo('iva', '5100')).toBe(false);
    expect(sinTributo('iva', '4000', '107')).toBe(true);
    expect(sinTributo('arancel', '4000', '108')).toBe(true);
    expect(sinTributo('arancel', '4000')).toBe(false);
  });
  test('51.54 exige el 7017 sin sigla en la tabla: es de perfeccionamiento activo', () => expect(siglaDe('5154', 'desvincula')).toBe('IPO'));
});
