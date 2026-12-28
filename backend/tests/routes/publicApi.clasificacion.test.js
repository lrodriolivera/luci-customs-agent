/** Los avisos y sugerencias de la IA llegan a la API publica y a la pantalla. */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../../src/middleware/apiKeyAuth', () => ({
  authenticateApiKey: (req, res, next) => { req.apiKey = { _id: req.get('x-clave') || 'c1' }; next(); },
  requirePermission: () => (req, res, next) => next()
}));

const express = require('express');
const request = require('supertest');
const aiService = require('../../src/services/aiService');

test('POST /classify devuelve las sugerencias y los avisos', async () => {
  jest.spyOn(aiService, '_clasificar').mockResolvedValue({
    suggestions: [{ code: '8517130000', confidence: 90 }],
    warnings: ['Son varios artículos'],
    additionalInfoNeeded: ['Material']
  });
  const app = express();
  app.use(express.json());
  app.use('/', require('../../src/routes/publicApi'));

  const r = await request(app).post('/classify').send({ description: 'Teléfono' }).expect(200);
  const texto = JSON.stringify(r.body);
  expect(texto).toContain('8517130000');
  expect(texto).toContain('Son varios artículos');
  expect(texto).toContain('Material');
});

test('POST /calculate: fecha no válida es un 400 y en otra divisa no se compara el precio de entrada', async () => {
  const calculo = jest.spyOn(require('../../src/services/dutyCalculationService'), 'calculateDutiesWithAI').mockResolvedValue({});
  const app = express();
  app.use(express.json());
  app.use('/', require('../../src/routes/publicApi'));
  const cuerpo = { taricCode: '0702001007', countryOfOrigin: 'MA', customsValue: 6500, netWeight: 10000 };

  await request(app).post('/calculate').send({ ...cuerpo, date: '28/12/2026' }).expect(400);
  expect(calculo).not.toHaveBeenCalled();
  await request(app).post('/calculate').send({ ...cuerpo, currency: 'USD' }).expect(200);
  await request(app).post('/calculate').send({ ...cuerpo, currency: 'eur', date: '2026-10-05' }).expect(200);
  expect(calculo.mock.calls.map(([d]) => d.netWeight)).toEqual([undefined, 10000]);
});

describe('POST /classify cuando la IA principal no responde', () => {
  const respaldoDeAntes = aiService.modeloRespaldo;
  afterEach(() => { aiService.modeloRespaldo = respaldoDeAntes; });
  const servidor = () => {
    const app = express();
    app.use(express.json());
    app.use('/', require('../../src/routes/publicApi'));
    return app;
  };

  test('con respaldo contesta 202 y el resultado solo lo lee quien lo pidió', async () => {
    aiService.modeloRespaldo = { url: 'http://local', modelo: 'qwen' };
    jest.spyOn(aiService, '_clasificar').mockRejectedValue(new Error('sin saldo'));
    const respaldo = jest.spyOn(aiService, 'clasificarConRespaldo').mockResolvedValue({ suggestions: [{ code: '9401310000' }], respaldoLocal: true });
    const app = servidor();

    const { body } = await request(app).post('/classify').send({ description: 'Silla', material: 'madera' }).expect(202);
    expect(body.data.pendiente).toBe(true);
    const r = await request(app).get(`/classify/${body.data.trabajo}`).expect(200);
    expect(r.body.data).toEqual({ suggestions: [{ code: '9401310000' }], warnings: [], additionalInfoNeeded: [], respaldoLocal: true });
    expect(respaldo).toHaveBeenCalledWith({ description: 'Silla', additionalInfo: { material: 'madera', use: undefined, origin: undefined } });
    await request(app).get(`/classify/${body.data.trabajo}`).set('x-clave', 'otra').expect(404);
  });

  test('sin respaldo es un 500 que no enseña el error interno', async () => {
    aiService.modeloRespaldo = null;
    jest.spyOn(aiService, '_clasificar').mockRejectedValue(new Error('credit balance is too low'));
    const r = await request(servidor()).post('/classify').send({ description: 'Silla' }).expect(500);
    expect(JSON.stringify(r.body)).not.toContain('credit');
  });
});
