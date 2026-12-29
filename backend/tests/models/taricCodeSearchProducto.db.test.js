/**
 * TaricCode.search — el producto va antes que el material
 *
 * Medido el 29/Dic/2026 en preproduccion: «zapatos de cuero» devolvia cuatro codigos de
 * cuero (41) antes del primer calzado, y «ordenador portátil», ballenas y ordeñadoras.
 */
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const TaricCode = require('../../src/models/TaricCode');
const { partidasDelProducto } = require('../../src/services/taric/vocabularioComercial');

const linea = (code, es, extra = {}) => ({ code, level: 10, isLeaf: true, isActive: true, description: { es }, ...extra });

describe('partidasDelProducto', () => {
  test.each([
    ['zapatos de cuero', '6403'], ['Zapatillas deportivas', '6404'], ['Relojes de pulsera', '9102'],
    ['ordenadores portátiles', '8471'], ['calcetines', '6115'], ['Aire acondicionado split', '8415'],
    ['paneles solares', '8541'], ['muñecas', '9503'], ['gafas de sol', '9004'], ['Cafés', '0901']
  ])('%s → %s', (texto, partida) => {
    expect(partidasDelProducto(texto)).toContain(partida);
  });

  // El nombre completo significa otra cosa que su primera palabra.
  test.each([
    ['silla de ruedas plegable', '8713'], ['Sillas de montar', '4201'], ['batería de cocina', '7323'], ['cochecito de bebé', '8715'],
    ['coche de juguete', '9503'], ['cable de acero', '7312'], ['reloj inteligente', '8517'], ['libro electrónico', '8543'],
    ['impresora 3D', '8485'], ['vino sin alcohol', '2202'], ['collar para perro', '4201'], ['mesa de billar', '9504']
  ])('%s → solo %s', (texto, partida) => {
    expect(partidasDelProducto(texto)[0]).toBe(partida);
    expect(partidasDelProducto(texto)).not.toEqual(expect.arrayContaining(['9401']));
  });

  test.each(['suela de zapato', 'crema para zapatos', 'partes de bicicleta', 'cuero bovino', '', null, 'constructor'])(
    '«%s» no empieza por un producto conocido', (texto) => {
      expect(partidasDelProducto(texto)).toEqual([]);
    });
});

describe('TaricCode.search con nombre comercial', () => {
  usarBaseDeDatosEnMemoria();

  beforeEach(async () => {
    await TaricCode.init();
    await TaricCode.insertMany([
      linea('4115200000', 'Recortes de cuero, polvo de cuero', { keywords: ['cuero'] }),
      linea('4104411910', 'Cuero bovino curtido', { keywords: ['cuero'] }),
      linea('6402990000', 'Los demás calzados con suela y parte superior de plástico'),
      linea('6403590000', 'Los demás calzados con suela de cuero natural'),
      linea('6403510000', 'Calzado de cuero dado de baja', { isActive: false }),
      linea('4202210000', 'Con la superficie exterior de cuero natural')
    ]);
  });

  const codigos = async (texto, limite) => (await TaricCode.search(texto, limite)).map(c => c.code);

  it('«zapatos de cuero»: primero el calzado de cuero, luego el resto del calzado y después los cueros', async () => {
    const r = await codigos('zapatos de cuero');
    expect(r.slice(0, 2)).toEqual(['6403590000', '6402990000']);
    expect(r).toContain('4115200000');
    expect(r).not.toContain('6403510000');
    expect(new Set(r).size).toBe(r.length);
  });

  it('las partidas del producto ocupan como mucho la mitad y se respeta el límite', async () => {
    const r = await codigos('zapatos de cuero', 2);
    expect(r).toHaveLength(2);
    expect(r[0]).toBe('6403590000');
    expect(r[1]).toMatch(/^4/);
  });

  it('sin nombre comercial conocido la búsqueda es la de siempre', async () => {
    expect((await codigos('cuero bovino'))[0]).toBe('4104411910');
  });
});
