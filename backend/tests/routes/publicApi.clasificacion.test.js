/** Los avisos y sugerencias de la IA llegan a la API publica y a la pantalla. */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../../src/middleware/apiKeyAuth', () => ({
  authenticateApiKey: (req, res, next) => next(),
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
