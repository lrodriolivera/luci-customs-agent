/** Un identificador de ENS con otra forma («new») es «no encontrada», no un 500. */
jest.mock('../../src/middleware/auth', () => {
  const pasa = (req, res, next) => { req.user = { _id: 'u1', role: 'operator' }; next(); };
  return { requireAuth: pasa, auth: pasa, requireRole: () => pasa };
});
const express = require('express');
const request = require('supertest');

test('GET /api/ens/new responde 404', async () => {
  const app = express();
  app.use('/api/ens', require('../../src/routes/ens'));
  const res = await request(app).get('/api/ens/new');
  expect(res.status).toBe(404);
  expect(res.body.error).toMatch(/no encontrada/);
});
