/**
 * Plazos e inspecciones dados de alta sin expediente (HUMO-09, d9a4d0).
 *
 * LUCI confirmaba el alta, pero se guardaban sin empresa y los listados filtran
 * por empresa: no volvian a verse. Ademas los contadores del panel solo sumaban
 * lo asignado al usuario y daban 0 con plazos vencidos debajo.
 */
jest.mock('../../src/config/logger', () => ({
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()
}));

const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const Deadline = require('../../src/models/Deadline');
const Expedition = require('../../src/models/Expedition');
const User = require('../../src/models/User');
const deadlineController = require('../../src/controllers/deadlineController');
const inspectionController = require('../../src/controllers/inspectionController');
const communicationController = require('../../src/controllers/inspectorCommunicationController');
const InspectorCommunication = require('../../src/models/InspectorCommunication');

usarBaseDeDatosEnMemoria();

const EMPRESA = new mongoose.Types.ObjectId();
const OTRA = new mongoose.Types.ObjectId();
let usuario;

const enDias = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

beforeEach(async () => {
  usuario = await User.create({
    email: 'agente@example.test', password: 'Prueba123456', name: 'Agente', tenantId: EMPRESA
  });
});

const res = () => {
  const r = { statusCode: 200 };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};
const llamar = async (handler, { body = {}, query = {}, params = {} } = {}) => {
  const r = res();
  await handler({ body, query, params, user: usuario }, r);
  return r;
};

const plazo = (extra = {}) => ({
  deadlineType: 'customs_storage', title: 'Almacenamiento', dueDate: enDias(0), ...extra
});

describe('plazos', () => {
  test('uno creado sin expediente aparece en la lista y en los contadores', async () => {
    const alta = await llamar(deadlineController.create, { body: plazo() });
    expect(alta.statusCode).toBe(201);

    const lista = await llamar(deadlineController.list);
    expect(lista.body.data.deadlines.map(d => d.title)).toEqual(['Almacenamiento']);

    const panel = await llamar(deadlineController.getDashboard);
    expect(panel.body.data.summary).toMatchObject({ dueToday: 1, totalPending: 1, overdue: 0 });
  });

  test('la empresa no se puede elegir desde la peticion', async () => {
    await llamar(deadlineController.create, { body: plazo({ tenantId: OTRA }) });
    const guardado = await Deadline.findOne({ title: 'Almacenamiento' });
    expect(String(guardado.tenantId)).toBe(String(EMPRESA));

    await llamar(deadlineController.update, { params: { id: guardado._id }, body: { tenantId: OTRA, title: 'Otro' } });
    const cambiado = await Deadline.findById(guardado._id);
    expect(String(cambiado.tenantId)).toBe(String(EMPRESA));
    expect(cambiado.title).toBe('Otro');
  });

  test('no se puede colgar un plazo del expediente de otra empresa', async () => {
    const id = new mongoose.Types.ObjectId();
    await Expedition.collection.insertOne({ _id: id, tenantId: OTRA });
    const alta = await llamar(deadlineController.create, { body: plazo({ references: { expeditionId: id } }) });
    expect(alta.statusCode).toBe(404);
    expect(await Deadline.findOne({ title: 'Almacenamiento' })).toBeNull();
  });

  test('un plazo que vencio sin tocarse cuenta como vencido y no como «proximas 48 h»', async () => {
    // insertOne: guardado como «pending» hace meses, sin pasar por el pre-save.
    await Deadline.collection.insertOne({
      ...plazo({ title: 'Viejo', dueDate: enDias(-150) }),
      category: 'other', status: 'pending', active: true, tenantId: EMPRESA
    });
    await llamar(deadlineController.create, { body: plazo({ title: 'Mañana', dueDate: enDias(1) }) });

    const { data } = (await llamar(deadlineController.getDashboard)).body;
    expect(data.overdue.map(d => d.title)).toEqual(['Viejo']);
    expect(data.overdue[0].status).toBe('overdue');
    expect(data.urgent.map(d => d.title)).toEqual(['Mañana']);
    expect(data.summary).toMatchObject({ overdue: 1, totalPending: 2 });

    const vencidos = await llamar(deadlineController.list, { query: { status: 'overdue' } });
    expect(vencidos.body.data.deadlines.map(d => d.title)).toEqual(['Viejo']);
  });
});

describe('inspecciones', () => {
  test('una creada sin expediente aparece en la lista y en los contadores', async () => {
    const alta = await llamar(inspectionController.create, {
      body: { inspectionType: 'physical', status: 'scheduled', location: { type: 'port', name: 'Puerto de Algeciras' }, scheduling: { scheduledDate: enDias(0) } }
    });
    expect(alta.body.error).toBeUndefined();

    const lista = await llamar(inspectionController.list);
    expect(lista.body.data.inspections).toHaveLength(1);

    const panel = await llamar(inspectionController.getDashboard);
    expect(panel.body.data.summary).toMatchObject({ totalPending: 1, scheduledToday: 1 });

    // Y su cita sale en Plazos.
    const plazos = await llamar(deadlineController.list);
    expect(plazos.body.data.deadlines).toHaveLength(1);
  });
});

describe('comunicaciones al inspector (HUMO-12)', () => {
  test('el contador de vencidas cuenta las mismas que se enseñan', async () => {
    await InspectorCommunication.collection.insertOne({
      tenantId: EMPRESA, communicationType: 'allegation', category: 'appeal', status: 'approved', active: true,
      subject: 'Alegación', deadlines: { submissionDeadline: enDias(-10), responseDeadline: enDias(-10) }
    });
    const { data } = (await llamar(communicationController.getDashboard)).body;
    expect(data.summary.overdue).toBe(data.overdue.length);
    expect(data.summary.overdue).toBe(1);
  });
});
