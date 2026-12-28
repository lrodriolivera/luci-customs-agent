/**
 * Con la declaración en la aduana, el expediente se podía seguir cambiando por
 * la API y dejaba de coincidir con lo declarado; el estado se fijaba a mano
 * (26/12/2026).
 */
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

const mockConsultar = jest.fn();
jest.mock('../../src/services/aeat/arancelIntegrado', () => ({
  ...jest.requireActual('../../src/services/aeat/arancelIntegrado'),
  consultarArancelIntegrado: (...args) => mockConsultar(...args)
}));

const { Expedition } = require('../../src/models');
const ctrl = require('../../src/controllers/expeditionController');
const { applyClassification } = require('../../src/controllers/classificationController');

usarBaseDeDatosEnMemoria();

const user = { _id: new mongoose.Types.ObjectId(), tenantId: new mongoose.Types.ObjectId(), role: 'agent', name: 'Agente' };
const MRN = '26ES00280130000001';

const crear = (extra = {}) => Expedition.create({
  tenantId: user.tenantId, createdBy: user._id, assignedTo: user._id,
  operationType: 'import', transportMode: 'maritime',
  client: { companyName: 'Importadora SL', nif: 'B12345678' },
  goods: [{ itemNumber: 1, description: 'Café', quantity: 10, invoiceValue: 1000, taricCode: '0901210000' }],
  ...extra
});
const presentada = (declaration = {}) => crear({
  status: 'green_channel', declaration: { type: 'H1', mrn: MRN, status: 'accepted', ...declaration }
});

async function llamar(fn, req) {
  const res = { statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  await fn({ user, body: {}, params: {}, ...req }, res);
  return res;
}
const editar = (exp, body) => llamar(ctrl.update, { params: { id: String(exp._id) }, body });

const DECLARADOS = {
  goods: [{ itemNumber: 1, description: 'Otra cosa', quantity: 1, invoiceValue: 1 }],
  client: { companyName: 'Otra SL', nif: 'B87654321' },
  exporter: { companyName: 'Otro' },
  importer: { companyName: 'Otro' },
  consignee: { companyName: 'Otro' },
  representative: { representationType: 'indirect' },
  transport: { vehicleId: 'OTRO' },
  incoterm: { code: 'EXW' }
};

describe('datos declarados', () => {
  test.each(Object.entries(DECLARADOS))('con MRN vigente no se cambia: %s', async (campo, valor) => {
    const exp = await presentada();
    const r = await editar(exp, { [campo]: valor, internalNotes: 'nota' });
    expect(r.statusCode).toBe(409);
    expect(r.body).toMatchObject({ success: false, code: 'DECLARACION_YA_PRESENTADA', mrn: MRN });
    expect(r.body.error).toContain(MRN);
    const despues = await Expedition.findById(exp._id).lean();
    expect(despues.goods[0].description).toBe('Café');
    expect(despues.client.companyName).toBe('Importadora SL');
    expect(despues.internalNotes).toBeUndefined();
  });

  test('lo que no se declara se sigue cambiando', async () => {
    const exp = await presentada();
    const cambios = {
      internalNotes: 'Llamar', clientNotes: 'Todo en orden', priority: 'urgent',
      clientReference: 'PED-1', supplierReference: 'PROV-1', assignedTo: String(new mongoose.Types.ObjectId())
    };
    expect((await editar(exp, cambios)).statusCode).toBe(200);
    const despues = await Expedition.findById(exp._id).lean();
    expect({ ...despues, assignedTo: String(despues.assignedTo) }).toMatchObject(cambios);
  });

  test.each([
    ['anulada', { cancelledAt: new Date() }],
    ['rechazada', { mrn: undefined, status: 'rejected' }],
    ['en borrador', { mrn: undefined, status: 'draft' }]
  ])('con la declaración %s se corrige', async (_caso, declaration) => {
    const exp = await presentada(declaration);
    expect((await editar(exp, { transport: { vehicleId: 'NUEVO' } })).statusCode).toBe(200);
    expect((await Expedition.findById(exp._id).lean()).transport.vehicleId).toBe('NUEVO');
  });
});

describe('las otras vías que cambian una partida', () => {
  test.each([
    ['clasificación sugerida', ctrl.applyTaricSuggestion, (e) => ({ params: { id: e._id, itemIndex: '0' }, body: { taricCode: '0901110000' } })],
    ['clasificación', applyClassification, (e) => ({ body: { expeditionId: e._id, itemIndex: 0, taricCode: '0901110000' } })],
    ['arancel de la AEAT', ctrl.applyAeatRates, (e) => ({ params: { id: e._id, goodId: String(e.goods[0]._id) } })],
    ['casilla 44', ctrl.setDocumentosC44, (e) => ({ params: { id: e._id, goodId: String(e.goods[0]._id) }, body: { documentos: [] } })],
    ['contingente', ctrl.setContingente, (e) => ({ params: { id: e._id, goodId: String(e.goods[0]._id) }, body: { fueraDeContingente: true } })],
    ['impuesto especial', ctrl.setImpuestoEspecial, (e) => ({ method: 'DELETE', params: { id: e._id, goodId: String(e.goods[0]._id) } })]
  ])('%s', async (_nombre, fn, peticion) => {
    const exp = await presentada();
    const r = await llamar(fn, peticion(exp));
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('DECLARACION_YA_PRESENTADA');
    expect(mockConsultar).not.toHaveBeenCalled();
    expect((await Expedition.findById(exp._id).lean()).timeline).toHaveLength(exp.timeline.length);
  });
});

describe('estado del expediente', () => {
  test.each(['declaration_draft', 'declaration_submitted', 'green_channel', 'orange_channel', 'red_channel', 'levante', 'completed'])(
    'no se declara a mano «%s» sin haber presentado', async (status) => {
      const exp = await crear();
      const r = await editar(exp, { status });
      expect(r.statusCode).toBe(409);
      expect(r.body.code).toBe('ESTADO_NO_PERMITIDO');
      expect((await Expedition.findById(exp._id).lean()).status).toBe('draft');
    });

  test.each(['draft', 'cancelled', 'levante', 'on_hold'])('ya presentada no pasa a «%s»', async (status) => {
    const exp = await presentada();
    expect((await editar(exp, { status })).statusCode).toBe(409);
    expect((await Expedition.findById(exp._id).lean()).status).toBe('green_channel');
  });

  test('ya presentada se puede dar por completada', async () => {
    const exp = await presentada();
    expect((await editar(exp, { status: 'completed' })).statusCode).toBe(200);
    expect((await Expedition.findById(exp._id).lean()).status).toBe('completed');
  });

  test('los estados de preparación se siguen fijando, y repetir el actual no molesta', async () => {
    const exp = await crear();
    expect((await editar(exp, { status: 'pending_documents' })).statusCode).toBe(200);
    expect((await editar(exp, { status: 'on_hold' })).statusCode).toBe(200);
    const enCanal = await presentada();
    expect((await editar(enCanal, { status: 'green_channel', internalNotes: 'x' })).statusCode).toBe(200);
  });
});
