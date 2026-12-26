/**
 * Volver a pulsar «Generar H1» o «Generar AES» en un expediente ya presentado
 * (UAT por IA, 26/12/2026): borraba el MRN y dejaba la declaración en borrador,
 * así que se podía presentar un duplicado.
 */

const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

// resetMocks:true borra las implementaciones de fabrica antes de cada test; los
// mocks se declaran vacios y se les da implementacion en beforeEach.
jest.mock('../../src/services/aiService', () => ({
  generateH1Declaration: jest.fn(),
  generateAESDeclaration: jest.fn(),
  validateDeclarationBeforeSubmit: jest.fn(),
  detectDeclarationErrors: jest.fn(),
  suggestRegimeAndPreference: jest.fn(),
  predictDeclarationChannel: jest.fn(),
  fullDeclarationAnalysis: jest.fn()
}));
jest.mock('../../src/services/forms/h1Generator', () => ({
  generate: jest.fn(),
  // Por defecto los totales son declarables: cada test que quiera probar el
  // rechazo devuelve el mensaje explicitamente.
  totalesNoDeclarables: jest.fn(() => null)
}));
jest.mock('../../src/services/forms/aesGenerator', () => ({ generate: jest.fn() }));
jest.mock('../../src/services/forms/h7Generator', () => ({ isEligibleForH7: jest.fn(), generate: jest.fn() }));
jest.mock('../../src/services/aeat/aeatSubmitService', () => ({
  servicioH1: () => 'precau',
  submitH1: jest.fn(), submitAES: jest.fn(), cancelH1: jest.fn(), consultarSumaria: jest.fn()
}));
jest.mock('../../src/services/channelService', () => ({ processChannelAssignment: jest.fn() }));
jest.mock('../../src/services/emailService', () => ({
  sendDeclarationAccepted: jest.fn(), sendDeclarationRejected: jest.fn(), sendChannelAssigned: jest.fn()
}));

const { Expedition } = require('../../src/models');
const aiService = require('../../src/services/aiService');
const aesGenerator = require('../../src/services/forms/aesGenerator');
const h1Generator = require('../../src/services/forms/h1Generator');
const aeatSubmitService = require('../../src/services/aeat/aeatSubmitService');
const channelService = require('../../src/services/channelService');
const emailService = require('../../src/services/emailService');
const ctrl = require('../../src/controllers/declarationController');

usarBaseDeDatosEnMemoria();

function usuario() {
  return {
    _id: new mongoose.Types.ObjectId(),
    tenantId: new mongoose.Types.ObjectId(),
    role: 'operator', name: 'Operario', email: 'op@ejemplo.es'
  };
}

