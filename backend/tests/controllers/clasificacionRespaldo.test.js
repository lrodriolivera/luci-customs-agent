/** Si Claude falla, la clasificación sigue en segundo plano con el modelo local. */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const aiService = require('../../src/services/aiService');
const { TaricCode } = require('../../src/models');
const { suggestTaricCode, leerSugerenciaPendiente } = require('../../src/controllers/classificationController');
const { MAX_EN_COLA } = require('../../src/services/clasificacion/trabajosClasificacion');

const respuesta = () => {
  const res = { statusCode: 200 };
  res.status = jest.fn((c) => { res.statusCode = c; return res; });
  res.json = jest.fn((b) => { res.cuerpo = b; return res; });
  return res;
};
const pedir = async (user = 'u1') => {
  const res = respuesta();
  await suggestTaricCode({ body: { description: 'Guitarra de madera' }, user: { _id: user } }, res);
  return res;
};
const leer = (trabajo, user = 'u1') => {
  const res = respuesta();
  leerSugerenciaPendiente({ params: { trabajo }, user: { _id: user } }, res);
  return res;
};
const vaciarCola = () => new Promise((r) => { setTimeout(r, 20); });

describe('clasificación de respaldo', () => {
  beforeEach(() => {
    aiService.clasificadorLocal = { url: 'http://local', modelo: 'qwen' };
    jest.spyOn(aiService, 'classifyProduct').mockRejectedValue(new Error('sin saldo'));
    jest.spyOn(TaricCode, 'findOne').mockResolvedValue(null);
  });
  afterEach(() => { aiService.clasificadorLocal = null; jest.restoreAllMocks(); });

  test('responde 202, y después entrega el resultado solo a quien lo pidió', async () => {
    let terminar;
    jest.spyOn(aiService, 'clasificarConRespaldo').mockReturnValue(new Promise((r) => { terminar = r; }));
    const res = await pedir();
    expect(res.statusCode).toBe(202);
    const { trabajo } = res.cuerpo.data;
    expect(leer(trabajo).statusCode).toBe(202);
    terminar({ suggestions: [{ code: '9202903000', confidence: 85 }], warnings: ['respaldo'], respaldoLocal: true });
    await vaciarCola();
    expect(leer(trabajo).cuerpo.data).toMatchObject({ respaldoLocal: true, warnings: ['respaldo'], suggestions: [{ code: '9202903000' }] });
    expect(leer(trabajo, 'otro').statusCode).toBe(404);
  });

  test('un fallo del respaldo se dice y no bloquea al siguiente', async () => {
    jest.spyOn(aiService, 'clasificarConRespaldo').mockRejectedValueOnce(new Error('caído')).mockResolvedValueOnce({ suggestions: [] });
    const [a, b] = [await pedir(), await pedir()];
    await vaciarCola();
    expect(leer(a.cuerpo.data.trabajo).statusCode).toBe(502);
    expect(leer(b.cuerpo.data.trabajo).statusCode).toBe(200);
  });

  test('con la cola llena responde 503', async () => {
    const pendientes = [];
    jest.spyOn(aiService, 'clasificarConRespaldo').mockImplementation(() => new Promise((r) => { pendientes.push(r); }));
    for (let i = 0; i < MAX_EN_COLA; i += 1) expect((await pedir()).statusCode).toBe(202);
    expect((await pedir()).statusCode).toBe(503);
    aiService.clasificarConRespaldo.mockResolvedValue({ suggestions: [] });
    pendientes[0]({ suggestions: [] });
    await vaciarCola();
  });

  test('sin modelo de respaldo, el error de siempre', async () => {
    aiService.clasificadorLocal = null;
    expect((await pedir()).statusCode).toBe(500);
  });
});
