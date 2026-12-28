/** El modelo de respaldo cuela a veces palabras en chino: se cambian por su traduccion. */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const { preguntar, preguntarJson } = require('../../src/services/modeloLocal');

const MODELO = { url: 'http://local', modelo: 'qwen' };
const flujo = (texto) => ({
  ok: true,
  body: (async function* () {
    yield Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { content: texto }, finish_reason: 'stop' }] })}\n\n`);
  })()
});

describe('modelo local', () => {
  const original = global.fetch;
  const responder = (...textos) => { global.fetch = jest.fn(); textos.forEach((t) => global.fetch.mockResolvedValueOnce(flujo(t))); };
  afterAll(() => { global.fetch = original; });

  test('traduce la palabra en chino sin romper el JSON', async () => {
    responder('{"motivo":"Evita discrepancias y可能的 retención","otro":"no满足"}', '{"palabras":["y posible","no \\"cumple\\""]}');
    await expect(preguntarJson(MODELO, 's', 'u', { maxTokens: 10 })).resolves.toEqual({ motivo: 'Evita discrepancias y posible retención', otro: 'no cumple' });
    expect(global.fetch.mock.calls[1][1].body).toContain('可能的');
  });

  test('no rompe los saltos de línea del JSON ni deja restos si una palabra contiene a otra', async () => {
    responder('{"motivo":"a\\n海关 b 中 c 中国 d"}', '{"palabras":["aduana","medio","China"]}');
    await expect(preguntarJson(MODELO, 's', 'u', { maxTokens: 10 })).resolves.toEqual({ motivo: 'a\naduana b medio c China d' });
  });

  test('si no hay traducción válida, quita los caracteres', async () => {
    responder('Evita y可能的 retención', 'esto no es JSON');
    await expect(preguntar(MODELO, 's', 'u', { maxTokens: 10 })).resolves.toBe('Evita y retención');
    responder('Evita y可能的 retención', '{"palabras":["可能的"]}');
    await expect(preguntar(MODELO, 's', 'u', { maxTokens: 10 })).resolves.not.toMatch(/[\u4e00-\u9fff]/);
  });

  test('respeta el chino que venía en la pregunta y no gasta otra llamada', async () => {
    responder('El fabricante es 华为.');
    await expect(preguntar(MODELO, 's', 'Factura de 华为', { maxTokens: 10 })).resolves.toBe('El fabricante es 华为.');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