function crearRes() {
  const res = { statusCode: 200, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.send = (b) => { res.body = b; return res; };
  return res;
}

async function expedienteImportacion(user, extra = {}) {
  return Expedition.create({
    tenantId: user.tenantId, createdBy: user._id, assignedTo: user._id,
    operationType: 'import', transportMode: 'maritime',
    client: { companyName: 'Importadora SL', nif: 'B12345678' },
    representative: { eori: 'ESREP00001', companyName: 'Representante SL' },
    goods: [{ itemNumber: 1, description: 'Cafe', quantity: 10, invoiceValue: 1000, taricCode: '0901210000' }],
    ...extra
  });
}

async function expedienteExportacion(user, extra = {}) {
  return Expedition.create({
    tenantId: user.tenantId, createdBy: user._id, assignedTo: user._id,
    operationType: 'export', transportMode: 'air',
    client: { companyName: 'Exportadora SL', nif: 'B87654321' },
    representative: { eori: 'ESREP00001', companyName: 'Representante SL' },
    goods: [{ itemNumber: 1, description: 'Aceite', quantity: 5, invoiceValue: 500, taricCode: '1509100000' }],
    ...extra
  });
}

beforeEach(() => {
  aiService.generateAESDeclaration.mockResolvedValue({ declarationType: 'EX', customsOffice: 'ES002801', warnings: [] });
  aesGenerator.generate.mockReturnValue({ lrn: 'LRN-AES-1', xml: '<AES>ok</AES>', data: { items: 1 } });
  h1Generator.generate.mockReturnValue({
    lrn: 'LRN-H1-1', xml: '<H1>ok</H1>',
    data: { declarationHeader: { customsOfficePresentation: 'ES002801' } }, summary: { total: 1 }
  });
  aeatSubmitService.submitH1.mockResolvedValue({ success: true, mrn: '26ES00028012345678H1', channel: 'green', code: '00', estado: 'Aceptada', csv: 'CSV1' });
  aeatSubmitService.submitAES.mockResolvedValue({ success: true, mrn: '26ES00028012345678AE', channel: 'green', code: '00' });
  aeatSubmitService.cancelH1.mockResolvedValue({ success: true });
  channelService.processChannelAssignment.mockResolvedValue({ actions: [], requirementId: null });
  emailService.sendDeclarationAccepted.mockResolvedValue();
  emailService.sendDeclarationRejected.mockResolvedValue();
  emailService.sendChannelAssigned.mockResolvedValue();
  aiService.validateDeclarationBeforeSubmit.mockResolvedValue({ valid: true, issues: [] });
  aiService.detectDeclarationErrors.mockResolvedValue({ errors: [] });
  aiService.suggestRegimeAndPreference.mockResolvedValue({ regime: '40', preference: '100' });
  aiService.predictDeclarationChannel.mockResolvedValue({ channel: 'green', probability: 0.9 });
  aiService.fullDeclarationAnalysis.mockResolvedValue({ overallReadiness: { score: 88, estimatedChannel: 'green' }, errors: { blockingErrors: 0 } });
});


const PRESENTADA = { status: 'submitted', mrn: '26ES002801I01BMDR0', lrn: 'LRN-PRESENTADO', xmlContent: '<presentado/>', submittedAt: new Date() };

async function comprobarIntacta(id) {
  const guardado = (await Expedition.findById(id)).toObject();
  expect(guardado.declaration).toMatchObject({ status: 'submitted', mrn: PRESENTADA.mrn, lrn: PRESENTADA.lrn, xmlContent: PRESENTADA.xmlContent });
  expect(guardado.status).toBe('declaration_submitted');
}

describe('una declaración presentada no se vuelve a generar', () => {
  test.each([
    ['generateH1', 'H1', expedienteImportacion],
    ['generateH1Direct', 'H1', expedienteImportacion],
    ['generateAES', 'AES', expedienteExportacion]
  ])('%s: 409 con el MRN y el expediente intacto', async (metodo, type, crear) => {
    const user = usuario();
    const exp = await crear(user, { status: 'declaration_submitted', declaration: { ...PRESENTADA, type } });
    const res = crearRes();

    await ctrl[metodo]({ body: { expeditionId: exp._id }, user }, res);

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ success: false, code: 'DECLARACION_YA_PRESENTADA' });
    expect(res.body.error).toContain(PRESENTADA.mrn);
    expect(h1Generator.generate).not.toHaveBeenCalled();
    expect(aesGenerator.generate).not.toHaveBeenCalled();
    await comprobarIntacta(exp._id);
  });

  test.each(['accepted', 'correction_required'])('con MRN y estado «%s» tampoco se presenta otra vez', async (status) => {
    const user = usuario();
    const exp = await expedienteImportacion(user, { status: 'green_channel', declaration: { ...PRESENTADA, type: 'H1', status } });
    const res = crearRes();

    await ctrl.submitDeclaration({ params: { expeditionId: exp._id }, body: {}, user }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain(PRESENTADA.mrn);
    expect(aeatSubmitService.submitH1).not.toHaveBeenCalled();
  });

  test('anulada en la AEAT sí se puede volver a generar', async () => {
    const user = usuario();
    const exp = await expedienteImportacion(user, { status: 'cancelled', declaration: { ...PRESENTADA, type: 'H1', cancelledAt: new Date() } });
    const res = crearRes();

    await ctrl.generateH1Direct({ body: { expeditionId: exp._id }, user }, res);

    expect(res.statusCode).toBe(200);
    expect((await Expedition.findById(exp._id)).declaration.status).toBe('draft');
  });
});

describe('simuladas y anuladas', () => {
  test('una presentación simulada no bloquea: se puede volver a generar y presentar', async () => {
    const user = usuario();
    const exp = await expedienteImportacion(user, { declaration: { ...PRESENTADA, type: 'H1', aeatResponse: { simulated: true } } });
    const res = crearRes();

    await ctrl.generateH1Direct({ body: { expeditionId: exp._id }, user }, res);

    expect(res.statusCode).toBe(200);
  });

  test('una declaración anulada no se presenta otra vez sin generarla de nuevo', async () => {
    const user = usuario();
    const exp = await expedienteImportacion(user, { status: 'cancelled', declaration: { ...PRESENTADA, type: 'H1', cancelledAt: new Date() } });
    const res = crearRes();

    await ctrl.submitDeclaration({ params: { expeditionId: exp._id }, body: {}, user }, res);

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ success: false, code: 'DECLARACION_ANULADA' });
    expect(res.body.error).toContain(PRESENTADA.mrn);
    expect(aeatSubmitService.submitH1).not.toHaveBeenCalled();
  });
});

