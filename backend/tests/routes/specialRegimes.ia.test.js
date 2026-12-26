/** El asistente de regimenes fallaba siempre: su ruta no existia (UAT por IA, 26/Dic/2026). */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../../src/middleware/auth', () => ({
  ...jest.requireActual('../../src/middleware/auth'),
  requireAuth: (req, res, next) => {
    if (!req.headers.authorization) return res.status(401).json({ success: false });
    req.user = { _id: req.headers.authorization };
    return next();
  }
}));

const express = require('express');
const request = require('supertest');
const aiService = require('../../src/services/aiService');

const app = express();
app.use(express.json());
app.use('/api/special-regimes', require('../../src/routes/specialRegimes'));
const OPERACION = { operation_type: 'transformation', description: 'Teñir y reexportar', goods_description: 'Tejido de algodón', will_reexport: true };
const enviar = (ruta, cuerpo) => request(app).post(`/api/special-regimes/ai/${ruta}`).set('Authorization', 'Bearer x').send(cuerpo);

describe('asistente de regímenes', () => {
  let llamada;
  const { anthropic } = aiService;
  beforeEach(() => { aiService.anthropic = {}; llamada = jest.spyOn(aiService, 'callClaude'); });
  afterEach(() => { aiService.anthropic = anthropic; jest.restoreAllMocks(); });

  test('recomienda un régimen con los datos de la operación', async () => {
    llamada.mockResolvedValue({ content: '```json\n{"recommended_regime":"51","confidence":88}\n```' });
    const r = await enviar('advise', OPERACION).expect(200);
    expect(r.body).toEqual({ success: true, data: { recommended_regime: '51', confidence: 88, regime_name: 'Perfeccionamiento activo', alternatives: [] } });
    expect(llamada.mock.calls[0][2]).toContain('Tejido de algodón');
    expect(llamada.mock.calls[0][2]).toContain('¿Se reexportará?: Sí');
    expect(llamada.mock.calls[0][2]).toContain('País de destino: Sin datos');
  });

  test('valida la tasa de rendimiento', async () => {
    llamada.mockResolvedValue({ content: '{"yield_rate_valid":false,"suggested_yield_rate":80}' });
    const r = await enviar('validate-yield', { input_goods: [{ description: 'Acero', quantity: 100, unit: 'KGM' }], output_goods: [], proposed_yield_rate: 99 }).expect(200);
    expect(r.body.data.yield_rate_valid).toBe(false);
    expect(llamada.mock.calls[0][2]).toContain('Acero');
  });

  test.each([['texto sin formato'], ['{"confidence":70}']])('no inventa un régimen si la respuesta no vale: %s', async (content) => {
    llamada.mockResolvedValue({ content });
    const r = await enviar('advise', OPERACION).expect(502);
    expect(r.body.success).toBe(false);
    expect(r.body.data).toBeUndefined();
  });

  test('exige sesión', async () => {
    await request(app).post('/api/special-regimes/ai/advise').send({}).expect(401);
  });
});

describe('topes', () => {
  test('un usuario agota su cupo de IA sin afectar a otro', async () => {
    const pedir = (usuario) => request(app).post('/api/special-regimes/ai/advise').set('Authorization', usuario).send({});
    let ultima;
    for (let i = 0; i < 41; i++) ultima = await pedir('insistente');
    expect(ultima.status).toBe(429);
    expect((await pedir('otra')).status).not.toBe(429);
  });

  test('calculate-duties limita la lista de mercancías', async () => {
    const servicio = require('../../src/services/specialRegimeService');
    const calculo = jest.spyOn(servicio, 'derechosSuspendidos').mockResolvedValue({ tariff: 1, vat: 0, excise: 0, total: 1 });
    const calcular = (n) => request(app).post('/api/special-regimes/calculate-duties').set('Authorization', 'x')
      .send({ regimeCode: '51', goods: Array(n).fill({ customsValue: 1 }) });
    const r = await calcular(1000).expect(400);
    expect(r.body.error).toMatch(/hasta 999/);
    expect(calculo).not.toHaveBeenCalled();
    expect((await calcular(999).expect(200)).body.data.totals.tariff).toBe(999);
  });
});
