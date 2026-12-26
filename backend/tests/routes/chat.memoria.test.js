/** El historial del asistente llega al servicio y no se mezcla entre peticiones. */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../../src/middleware/auth', () => ({ auth: (req, res, next) => { req.user = { _id: 'u1' }; next(); } }));
jest.mock('../../src/services/aiService', () => ({ askLuci: jest.fn() }));

const express = require('express');
const request = require('supertest');
const aiService = require('../../src/services/aiService');

const app = express();
app.use(express.json());
app.use('/api/chat', require('../../src/routes/chat'));

describe('POST /api/chat/ask-luci', () => {
  beforeEach(() => aiService.askLuci.mockReset().mockResolvedValue({ message: 'ok' }));

  test('pasa el historial de la peticion y ninguno a la siguiente', async () => {
    const history = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }];
    await request(app).post('/api/chat/ask-luci').send({ question: 'c', history }).expect(200);
    await request(app).post('/api/chat/ask-luci').send({ question: 'd' }).expect(200);
    expect(aiService.askLuci.mock.calls).toEqual([['c', 'es', history], ['d', 'es', []]]);
  });

  test('rechaza una pregunta que no es texto', async () => {
    await request(app).post('/api/chat/ask-luci').send({ question: { a: 1 } }).expect(400);
  });
});
