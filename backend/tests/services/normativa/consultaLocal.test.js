/** Consultas al modelo de respaldo: solo con articulos delante, y citados. */
jest.mock('../../../src/services/modeloLocal', () => ({ preguntar: jest.fn(), preguntarJson: jest.fn() }));

const { preguntar, preguntarJson } = require('../../../src/services/modeloLocal');
const { consultarModeloLocal, AVISO } = require('../../../src/services/normativa/consultaLocal');
const { articulo, indiceDeArticulos, buscarPorPalabras } = require('../../../src/services/normativa/articulos');

const MODELO = { url: 'http://local', modelo: 'qwen' };

describe('consultas al modelo de respaldo', () => {
  beforeEach(() => { preguntar.mockReset(); preguntarJson.mockReset(); });

  test('da los artículos elegidos, sin los inventados, y enlaza los citados', async () => {
    preguntarJson.mockResolvedValue({ tipo: 'normativa', articulos: ['CAU 149 · Plazo', 'CAU 99999'] });
    preguntar.mockResolvedValue('90 días (CAU 149).');
    const r = await consultarModeloLocal(MODELO, { pregunta: '¿Cuánto dura el depósito temporal?', historial: [null, { role: 'user', content: 'Hola' }], guiaDeUso: 'GUIA' });
    const [, sistema, usuario] = preguntar.mock.calls[0];
    expect(sistema).toContain('SOLO con los articulos facilitados');
    expect(usuario).toContain('### CAU 149 (Código Aduanero');
    expect(usuario).toContain('90 días');
    expect(usuario).toContain('Agente: Hola');
    expect(usuario).not.toContain('99999');
    expect(r.message.startsWith(AVISO)).toBe(true);
    expect(r.message).toMatch(/- CAU: \[Código Aduanero.*\]\(https:\/\/eur-lex\.europa\.eu\S+\), 149$/);
    expect(r.sources.map((s) => s.id)).toEqual(['CAU 149']);
  });

  test('una pregunta de uso se contesta con la guía de LUCI', async () => {
    preguntarJson.mockResolvedValue({ tipo: 'uso', articulos: [] });
    preguntar.mockResolvedValue('Pulsa «Nuevo expediente».');
    const r = await consultarModeloLocal(MODELO, { pregunta: '¿Dónde creo un expediente?', guiaDeUso: 'GUIA' });
    expect(preguntar.mock.calls[0][1]).toBe('GUIA');
    expect(r.sources).toEqual([]);
  });

  test('responde en el idioma de la pantalla y aguanta una elección vacía', async () => {
    preguntarJson.mockResolvedValue({});
    preguntar.mockResolvedValue('Not covered.');
    await consultarModeloLocal(MODELO, { pregunta: '¿En qué casos no se exige garantía?', idioma: 'en', guiaDeUso: 'GUIA' });
    expect(preguntar.mock.calls[0][1]).toContain('Respondes en inglés');
    expect(preguntar.mock.calls[0][2]).toContain('### CAU 89 ');
  });
});

describe('artículos', () => {
  test('la búsqueda por palabras encuentra los que el título esconde', () => {
    expect(buscarPorPalabras('¿En qué casos no se exige garantía?', 5)).toContain('CAU 89');
    expect(buscarPorPalabras('Régimen 42: exención del IVA de importación con destino a otro Estado miembro', 5)).toContain('IVA 143');
    expect(buscarPorPalabras('zzzz', 5)).toEqual([]);
  });

  test('cada definición es una entrada', () => {
    expect(articulo('AD 1, punto 19').texto).toContain('exportador');
    expect(indiceDeArticulos()).toContain('CAU 5, punto 31 · Definición de');
  });
});