describe('generar de nuevo antes de presentar', () => {
  // El envío anterior pudo registrarse en la AEAT: se reenvía el mismo mensaje, que ella reconoce.
  test('conserva el mensaje enviado que quedó sin respuesta', async () => {
    const user = usuario();
    const cauEnvio = { messageId: 'M1', lrn: 'L1', requestXML: '<x/>', preparedAt: new Date(), respondido: false };
    const exp = await expedienteImportacion(user, { declaration: { type: 'H1', status: 'draft', xmlContent: '<x/>', cauEnvio } });

    await ctrl.generateH1Direct({ body: { expeditionId: exp._id }, user }, crearRes());

    expect((await Expedition.findById(exp._id)).toObject().declaration.cauEnvio).toMatchObject({ messageId: 'M1', respondido: false });
  });

  test('un mensaje ya respondido (rechazado) no se arrastra', async () => {
    const user = usuario();
    const exp = await expedienteImportacion(user, { declaration: { type: 'H1', status: 'draft', xmlContent: '<x/>', cauEnvio: { messageId: 'M1', requestXML: '<x/>', respondido: true } } });

    await ctrl.generateH1Direct({ body: { expeditionId: exp._id }, user }, crearRes());

    expect((await Expedition.findById(exp._id)).toObject().declaration.cauEnvio).toBeUndefined();
  });

  test('el AES conserva la aduana de salida y la ubicación elegidas', async () => {
    const user = usuario();
    const exp = await expedienteExportacion(user, { declaration: { type: 'AES', status: 'draft', officeOfExit: 'ES001101', goodsLocation: '2801AAAAAC' } });

    await ctrl.generateAES({ body: { expeditionId: exp._id }, user }, crearRes());

    expect((await Expedition.findById(exp._id)).toObject().declaration).toMatchObject({ officeOfExit: 'ES001101', goodsLocation: '2801AAAAAC' });
  });
});

describe('una declaración presentada no se modifica', () => {
  // [método, cuerpo, dato que cambia]
  const EDICIONES = [
    ['updateDeclaration', { regime: '51', goodsLocation: '2801AAAAAC' }, (e) => e.declaration.regime, '51'],
    ['applyRegimeSuggestion', { regime: '51', preference: '300' }, (e) => e.declaration.regime, '51'],
    ['updateH1Data', { invoiceNumber: 'FAC-NUEVA' }, (e) => e.invoiceNumber, 'FAC-NUEVA']
  ];
  const editar = async (metodo, body, declaration, status = 'declaration_submitted') => {
    const user = usuario();
    const exp = await expedienteImportacion(user, { status, ...(declaration ? { declaration: { type: 'H1', regime: '40', ...declaration } } : {}) });
    const res = crearRes();
    await ctrl[metodo]({ params: { expeditionId: exp._id }, body, user }, res);
    return { res, exp };
  };

  test.each(EDICIONES)('%s: 409 con MRN vigente y el expediente intacto', async (metodo, body, leer) => {
    const { res, exp } = await editar(metodo, body, PRESENTADA);
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ success: false, code: 'DECLARACION_YA_PRESENTADA', mrn: PRESENTADA.mrn });
    expect(res.body.error).toMatch(/no se pueden cambiar/);
    await comprobarIntacta(exp._id);
    const guardado = (await Expedition.findById(exp._id)).toObject();
    expect(leer(guardado)).toBe(metodo === 'updateH1Data' ? undefined : '40');
  });

  const CORREGIBLES = [
    ['rechazada', { status: 'rejected' }],
    ['rechazada que conserva un MRN', { status: 'rejected', mrn: PRESENTADA.mrn }],
    ['con error de envío', { status: 'submission_error' }],
    ['borrador sin MRN', { status: 'draft' }],
    ['anulada', { ...PRESENTADA, cancelledAt: new Date() }]
  ];
  test.each(EDICIONES.flatMap((e) => CORREGIBLES.map(([caso, d]) => [e[0], caso, d, e])))('%s: %s sí se corrige', async (metodo, _caso, declaracion, [, body, leer, esperado]) => {
    const { res, exp } = await editar(metodo, body, declaracion, 'documents_validated');
    expect(res.statusCode).toBe(200);
    expect(leer((await Expedition.findById(exp._id)).toObject())).toBe(esperado);
  });

  test('sin declaración todavía se pueden guardar los datos del H1', async () => {
    const { res } = await editar('updateH1Data', { invoiceNumber: 'F1' }, null, 'documents_validated');
    expect(res.statusCode).toBe(200);
  });
});
