/** Asistente IA de regímenes especiales: la dirección no existía en el servidor (HUMO-10). */
jest.mock('../../src/services/aiService', () => ({ anthropic: {}, callClaude: jest.fn(), _extraerJsonString: (c) => c }));
const aiService = require('../../src/services/aiService');
const { recomendarRegimen, revisarRendimiento } = require('../../src/services/regimenAsesorService');

const OPERACION = { operation_type: 'transformation', description: 'Teñir tejido y reexportar', goods_description: 'Tejido de algodón' };
const contesta = (json) => aiService.callClaude.mockResolvedValueOnce({ content: typeof json === 'string' ? json : JSON.stringify(json) });

beforeEach(() => { aiService.anthropic = {}; aiService.callClaude.mockReset(); });

test('devuelve el régimen con su nombre y quita alternativas no reconocidas', async () => {
  contesta({ recommended_regime: '51', confidence: 90, reasoning: 'x', alternatives: [{ regime: '71', why: 'y' }, { regime: 'ZZ' }] });
  const r = await recomendarRegimen(OPERACION);
  expect(r).toMatchObject({ recommended_regime: '51', regime_name: 'Perfeccionamiento activo' });
  expect(r.alternatives).toEqual([{ regime: '71', why: 'y', name: 'Depósito aduanero' }]);
});

test('no inventa: régimen desconocido o respuesta ilegible son un error', async () => {
  contesta({ recommended_regime: '99' });
  await expect(recomendarRegimen(OPERACION)).rejects.toMatchObject({ status: 502 });
  contesta('no es json');
  await expect(recomendarRegimen(OPERACION)).rejects.toMatchObject({ status: 502 });
});

test('datos incompletos 400 y sin IA configurada 503', async () => {
  await expect(recomendarRegimen({})).rejects.toMatchObject({ status: 400 });
  await expect(revisarRendimiento({})).rejects.toMatchObject({ status: 400 });
  aiService.anthropic = null;
  await expect(recomendarRegimen(OPERACION)).rejects.toMatchObject({ status: 503 });
});

test('revisa el rendimiento', async () => {
  contesta({ yield_rate_valid: true, confidence: 80, suggested_yield_rate: 85 });
  await expect(revisarRendimiento({ input_goods: [], output_goods: [] })).resolves.toMatchObject({ yield_rate_valid: true });
  contesta({});
  await expect(revisarRendimiento({ input_goods: [], output_goods: [] })).rejects.toMatchObject({ status: 502 });
});
