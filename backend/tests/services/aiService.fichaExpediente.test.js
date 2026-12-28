/** Lo que se le cuenta a la IA del expediente en sus analisis (UAT por IA, 26/Dic/2026). */
// La consulta de preferencias a la AEAT tiene sus propias pruebas.
jest.mock('../../src/services/aeat/preferenciasExpediente', () => ({ preferenciasDelExpediente: async () => '' }));
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
const aiService = require('../../src/services/aiService');

const ANALISIS = ['suggestMissingDocuments', 'analyzeExpeditionRisk', 'detectInconsistencies'];
const importacion = {
  expeditionId: 'I1',
  operationType: 'import',
  transportMode: 'maritime',
  client: { companyName: 'Importadora SL', nif: 'B12345674', eori: 'ESB12345674', address: { country: 'ES' } },
  exporter: { companyName: 'Shenzhen Tech', country: 'CN' },
  goods: [{ description: 'Portátiles', invoiceValue: 120000, currency: 'USD' }],
  costs: { freight: { amount: 1800, currency: 'USD' }, insurance: { amount: 0, currency: 'EUR' } },
  documents: [{ type: 'commercial_invoice', originalName: 'f.pdf', extractedData: { factura: { numero: 'INV-77', moneda: 'USD', fecha: null } } }],
  documentChecklist: []
};
const exportacion = {
  ...importacion,
  operationType: 'export',
  exporter: undefined,
  incoterm: { code: 'FOB', place: 'Valencia' },
  consignee: { companyName: 'Boston Foods', address: { country: 'US' } }
};

describe.each(ANALISIS)('%s', (metodo) => {
  let llamada;
  const prompt = async (expediente) => {
    await aiService[metodo](expediente);
    return llamada.mock.calls[0][2];
  };
  beforeEach(() => {
    llamada = jest.spyOn(aiService, 'callClaude').mockResolvedValue({ content: '{}', tokensUsed: 1 });
  });
  afterEach(() => jest.restoreAllMocks());

  test('da los importes en su divisa y nunca como euros', async () => {
    const texto = await prompt(importacion);
    expect(texto).toContain('120000 USD');
    expect(texto).not.toContain('120000 EUR');
    expect(texto).toContain('Flete hasta la entrada en la UE: 1800 USD');
    expect(texto).toContain('Seguro: 0 EUR');
  });

  test('el importador es el cliente cuando no se indica otro', async () => {
    expect(await prompt(importacion)).toMatch(/Importador: Importadora SL .*es el cliente/);
  });

  test('en una exportación da el destino del destinatario', async () => {
    const texto = await prompt(exportacion);
    expect(texto).toContain('País de destino: US');
    expect(texto).toMatch(/Exportador: Importadora SL .*es el cliente/);
  });

  test('sin destinatario no deja deducir el destino', async () => {
    expect(await prompt({ ...exportacion, consignee: undefined })).toMatch(/País de destino: Sin datos\. No lo deduzcas/);
  });

  test('compara con lo leído en los documentos', async () => {
    const texto = await prompt(importacion);
    expect(texto).toContain('INV-77');
    expect(texto).not.toContain('"fecha":null');
  });
});
