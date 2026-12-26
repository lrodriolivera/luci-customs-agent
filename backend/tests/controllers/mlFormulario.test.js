/**
 * ML con los datos tal como los manda la pantalla (la partida dentro de goods),
 * sin simular los servicios: HUMO-14.
 */
const ctrl = require('../../src/controllers/mlController');

const llamar = async (fn, body) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await fn({ body, user: { _id: 'u1', tenantId: 't1', role: 'agent' } }, res);
  return res.body;
};
const partida = (extra) => ({ originCountry: 'CN', goods: [{ taricCode: '6109100010', quantity: 10000, ...extra }] });

test('10.000 camisetas por 100 EUR no son riesgo 0', async () => {
  const barato = await llamar(ctrl.analyzeForFraud, partida({ customsValue: 100 }));
  expect(barato.riskScore).toBeGreaterThan(0);
  expect(barato.alerts.map(a => a.type)).toContain('undervaluation');
  expect((await llamar(ctrl.analyzeForFraud, partida({ customsValue: 40000 }))).riskScore).toBe(0);
});

test('con el peso se compara el valor por kilo', async () => {
  const r = await llamar(ctrl.analyzeForFraud, partida({ customsValue: 100, weight: 1500 }));
  expect(r.alerts.map(a => a.indicator)).toContain('value_below_market');
});

test('con varias partidas no se queda en la primera', async () => {
  const bien = partida({ customsValue: 40000 }).goods[0];
  const mal = partida({ customsValue: 100 }).goods[0];
  const r = await llamar(ctrl.analyzeForFraud, { originCountry: 'CN', goods: [bien, mal] });
  expect(r.riskScore).toBeGreaterThan(0);
});

test('el circuito predicho es el mas probable y las probabilidades suman 100', async () => {
  for (const customsValue of [100, 20000, 60000, 200000, 900000]) {
    for (const originCountry of ['CN', 'DE', 'US', 'MX']) {
      const { prediction } = await llamar(ctrl.predictChannel, { originCountry, goods: [{ taricCode: '8517130000', customsValue }] });
      const p = prediction.probabilities;
      expect(Object.values(p).reduce((a, b) => a + b, 0)).toBe(100);
      expect(p[prediction.predictedChannel]).toBe(Math.max(...Object.values(p)));
      expect(prediction.riskScore).toBeLessThanOrEqual(100);
    }
  }
});

test('no afirma que faltan documentos si nadie ha dicho cuales hay', async () => {
  const r = await llamar(ctrl.generateRecommendations, { operation: partida({ customsValue: 5000 }) });
  expect(r.recommendations.map(x => x.type)).not.toContain('missing_documents');
  expect(r.recommendations.map(x => x.type)).toContain('documents_check');
});
