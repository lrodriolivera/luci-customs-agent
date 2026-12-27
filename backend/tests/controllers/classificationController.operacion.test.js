/**
 * Contrato de POST /api/classification/suggest con el sentido de la operacion
 * (UAT por IA, 26/Dic/2026): `operationType` («import» o «export») y
 * `destinationCountry` (codigo de pais de 2 letras), opcionales y en la raiz.
 */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../../src/services/aiService', () => ({ classifyProduct: jest.fn() }));

const express = require('express');
const request = require('supertest');
const aiService = require('../../src/services/aiService');
const { suggestTaricCode } = require('../../src/controllers/classificationController');
const { classificationValidators } = require('../../src/middleware/validators');

const app = express();
app.use(express.json());
app.post('/suggest', classificationValidators.suggest, suggestTaricCode);

const enviar = (extra) => request(app).post('/suggest').send({ description: 'Vacuna contra la gripe', ...extra });

describe('clasificar indicando la operacion', () => {
  beforeEach(() => {
    aiService.classifyProduct.mockReset().mockResolvedValue({ suggestions: [], warnings: [], additionalInfoNeeded: [] });
  });

  test('pasa al clasificador la exportacion y el pais de destino', async () => {
    await enviar({ operationType: 'export', destinationCountry: 'ma' }).expect(200);
    expect(aiService.classifyProduct).toHaveBeenCalledWith(expect.objectContaining({ operationType: 'export', destinationCountry: 'MA' }));
  });

  test('son opcionales: sin ellos, o vacios, tambien clasifica', async () => {
    await enviar({}).expect(200);
    await enviar({ operationType: 'import', destinationCountry: '' }).expect(200);
    expect(aiService.classifyProduct).toHaveBeenCalledTimes(2);
  });

  test.each([{ operationType: 'transit' }, { destinationCountry: 'Marruecos' }])('rechaza %o', async (extra) => {
    await enviar(extra).expect(400);
    expect(aiService.classifyProduct).not.toHaveBeenCalled();
  });
});
