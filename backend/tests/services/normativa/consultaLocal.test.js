/** Consultas al modelo de respaldo: solo con articulos delante, y citados. */
jest.mock('../../../src/services/modeloLocal', () => ({ preguntar: jest.fn(), preguntarJson: jest.fn() }));

const { preguntar, preguntarJson } = require('../../../src/services/modeloLocal');
const { consultarModeloLocal, AVISO } = require('../../../src/services/normativa/consultaLocal');
const { TEMAS } = require('../../../src/services/normativa/normas');
const NORMATIVA = require('../../../src/data/normativa/articulos.json');
const { articulo, listaDeNormas, indiceDeArticulos, buscarPorPalabras, buscarPorNumeroOnu } = require('../../../src/services/normativa/articulos');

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

  test('elige primero las normas y solo enseña el índice de esas y de las que casan por palabras', async () => {
    preguntarJson.mockResolvedValueOnce({ tipo: 'normativa', normas: ['PLAST · Ley 7/2022', 'NOEXISTE'] }).mockResolvedValueOnce({ articulos: ['PLAST 78'] });
    preguntar.mockResolvedValue('0,45 euros por kilogramo (PLAST 78).');
    const r = await consultarModeloLocal(MODELO, { pregunta: '¿Qué tipo tiene el impuesto de envases de plástico?', guiaDeUso: 'GUIA' });
    const [[, sistemaNormas], [, sistemaArticulos]] = preguntarJson.mock.calls;
    expect(sistemaNormas).toContain('CBAM · Reglamento (UE) 2023/956');
    expect(sistemaArticulos).toContain('PLAST 78 · Tipo impositivo');
    expect(sistemaArticulos).not.toContain('CAU 149');
    expect(sistemaArticulos.length).toBeLessThan(160000);
    expect(preguntar.mock.calls[0][1]).toMatch(/Hoy es \d+ de \w+ de \d{4}/);
    expect(r.message).toContain('](https://www.boe.es/buscar/act.php?id=BOE-A-2022-5809), 78');
  });

  test('cada nota de la AEAT lleva su enlace, y «LIVA 27» no cuenta como «IVA 27»', async () => {
    preguntarJson.mockResolvedValue({ tipo: 'normativa', normas: ['NI'], articulos: ['NI 31/2026', 'NI 03/2026', 'IVA 27', 'LIVA 27', 'LIVA 8', 'LIVA 8 bis'] });
    preguntar.mockResolvedValue('Aval o seguro (NI 31/2026); diez días (NI 03/2026); exenta (LIVA 27) (LIVA 8 bis).');
    const r = await consultarModeloLocal(MODELO, { pregunta: 'zzzz', guiaDeUso: 'GUIA' });
    expect(r.sources.map((s) => s.id)).toEqual(['NI 31/2026', 'NI 03/2026', 'LIVA 27', 'LIVA 8 bis']);
    expect(new Set(r.sources.map((s) => s.enlace)).size).toBe(3);
  });

  test('las definiciones citadas como apartado y las fichas ONU citadas por su título cuentan', async () => {
    preguntarJson.mockResolvedValue({ tipo: 'normativa', articulos: ['CAU 5, punto 31', 'CAU 5, punto 3', 'ADR ONU 3563'] });
    preguntar.mockResolvedValue('Con domicilio social en la Unión (CAU 5, apartado 31, letra b)); Clase 9 (Ficha de UN 3563 por carretera).');
    const r = await consultarModeloLocal(MODELO, { pregunta: 'zzzz', guiaDeUso: 'GUIA' });
    expect(r.sources.map((s) => s.id)).toEqual(['CAU 5, punto 31', 'ADR ONU 3563']);
  });

  test('con el CBAM van siempre el umbral de 50 toneladas y la lista de mercancías', async () => {
    preguntarJson.mockResolvedValue({ tipo: 'normativa', articulos: ['CBAM 2 bis'] });
    preguntar.mockResolvedValue('Exento (CBAM anexo VII).');
    await consultarModeloLocal(MODELO, { pregunta: 'zzzz', guiaDeUso: 'GUIA' });
    expect(preguntar.mock.calls[0][2]).toMatch(/7318 – Tornillos[\s\S]*50 toneladas de masa neta/);
  });

  test('reconoce como citado el grupo del anexo VII cuando se cita por el punto', async () => {
    preguntarJson.mockResolvedValue({ tipo: 'normativa', articulos: ['SVE anexo VII, partida 0805', 'SVE anexo VII, partida 0701'] });
    preguntar.mockResolvedValue('Falta la declaración adicional (SVE anexo VII, punto 60).');
    const r = await consultarModeloLocal(MODELO, { pregunta: 'Naranjas de Sudáfrica', guiaDeUso: 'GUIA' });
    expect(r.sources.map((s) => s.id)).toEqual(['SVE anexo VII, partida 0805']);
  });

  test('la lista de precursores va con los artículos del trámite, y lo aéreo se reconoce sin «OACI»', async () => {
    preguntarJson.mockResolvedValue({ tipo: 'normativa', articulos: ['PREC anexo', 'OACI instrucción de embalaje 965'] });
    preguntar.mockResolvedValue('Prohibido en pasajeros (Instrucción de embalaje 965, IA.1).');
    const r = await consultarModeloLocal(MODELO, { pregunta: 'zzzz', guiaDeUso: 'GUIA' });
    expect(preguntar.mock.calls[0][2]).toContain('### PREC 12 ');
    expect(r.sources.map((s) => s.id)).toEqual(['OACI instrucción de embalaje 965']);
  });

  test.each(['PIC anexo I, parte 2', 'PIC 11'])('«%s» trae las tres partes del anexo PIC y los precursores (AES-28)', async (elegido) => {
    preguntarJson.mockResolvedValue({ tipo: 'normativa', articulos: [elegido] });
    preguntar.mockResolvedValue('No (PIC anexo I, parte 1).');
    await consultarModeloLocal(MODELO, { pregunta: 'zzzz', guiaDeUso: 'GUIA' });
    ['PIC anexo I, parte 1', 'PIC anexo I, parte 2', 'PIC anexo I, parte 3', 'PREC anexo', 'PREC 12']
      .forEach((id) => expect(preguntar.mock.calls[0][2]).toContain(`### ${id} `));
  });

  test('el precio de entrada: la tabla del tomate va con la regla y con el Reglamento (H1-47)', async () => {
    preguntarJson.mockResolvedValue({ tipo: 'normativa', articulos: ['PE partida 0702'] });
    preguntar.mockResolvedValue('14,4 % (PE partida 0702).');
    await consultarModeloLocal(MODELO, { pregunta: 'zzzz', guiaDeUso: 'GUIA' });
    ['PE partida 0702', 'PE regla', 'FH 75'].forEach((id) => expect(preguntar.mock.calls[0][2]).toContain(`### ${id} `));
    expect(articulo('PE partida 0702').texto).toMatch(/1 jun - 30 sep: 14,4 % si el precio es de 52,6 EUR\/100 kg o más/);
    expect(articulo('OCM 181').texto).toContain('valor en aduana');
    expect(buscarPorPalabras('¿Qué pago si el tomate de Marruecos llega por debajo del precio de entrada?', 5).some((id) => id.startsWith('PE '))).toBe(true);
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
  test('toda norma cargada dice de qué trata, y ningún artículo está vacío ni sin enlace', () => {
    expect(Object.keys(TEMAS).sort()).toEqual([...Object.keys(NORMATIVA), 'PE'].sort());
    expect(listaDeNormas()).not.toContain('undefined');
    Object.entries(NORMATIVA).forEach(([norma, { celex, enlace, articulos }]) => {
      expect(celex || enlace).toBeTruthy();
      expect(new Set(articulos.map((a) => a.articulo)).size).toBe(articulos.length);
      articulos.forEach((a) => expect(`${norma} ${a.articulo} ${a.texto.length > 30}`).toBe(`${norma} ${a.articulo} true`));
    });
  });

  test('incluye las leyes españolas en su última redacción y los criterios de la AEAT', () => {
    expect(articulo('LIVA 27').texto).toContain('otro Estado miembro');
    expect(articulo('LIIEE 50 ter')).toBeUndefined(); // derogado
    expect(articulo('ADT 6').texto).toContain('20 000');
    expect(articulo('DV1 página de la AEAT').texto).toContain('20.000 euros');
    expect(articulo('DV1 seminario H1').texto).toContain('No se exige la DV-1');
    expect(articulo('NI 25/2025')).toBeUndefined(); // sustituida
    expect(articulo('NOV 23/12/2026').texto).toContain('Indonesia');
  });

  test('el ADR 2027 está junto al texto que cambia y dice hasta cuándo vale el anterior', () => {
    expect(articulo('ADR 5.4.3').texto).toMatch(/CAMBIO DEL ADR 2027[\s\S]*30\/6\/2027[\s\S]*31\/12\/2027/);
    expect(articulo('ADR ONU 1727').texto).toMatch(/panel naranja: 80[\s\S]*CAMBIO DEL ADR 2027[\s\S]*86/);
    expect(articulo('ADR ONU 1090').texto).not.toContain('2027');
    expect(buscarPorNumeroOnu('UN 3563')).toEqual(['ADR ONU 3563']);
    expect(articulo('ADR ONU 3563').enlace).toContain('ECE/TRANS/WP.15/274');
  });

  test('la búsqueda por palabras encuentra los que el título esconde', () => {
    expect(buscarPorPalabras('¿En qué casos no se exige garantía?', 5)).toContain('CAU 89');
    expect(buscarPorPalabras('Régimen 42: exención del IVA de importación con destino a otro Estado miembro', 5)).toContain('IVA 143');
    expect(buscarPorPalabras('zzzz', 5)).toEqual([]);
  });

  test('incluye la normativa sanitaria y la de sustancias químicas', () => {
    expect(articulo('PREAVISO 1').texto).toContain('al menos un día laborable antes');
    expect(articulo('SVE anexo VII, partida 0805').titulo).toContain('naranjas');
    expect(articulo('SVE anexo VII, partida 0805').texto).toMatch(/Phyllosticta citricarpa[\s\S]*Declaración adicional/);
    expect(articulo('PREC anexo').texto).toMatch(/Categoría 3[\s\S]*Ácido sulfúrico[\s\S]*Categoría 4/);
    // Las tres partes: sin ellas el asistente no podia descartar el PIC (AES-28).
    ['1', '2', '3'].forEach((n) => expect(articulo(`PIC anexo I, parte ${n}`).texto).not.toMatch(/ácido sulfúrico/i));
    expect(articulo('PIC anexo I, parte 1').texto).toContain('Óxido de tributilestaño (56-35-9)');
    expect(articulo('SVE anexo VII, punto 7').texto).toContain('Bemisia tabaci');
  });

  test('encuentra los requisitos por el nombre corriente del producto', () => {
    const encontrados = buscarPorPalabras('Certificado fitosanitario de Sudáfrica para naranjas que dice libres de plagas cuarentenarias y cumple los requisitos vigentes', 5);
    expect(encontrados[0]).toBe('SVE anexo VII, partida 0805');
  });

  test('las fichas de mercancías peligrosas se buscan por número ONU y no alargan el índice', () => {
    expect(buscarPorNumeroOnu('CMR de acetona UN1090 y aerosoles ONU 1950, un 1203 suelto')).toEqual(['ADR ONU 1090', 'ADR ONU 1950', 'IMDG ONU 1950']);
    expect(articulo('ADR ONU 1090').texto).toMatch(/«UN 1090, ACETONA, 3, II, \(D\/E\)»[\s\S]*número de peligro del panel naranja: 33/);
    expect(articulo('ADR ONU 1108').texto).toContain('1-PENTENO');
    expect(articulo('ADR ONU 1029').texto).toContain('panel naranja: 20.');
    expect(articulo('ADR ONU 3091').texto).not.toContain('panel naranja');
    expect(articulo('ADR ONU 1950').texto).toContain('AEROSOLES, corrosivos, 2.2 (8), (E)');
    expect(articulo('ADR ONU 1090').enlace).toContain('BOE-A-2025-77');
    expect(indiceDeArticulos(['ADR'])).not.toContain('ADR ONU');
    expect(articulo('OACI instrucción de embalaje 965').texto).toMatch(/no superior al 30 %[\s\S]*Prohibido 35 kg/);
  });

  test('un artículo de definiciones sin numerar no se pierde', () => {
    expect(articulo('SVE 2').texto).toContain('prácticamente libres de plagas');
  });

  test('cada definición es una entrada', () => {
    expect(articulo('AD 1, punto 19').texto).toContain('exportador');
    expect(indiceDeArticulos(['CAU'])).toContain('CAU 5, punto 31 · Definición de');
  });
});

describe('anexo I del reglamento de deforestación (EUDR)', () => {
  test('la lista de productos se encuentra y distingue los aplazados a 2027', () => {
    expect(articulo('EUDR anexo I, cacao').texto).toContain('1801 Cacao en grano');
    expect(articulo('EUDR anexo I, café').texto).toMatch(/\[Aplazado: se aplica desde el 30 de diciembre de 2027\] 2101 11 00/);
    expect(articulo('EUDR anexo I, madera').texto).toMatch(/^ex 9403 30 , ex 9403 40 .* 9403 91 Muebles de madera/m);
    expect(buscarPorPalabras('¿Qué muebles de madera están sujetos al reglamento de deforestación?', 6)).toContain('EUDR anexo I, madera');
  });
});
