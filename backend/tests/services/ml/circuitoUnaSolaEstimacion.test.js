/**
 * HUMO-13 y HUMO-14: para los mismos portatiles de China el monitor de la AEAT
 * decia verde 60 % y ML Insights amarillo 42 % con verde 0 %.
 */
jest.mock('../../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const { predictChannel } = require('../../../src/services/ml/channelPredictionService');
const { estimarCircuito } = require('../../../src/services/analytics/estimacionCircuito');
const predictions = require('../../../src/services/analytics/predictionsService');

const CASOS = [
  ['CN', '8471300000', 50000],
  ['VN', '6109100010', 75000],
  ['US', '9503000000', 250000],
  ['DE', '', 0]
];

describe('una sola estimacion de circuito', () => {
  test.each(CASOS)('%s %s %d EUR: ML Insights y el monitor dicen lo mismo', async (originCountry, codigo, customsValue) => {
    const ml = predictChannel({ originCountry, taricCode: codigo, customsValue }).prediction;
    const monitor = (await predictions.predictChannel({ originCountry, commodityCode: codigo, customsValue }, { tenantId: null })).data;

    expect(ml.predictedChannel).toBe(monitor.predictedChannel);
    expect(ml.probabilities).toEqual(monitor.probabilities);
    expect(ml.riskScore).toBe(monitor.riskScore);
    expect(ml.riskFactors.map((f) => f.factor)).toEqual(monitor.factors.map((f) => f.factor));
    expect(ml.note).toMatch(/No es un modelo entrenado/);
  });

  test('no da por ausentes los documentos ni el historico que no se han pedido', () => {
    const { prediction } = predictChannel({ originCountry: 'US', taricCode: '9503000000', customsValue: 1000 });
    expect(prediction.riskFactors).toEqual([]);
    expect(JSON.stringify(prediction.recommendations)).not.toMatch(/factura|prueba de origen/);
  });

  test('si se informa de que falta la factura, el riesgo sube', () => {
    const op = { originCountry: 'US', customsValue: 1000 };
    const conFactura = predictChannel({ ...op, documents: [{ type: 'INVOICE' }] }).prediction;
    const sinFactura = predictChannel({ ...op, documents: [] }).prediction;
    expect(sinFactura.riskScore).toBeGreaterThan(conFactura.riskScore);
  });

  test('el riesgo queda entre 0 y 100', () => {
    expect(estimarCircuito({ oea: true }).riskScore).toBeGreaterThanOrEqual(0);
    expect(estimarCircuito({
      originCountry: 'CN', customsValue: 200000, weight: 1e6, commodityCode: '61', firstTimeImporter: true, documentsComplete: false
    }).riskScore).toBeLessThanOrEqual(100);
  });
});
