/** El PDF de un tránsito se abría sin ser su propietario, al revés que el resto de sus rutas (26/12/2026). */
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

let mockUser;
jest.mock('../../src/middleware/auth', () => ({
  ...jest.requireActual('../../src/middleware/auth'),
  requireAuth: (req, res, next) => { req.user = mockUser; next(); }
}));
const pdfGenerator = require('../../src/services/pdfGenerator');
const { Transit } = require('../../src/models');

const app = express();
app.use('/api/transit', require('../../src/routes/transit'));

usarBaseDeDatosEnMemoria();

const id = () => new mongoose.Types.ObjectId();
const EMPRESA = id();
const propietario = { _id: id(), tenantId: EMPRESA, role: 'agent' };

// Directo a la colección: solo importa de quién es el tránsito.
async function crear(datos = {}) {
  const { insertedId } = await Transit.collection.insertOne({ reference: 'T-1', owner: propietario._id, tenantId: EMPRESA, ...datos });
  return insertedId;
}
const pdf = (transito, user) => { mockUser = user; return request(app).get(`/api/transit/${transito}/pdf`); };

beforeEach(() => { jest.spyOn(pdfGenerator, 'generateNCTSPDF').mockResolvedValue(Buffer.from('%PDF-1.4')); });
afterEach(() => jest.restoreAllMocks());

test('su propietario lo abre', async () => {
  const r = await pdf(await crear(), propietario).expect(200);
  expect(r.headers['content-type']).toBe('application/pdf');
});

test('su propietario abre un tránsito antiguo sin empresa', async () => {
  await pdf(await crear({ tenantId: undefined }), propietario).expect(200);
});

test.each([
  ['de otra empresa, un tránsito antiguo sin empresa', { tenantId: undefined }, id()],
  ['de otra empresa', {}, id()],
  ['de la misma empresa que no es su propietario', {}, EMPRESA]
])('no lo abre un usuario %s', async (_caso, datos, tenantId) => {
  await pdf(await crear(datos), { _id: id(), tenantId, role: 'agent' }).expect(404);
  expect(pdfGenerator.generateNCTSPDF).not.toHaveBeenCalled();
});

test('un identificador no válido no es un error del servidor', async () => {
  await pdf('no-es-un-id', propietario).expect(404);
});
