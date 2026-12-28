/** Si Claude falla, la clasificación sigue en segundo plano con el modelo local. */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const aiService = require('../../src/services/aiService');
const { TaricCode, Expedition } = require('../../src/models');
const { suggestTaricCode, leerSugerenciaPendiente } = require('../../src/controllers/classificationController');
const { MAX_POR_USUARIO, conPlazo } = require('../../src/services/trabajosRespaldo');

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
    aiService.modeloRespaldo = { url: 'http://local', modelo: 'qwen' };
    jest.spyOn(aiService, 'classifyProduct').mockRejectedValue(new Error('sin saldo'));
    jest.spyOn(TaricCode, 'findOne').mockResolvedValue(null);
  });
  afterEach(() => { aiService.modeloRespaldo = null; jest.restoreAllMocks(); });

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

  test('con el modelo local antes que Bedrock: Bedrock solo contesta si el local falla o está ocupado', async () => {
    aiService.localAntesDeBedrock = true;
    try {
      const local = jest.spyOn(aiService, 'clasificarConRespaldo').mockResolvedValueOnce({ suggestions: [{ code: '9202903000' }], respaldoLocal: true });
      const primera = await pedir();
      await vaciarCola();
      expect(leer(primera.cuerpo.data.trabajo).cuerpo.data.respaldoLocal).toBe(true);
      expect(aiService.classifyProduct).toHaveBeenCalledTimes(1);
      expect(aiService.classifyProduct).toHaveBeenCalledWith(expect.objectContaining({ sinBedrock: true }));

      local.mockRejectedValueOnce(new Error('caído'));
      aiService.classifyProduct.mockRejectedValueOnce(new Error('sin saldo')).mockResolvedValueOnce({ suggestions: [{ code: '9207901000' }] });
      const segunda = await pedir();
      await vaciarCola();
      expect(leer(segunda.cuerpo.data.trabajo).cuerpo.data.suggestions[0].code).toBe('9207901000');

      let soltar;
      local.mockImplementation(() => new Promise((r) => { soltar = r; }));
      for (let i = 0; i < MAX_POR_USUARIO; i += 1) await pedir();
      aiService.classifyProduct.mockRejectedValueOnce(new Error('sin saldo')).mockResolvedValueOnce({ suggestions: [{ code: '9207901000' }] });
      const tercera = await pedir();
      expect(tercera.cuerpo.data.suggestions[0].code).toBe('9207901000');
      await vaciarCola();
      local.mockResolvedValue({ suggestions: [] });
      soltar({ suggestions: [] });
      await vaciarCola();
    } finally { aiService.localAntesDeBedrock = false; }
  });

  test('una persona no puede ocupar toda la cola', async () => {
    const pendientes = [];
    jest.spyOn(aiService, 'clasificarConRespaldo').mockImplementation(() => new Promise((r) => { pendientes.push(r); }));
    for (let i = 0; i < MAX_POR_USUARIO; i += 1) expect((await pedir()).statusCode).toBe(202);
    expect((await pedir()).statusCode).toBe(503);
    expect((await pedir('otro')).statusCode).toBe(202);
    aiService.clasificarConRespaldo.mockResolvedValue({ suggestions: [] });
    pendientes[0]({ suggestions: [] });
    await vaciarCola();
  });

  test('no guarda la propuesta si la partida ha cambiado mientras tanto, pero la entrega', async () => {
    const empresa = 'b'.repeat(24);
    const antes = { _id: 'e1', tenantId: empresa, goods: [{ description: 'Guitarra de madera' }] };
    const despues = { ...antes, goods: [{ description: 'Otra cosa' }], save: jest.fn() };
    jest.spyOn(Expedition, 'findById').mockReturnValueOnce({ lean: () => Promise.resolve(antes) }).mockResolvedValue(despues);
    jest.spyOn(aiService, 'clasificarConRespaldo').mockResolvedValue({ suggestions: [{ code: '9202903000' }] });
    const res = respuesta();
    await suggestTaricCode({ body: { description: 'Guitarra de madera', expeditionId: 'e1', itemIndex: 0 }, user: { _id: 'u9', tenantId: empresa } }, res);
    expect(res.statusCode).toBe(202);
    await vaciarCola();
    expect(leer(res.cuerpo.data.trabajo, 'u9').cuerpo.data.suggestions[0].code).toBe('9202903000');
    expect(despues.save).not.toHaveBeenCalled();
  });

  test('si la IA principal se cuelga, se rinde antes que la pantalla', async () => {
    await expect(conPlazo(new Promise(() => {}), 10)).rejects.toThrow('sin respuesta');
    await expect(conPlazo(Promise.resolve('ok'), 10)).resolves.toBe('ok');
  });

  test('sin modelo de respaldo, el error de siempre', async () => {
    aiService.modeloRespaldo = null;
    expect((await pedir()).statusCode).toBe(500);
  });
});
