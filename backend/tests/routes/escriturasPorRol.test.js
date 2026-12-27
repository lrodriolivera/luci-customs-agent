/** Un `viewer` podía escribir en regímenes y garantías, y un supervisor no podía en requerimientos (26/12/2026). */
const express = require('express');
const request = require('supertest');

let mockRol;
jest.mock('../../src/middleware/auth', () => {
  const poner = (req, res, next) => { req.user = { _id: 'u', role: mockRol }; next(); };
  return { ...jest.requireActual('../../src/middleware/auth'), auth: poner, requireAuth: poner };
});
const mockControlador = () => new Proxy({}, {
  get: (_t, nombre) => (nombre === '__esModule' ? undefined : (req, res) => res.json({ metodo: String(nombre) }))
});
jest.mock('../../src/controllers/specialRegimeController', () => mockControlador());
jest.mock('../../src/controllers/guaranteeController', () => mockControlador());
jest.mock('../../src/controllers/requirementController', () => mockControlador());

const app = express();
app.use('/api/special-regimes', require('../../src/routes/specialRegimes'));
app.use('/api/guarantees', require('../../src/routes/guarantees'));
app.use('/api/requirements', require('../../src/routes/requirements'));

const post = (base, rutas) => rutas.map((r) => ['post', `/api/${base}${r}`]);
const ESCRITURAS = [
  ...post('special-regimes', ['', '/1/authorize', '/1/activate', '/1/link-guarantee', '/1/extension', '/1/discharge', '/1/goods', '/1/partial-exit']),
  ['put', '/api/special-regimes/1'], ['delete', '/api/special-regimes/1'], ['put', '/api/special-regimes/1/transit-status'],
  ...post('guarantees', ['', '/1/activate', '/1/renew', '/1/suspend', '/1/cancel', '/1/consume', '/1/release',
    '/1/link-expedition', '/1/release-expedition', '/1/document', '/1/alerts/2/acknowledge']),
  ['put', '/api/guarantees/1'],
  ...post('requirements', ['', '/1/response', '/1/submit', '/1/inspection/schedule', '/1/inspection/result', '/1/resolve',
    '/1/ai-response', '/1/ai/analyze-documents', '/1/ai/suggest-arguments', '/1/ai/analyze-risk', '/1/ai/full-analysis', '/1/ai/draft-response']),
  ['put', '/api/requirements/1'], ['put', '/api/requirements/1/items/2/provided']
];

test.each(ESCRITURAS)('%s %s: viewer 403; agent, supervisor y admin pasan', async (metodo, ruta) => {
  mockRol = 'viewer';
  await request(app)[metodo](ruta).expect(403);
  for (const rol of ['agent', 'supervisor', 'admin']) {
    mockRol = rol;
    await request(app)[metodo](ruta).expect(200);
  }
});

test.each([
  ['get', '/api/special-regimes'], ['get', '/api/special-regimes/1'], ['post', '/api/special-regimes/calculate-duties'],
  ['get', '/api/guarantees'], ['get', '/api/guarantees/1'], ['post', '/api/guarantees/calculate'],
  ['get', '/api/requirements'], ['get', '/api/requirements/1']
])('un viewer sigue consultando y calculando: %s %s', async (metodo, ruta) => {
  mockRol = 'viewer';
  await request(app)[metodo](ruta).expect(200);
});
