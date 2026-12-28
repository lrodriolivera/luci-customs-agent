/** El historial del asistente llega al servicio y no se mezcla entre peticiones. */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../../src/middleware/auth', () => ({ auth: (req, res, next) => { req.user = { _id: 'u1' }; next(); } }));
jest.mock('../../src/services/aiService', () => ({ askLuci: jest.fn(), askLuciConRespaldo: jest.fn() }));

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

describe('modelo de respaldo del asistente', () => {
  const preguntar = () => request(app).post('/api/chat/ask-luci').send({ question: '¿Plazo del depósito temporal?' });
  beforeEach(() => {
    aiService.modeloRespaldo = { url: 'http://local', modelo: 'qwen' };
    aiService.askLuci.mockReset().mockRejectedValue(new Error('sin saldo'));
    aiService.askLuciConRespaldo.mockReset().mockResolvedValue({ message: '90 días (CAU 149)', sources: [{ id: 'CAU 149' }], model: 'Qwen 4 (respaldo)' });
  });
  afterEach(() => { delete aiService.modeloRespaldo; });

  test('si Claude falla, responde 202 y luego entrega la respuesta', async () => {
    const { body } = await preguntar().expect(202);
    const r = await request(app).get(`/api/chat/ask-luci/${body.data.trabajo}`).expect(200);
    expect(r.body.data).toMatchObject({ answer: '90 días (CAU 149)', model: 'Qwen 4 (respaldo)', sources: [{ id: 'CAU 149' }] });
  });

  test('sin respaldo, error; trabajo desconocido, 404', async () => {
    await request(app).get('/api/chat/ask-luci/nada').expect(404);
    delete aiService.modeloRespaldo;
    await preguntar().expect(500);
  });

  describe('con el modelo local antes que Bedrock', () => {
    beforeEach(() => { aiService.localAntesDeBedrock = true; });
    afterEach(() => { delete aiService.localAntesDeBedrock; });

    test('la primera pregunta no pasa a Bedrock y contesta el modelo local', async () => {
      const { body } = await preguntar().expect(202);
      const r = await request(app).get(`/api/chat/ask-luci/${body.data.trabajo}`).expect(200);
      expect(r.body.data.model).toBe('Qwen 4 (respaldo)');
      expect(aiService.askLuci.mock.calls).toEqual([['¿Plazo del depósito temporal?', 'es', [], { sinBedrock: true }]]);
    });

    test('si el modelo local falla, contesta Bedrock', async () => {
      aiService.askLuciConRespaldo.mockRejectedValue(new Error('caído'));
      aiService.askLuci.mockRejectedValueOnce(new Error('sin saldo')).mockResolvedValueOnce({ message: 'desde Bedrock', sources: [], model: 'Claude' });
      const { body } = await preguntar().expect(202);
      const r = await request(app).get(`/api/chat/ask-luci/${body.data.trabajo}`).expect(200);
      expect(r.body.data.answer).toBe('desde Bedrock');
    });

    test('si el modelo local está ocupado, contesta Bedrock sin esperar', async () => {
      let soltar;
      aiService.askLuciConRespaldo.mockReturnValue(new Promise((r) => { soltar = r; }));
      await preguntar().expect(202);
      await preguntar().expect(202);
      aiService.askLuci.mockRejectedValueOnce(new Error('sin saldo')).mockResolvedValueOnce({ message: 'desde Bedrock' });
      const r = await preguntar().expect(200);
      expect(r.body.data.answer).toBe('desde Bedrock');
      soltar({ message: 'ok' });
    });
  });
});
