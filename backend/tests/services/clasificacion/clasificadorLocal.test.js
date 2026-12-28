/** Clasificacion con el modelo de respaldo: textos legales delante y solo codigos reales. */
jest.mock('../../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../../../src/models/TaricCode', () => ({ find: jest.fn() }));

const TaricCode = require('../../../src/models/TaricCode');
const logger = require('../../../src/config/logger');
const { clasificarConModeloLocal } = require('../../../src/services/clasificacion/clasificadorLocal');
const { construirCatalogo, listaDePartidas, textosLegales, notasVigentes, seccionDe } = require('../../../src/services/clasificacion/nomenclatura');

const CUERDA = 'INSTRUMENTOS MUSICALES > Los demás instrumentos musicales de cuerda > Los demás';
const HOJAS = [
  { code: '9202903000', legalDescription: `${CUERDA} > Guitarras`, description: { es: 'Guitarras' } },
  { code: '9202908000', legalDescription: `${CUERDA} > Los demás`, description: { es: 'Los demás' } },
  { code: '9207901000', legalDescription: 'INSTRUMENTOS MUSICALES > Instrumentos eléctricos > Los demás > Guitarras', description: { es: 'Guitarras' } }
];
const MODELO = { url: 'http://local', modelo: 'qwen' };

/** Respuesta SSE partida en trozos arbitrarios, como llega por la red. */
function flujo(objeto, fin = 'stop') {
  const json = JSON.stringify(objeto);
  const eventos = [json.slice(0, 9), json.slice(9)].map((content) => ({ choices: [{ delta: { content } }] }));
  const bytes = Buffer.from([...eventos, { choices: [{ delta: {}, finish_reason: fin }] }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n');
  const trozos = [];
  for (let i = 0; i < bytes.length; i += 17) trozos.push(bytes.subarray(i, i + 17));
  return { ok: true, body: (async function* () { yield* trozos; })() };
}

describe('clasificador local', () => {
  const original = global.fetch;
  const enviado = (n) => JSON.parse(global.fetch.mock.calls[n][1].body);
  const responder = (...r) => { global.fetch = jest.fn(); r.forEach((x) => global.fetch.mockResolvedValueOnce(x)); };

  beforeEach(() => {
    TaricCode.find.mockReturnValue({ sort: () => ({ lean: () => Promise.resolve(HOJAS) }) });
  });
  afterAll(() => { global.fetch = original; });

  test('estudia las partidas propuestas con sus notas legales y sus códigos', async () => {
    responder(flujo({ partidas: ['92.02', '9207', '0000'] }), flujo({ code: '9202903000', alternativa: '9207901000', confidence: 85, reasoning: 'La caja de resonancia produce el sonido.', nota_aplicada: 'RGI 1', falta: null }));
    const r = await clasificarConModeloLocal(MODELO, { description: 'Guitarra electroacústica', additionalInfo: { material: 'madera' } });

    expect(enviado(0).chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(enviado(0).messages[0].content).toContain('9202 Los demás instrumentos musicales de cuerda');
    const eleccion = enviado(1);
    expect(eleccion).toMatchObject({ thinking_budget_tokens: 2500, chat_template_kwargs: { enable_thinking: true } });
    expect(eleccion.messages[1].content).toContain('Guitarra electroacústica\nMaterial: madera');
    expect(eleccion.messages[1].content).toContain('NOTAS DEL CAPITULO 92');
    expect(eleccion.messages[1].content).toContain('[9202903000] Guitarras');
    expect(r).toMatchObject({ respaldoLocal: true, additionalInfoNeeded: [], suggestions: [{ code: '9202903000', confidence: 85, verified: true }] });
    expect(r.suggestions[0].reasoning).toContain('Base legal: RGI 1');
    expect(r.warnings.join(' ')).toMatch(/modelo de respaldo.*Otro código posible: 9207901000/);
    expect(r.warnings.join(' ')).not.toContain('insuficiente');
  });

  test('con prendas recuerda la nota 9 (sin sexo, las de mujer); con lo demás, no (H1-42)', async () => {
    TaricCode.find.mockReturnValue({ sort: () => ({ lean: () => Promise.resolve([...HOJAS, { code: '6210300010', legalDescription: 'PRENDAS > Las demás prendas > Anoraks', description: { es: 'Anoraks' } }]) }) });
    jest.useFakeTimers({ now: Date.now() + 86400000, doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] }); // caduca el catalogo guardado
    responder(flujo({ partidas: ['6210'] }), flujo({ code: '6210300010', confidence: 72 }), flujo({ partidas: ['9202'] }), flujo({ code: '9202908000', confidence: 72 }));
    await clasificarConModeloLocal(MODELO, { description: 'Chaqueta' });
    await clasificarConModeloLocal(MODELO, { description: 'Instrumento' });
    jest.useRealTimers();
    expect(enviado(1).messages[1].content).toContain('la nota 9 manda clasificarla con las de mujer');
    expect(enviado(3).messages[1].content).not.toContain('la nota 9 manda');
  });

  test('con menos de 80 de confianza pide comparar', async () => {
    responder(flujo({ partidas: ['9202'] }), flujo({ code: '9202908000', confidence: 72, falta: 'si es una guitarra' }));
    const r = await clasificarConModeloLocal(MODELO, { description: 'Instrumento' });
    expect(r.warnings.join(' ')).toContain('insuficiente');
    expect(r.additionalInfoNeeded).toEqual(['si es una guitarra']);
  });

  test('un código inventado se devuelve una vez; si insiste, falla', async () => {
    responder(flujo({ partidas: ['9202'] }), flujo({ code: '9202999999' }), flujo({ code: '9202903000', confidence: 80 }));
    expect((await clasificarConModeloLocal(MODELO, { description: 'x' })).suggestions[0].code).toBe('9202903000');
    expect(enviado(2).messages[1].content).toContain('9202999999, no existe en la lista');

    responder(flujo({ partidas: ['9202'] }), flujo({ code: '1' }), flujo({ code: '2' }));
    await expect(clasificarConModeloLocal(MODELO, { description: 'x' })).rejects.toThrow('no eligio un codigo');
  });

  test('falla si no propone partidas reales, si se corta o si el servidor da error', async () => {
    responder(flujo({ partidas: ['0000'] }));
    await expect(clasificarConModeloLocal(MODELO, { description: 'x' })).rejects.toThrow('ninguna partida');
    responder(flujo({ partidas: ['9202'] }, 'length'));
    await expect(clasificarConModeloLocal(MODELO, { description: 'x' })).rejects.toThrow('cortada');
    responder({ ok: false, status: 503 });
    await expect(clasificarConModeloLocal(MODELO, { description: 'x' })).rejects.toThrow('503');
  });
});

describe('nomenclatura', () => {
  test('cada capítulo cae en su sección', () => {
    expect(['01', '05', '06', '39', '40', '63', '64', '85', '95', '97'].map(seccionDe)).toEqual(['I', 'I', 'II', 'VII', 'VII', 'XI', 'XII', 'XVI', 'XX', 'XXI']);
  });

  test('las notas son las del año en curso y avisa si no las tiene', () => {
    expect(notasVigentes(new Date(2026, 11, 31))).not.toBe(notasVigentes(new Date(2027, 0, 1)));
    expect(Object.keys(notasVigentes(new Date(2027, 0, 1)))).toHaveLength(119);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(notasVigentes(new Date(2028, 0, 1))).toBe(notasVigentes(new Date(2027, 0, 1)));
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('2028'));
  });

  test('la lista tiene una línea por partida y los textos no pasan del máximo', () => {
    const catalogo = construirCatalogo(HOJAS);
    expect(listaDePartidas(catalogo).split('\n')).toHaveLength(2);
    expect(textosLegales(catalogo, ['9202', '9207']).length).toBeLessThanOrEqual(130000);
  });

  describe('notas explicativas de la nomenclatura combinada', () => {
    const naranja = (code, texto) => ({ code, legalDescription: `FRUTAS > Agrios (cítricos) frescos o secos > Naranjas dulces, frescas > ${texto}`, description: { es: texto } });

    test('entrega las de los códigos vigentes de la partida en estudio', () => {
      const textos = textosLegales(construirCatalogo([naranja('0805102490', 'Naranjas blancas'), naranja('0805102890', 'Las demás')]), ['0805']);
      expect(textos).toMatch(/0805 10 24: Naranjas blancas[^]*«Valencia late»/);
      expect(textos).toContain('0805 10 22 a 0805 10 28: Naranjas dulces, frescas');
      expect(textos).not.toContain('Clementinas');
      expect(textos.indexOf('NOTAS EXPLICATIVAS')).toBeGreaterThan(textos.indexOf('PARTIDA 0805'));
    });

    test('no entrega ninguna si la partida no las tiene', () => {
      expect(textosLegales(construirCatalogo([{ code: '9999000000', legalDescription: 'X > Y', description: { es: 'Y' } }]), ['9999'])).not.toContain('NOTAS EXPLICATIVAS');
    });
  });
});
