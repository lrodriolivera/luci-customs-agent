/** Un `viewer` podía crear, enviar y borrar tránsitos (UAT por IA, 26/Dic/2026). */
const express = require('express');
const request = require('supertest');

let mockRol;
jest.mock('../../src/middleware/auth', () => ({
  ...jest.requireActual('../../src/middleware/auth'),
  requireAuth: (req, res, next) => { req.user = { _id: 'u', role: mockRol }; next(); }
}));
jest.mock('../../src/controllers/transitController', () => new Proxy({}, {
  get: (_t, nombre) => (nombre === '__esModule' ? undefined : (req, res) => res.json({ metodo: String(nombre) }))
}));

const app = express();
app.use('/api/transit', require('../../src/routes/transit'));

const ESCRITURAS = [
  ['post', ''], ['put', '/1'], ['delete', '/1'],
  ...['submit', 'present', 'amend', 'invalidate', 'release-departure', 'start', 'transit-office', 'incidents', 'arrival',
    'control', 'release-goods', 'complete', 'enquiry', 'unloading', 'ai/apply-suggestion'].map((r) => ['post', `/1/${r}`])
];

test.each(ESCRITURAS)('%s %s: viewer 403; agent, supervisor y admin pasan', async (metodo, ruta) => {
  mockRol = 'viewer';
  await request(app)[metodo](`/api/transit${ruta}`).expect(403);
  for (const rol of ['agent', 'supervisor', 'admin']) {
    mockRol = rol;
    await request(app)[metodo](`/api/transit${ruta}`).expect(200);
  }
});

test('un viewer sigue pudiendo consultar', async () => {
  mockRol = 'viewer';
  await request(app).get('/api/transit').expect(200);
  await request(app).get('/api/transit/1').expect(200);
});
