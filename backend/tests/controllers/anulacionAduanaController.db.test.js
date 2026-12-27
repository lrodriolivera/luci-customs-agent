/**
 * «Marcar como anulada por la aduana»: la aduana anula fuera de LUCI una
 * declaracion activada y la agencia lo registra para poder presentar otra.
 */
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

let mockUser;
jest.mock('../../src/middleware/auth', () => ({
  ...jest.requireActual('../../src/middleware/auth'),
  auth: (req, _res, next) => { req.user = mockUser; next(); }
}));

const { Expedition } = require('../../src/models');

usarBaseDeDatosEnMemoria();

const MRN = '26ES002801I01BMDR0';
const VALIDO = { motivo: 'Resolución de la aduana de 26/12/2026', confirmar: true };
const usuario = (extra = {}) => ({ _id: new mongoose.Types.ObjectId(), tenantId: new mongoose.Types.ObjectId(), role: 'operator', name: 'Agente', permissions: { canApproveDeclarations: true }, ...extra });

const crear = (declaration, tenantId = mockUser.tenantId) => Expedition.create({
  tenantId, createdBy: mockUser._id, operationType: 'import', transportMode: 'maritime', status: 'green_channel',
  client: { companyName: 'Importadora SL', nif: 'B12345678' },
  goods: [{ itemNumber: 1, description: 'Cafe', quantity: 10, invoiceValue: 1000, taricCode: '0901210000' }],
  declaration: { type: 'H1', status: 'submitted', mrn: MRN, lrn: 'LRN1', ...declaration }
});

const app = () => {
  const a = express();
  a.use(express.json());
  a.use('/api/declarations', require('../../src/routes/declarations'));
  return a;
};
const marcar = (exp, body = VALIDO) => request(app()).post(`/api/declarations/${exp._id}/anulada-por-aduana`).send(body);

beforeEach(() => { mockUser = usuario(); });

test('la marca como anulada y deja el MRN, el motivo y quién lo hizo en el historial', async () => {
  const exp = await crear({ aeatResponse: { servicio: 'CC415AV1', responseCode: '20' } });
  const res = await marcar(exp);
  expect(res.status).toBe(200);
  const g = await Expedition.findById(exp._id).lean();
  expect(g.status).toBe('cancelled');
  expect(g.declaration.cancelledAt).toBeInstanceOf(Date);
  expect(g.declaration.mrn).toBe(MRN);
  expect(g.timeline.at(-1)).toMatchObject({
    action: 'declaration_cancelled_by_customs', performedBy: 'Agente', userId: mockUser._id,
    metadata: { mrn: MRN, lrn: 'LRN1', motivo: VALIDO.motivo }
  });
});

test.each([
  ['sin motivo', { confirmar: true }, 'MOTIVO_OBLIGATORIO'],
  ['sin confirmar', { motivo: VALIDO.motivo }, 'CONFIRMACION_OBLIGATORIA']
])('%s responde 400 y no toca nada', async (_n, body, code) => {
  const exp = await crear();
  const res = await marcar(exp, body);
  expect(res.status).toBe(400);
  expect(res.body.code).toBe(code);
  expect((await Expedition.findById(exp._id)).declaration.cancelledAt).toBeUndefined();
});

test('sin permiso para presentar declaraciones responde 403', async () => {
  mockUser = usuario({ permissions: {} });
  expect((await marcar(await crear())).status).toBe(403);
});

test('no toca el expediente de otra agencia', async () => {
  const exp = await crear({}, new mongoose.Types.ObjectId());
  expect((await marcar(exp)).status).toBe(404);
  expect((await Expedition.findById(exp._id)).declaration.cancelledAt).toBeUndefined();
});

test('una predeclaración sin activar se anula ante la AEAT, no se marca', async () => {
  const res = await marcar(await crear({ aeatResponse: { servicio: 'CC415AV1', responseCode: '63' } }));
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('ANULABLE_POR_SERVICIO');
});

test('ya anulada: no se marca dos veces', async () => {
  const exp = await crear();
  await marcar(exp);
  const res = await marcar(exp);
  expect(res.status).toBe(409);
  expect((await Expedition.findById(exp._id)).timeline).toHaveLength(1);
});
