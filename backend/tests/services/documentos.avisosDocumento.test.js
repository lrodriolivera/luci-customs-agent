/** Avisos al leer un documento: declaracion adicional (H1-46) y numero ONU (H1-56, H1-58). */
const { numerosOnu, declaracionAdicional, notasFitosanitario } = require('../../src/services/documentos/avisosDocumento');
const { normalizarExtraccion } = require('../../src/services/documentos/extraccionDocumento');

const naranjas = (extra = {}) => ({
  tipo: 'phytosanitary_certificate', declaracion: null, paisExportador: 'ZA',
  partidas: [{ descripcion: 'Naranjas frescas, variedad Valencia Late', paisOrigen: 'ZA' }], ...extra
});

describe('notasFitosanitario', () => {
  test('un certificado de naranjas de Sudáfrica sin declaración adicional avisa de la mancha negra', () => {
    const [nota] = notasFitosanitario(naranjas());
    expect(nota).toMatch(/No se ha leído ninguna declaración adicional/);
    expect(nota).toMatch(/Phyllosticta citricarpa/);
    expect(nota).toMatch(/puntos 58, 59, 60/);
  });

  test('si la declaración nombra unas plagas, solo pide las que faltan', () => {
    const [nota] = notasFitosanitario(naranjas({ declaracion: 'Free from Xanthomonas citri pv. citri and Pseudocercospora angolensis' }));
    expect(nota).toMatch(/no menciona: mancha negra/);
    expect(nota).not.toMatch(/Xanthomonas/);
  });

  test('con las tres, por su nombre o por su punto, no avisa', () => {
    expect(notasFitosanitario(naranjas({ declaracion: 'Xanthomonas citri; angolensis; citrus black spot' }))).toEqual([]);
    expect(notasFitosanitario(naranjas({ declaracion: 'Complies with points 58, 59 and 60 of Annex VII' }))).toEqual([]);
  });

  test('la lima de Tahití no necesita la declaración de la mancha negra', () => {
    const [nota] = notasFitosanitario(naranjas({ partidas: [{ descripcion: 'Limas (Citrus latifolia)', paisOrigen: 'BR' }] }));
    expect(nota).toMatch(/puntos 58, 59\)/);
    expect(nota).not.toMatch(/citricarpa/);
  });

  test.each([
    ['otro tipo de documento', naranjas({ tipo: 'commercial_invoice' })],
    ['origen en la Unión', naranjas({ partidas: [{ descripcion: 'Naranjas', paisOrigen: 'ES' }] })],
    ['otra fruta', naranjas({ partidas: [{ descripcion: 'Tomates cherry', paisOrigen: 'MA' }] })],
    ['un transformado', naranjas({ partidas: [{ descripcion: 'Zumo de naranja', paisOrigen: 'BR' }] })],
    ['origen desconocido', naranjas({ paisExportador: null, partidas: [{ descripcion: 'Naranjas', paisOrigen: null }] })]
  ])('no avisa: %s', (_, lectura) => expect(notasFitosanitario(lectura)).toEqual([]));
});

describe('normalización', () => {
  test('números ONU: acepta las formas habituales y descarta lo demás', () => {
    expect(numerosOnu(['UN 1090', 'UN1090', '1950', 'ONU 3480', 'clase 3', null, '12345'])).toEqual(['1090', '1950', '3480']);
    expect(numerosOnu(undefined)).toEqual([]);
  });

  test('declaración adicional: null si está vacía', () => {
    expect(declaracionAdicional(' ')).toBeNull();
    expect(declaracionAdicional('none')).toBeNull();
    expect(declaracionAdicional('Free from X')).toBe('Free from X');
  });

  test('la lectura del certificado lleva el aviso y la del CMR sus números ONU', () => {
    const certificado = normalizarExtraccion({
      tipoDetectado: 'phytosanitary_certificate', exportador: { pais: 'ZA' }, declaracionAdicional: null,
      partidas: [{ descripcion: 'Naranjas frescas', paisOrigen: 'ZA' }]
    });
    expect(certificado.notas.join(' ')).toMatch(/Phyllosticta citricarpa/);
    expect(normalizarExtraccion({ tipoDetectado: 'cmr', numerosOnu: ['UN 1090'] }).numerosOnu).toEqual(['1090']);
    expect(normalizarExtraccion({ tipoDetectado: 'cmr' }).numerosOnu).toEqual([]);
  });
});
