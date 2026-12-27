const { usarBaseDeDatosEnMemoria } = require('../../helpers/memoryDb');
const TaricCode = require('../../../src/models/TaricCode');
const { exigenciasDeUnidades } = require('../../../src/services/aeat/unidadesSuplementariasH1');

usarBaseDeDatosEnMemoria();

test('lee del catálogo qué códigos exigen unidades suplementarias', async () => {
  await TaricCode.collection.insertMany([
    { code: '8471300000', supplementaryUnit: { required: true, type: 'p/st', description: 'Numero de articulos' } },
    { code: '6302100000', supplementaryUnit: { required: false } }
  ]);
  const r = await exigenciasDeUnidades([{ taricCode: '8471 30 00 00' }, { taricCode: '6302100000' }], { consultar: async () => ({ medidas: [] }) });
  expect(r).toEqual({ '8471300000': { tipo: 'p/st', descripcion: 'Numero de articulos' } });
});

test('lo que el catálogo no marca lo toma de la medida 109 de la AEAT (H1-04, H1-39)', async () => {
  const unidad = { 2208303000: 'LPA', 5209110000: 'MTK', 8471300000: 'NAR' };
  const consultar = jest.fn(async ({ codigo }) => ({ medidas: [{ codigo: '109-SUPUN', descripcion: 'Unidad suplementaria', derecho: `U.Supl. - Nal.: XX / UE: ${unidad[codigo]}` }] }));
  const r = await exigenciasDeUnidades([
    { taricCode: '2208303000', originCountry: 'GB' }, { taricCode: '5209110000' }, { taricCode: '8471300000' }, { taricCode: '6109100010', supplementaryUnits: 5 }
  ], { consultar });
  expect(r['2208303000']).toEqual({ tipo: 'LPA', descripcion: 'litros de alcohol puro' });
  expect(r['5209110000'].descripcion).toBe('metros cuadrados');
  expect(r['8471300000'].tipo).toBe('p/st');
  expect(consultar).toHaveBeenCalledWith({ codigo: '2208303000', origen: 'GB' });
  expect(consultar).toHaveBeenCalledTimes(3);
});

test('si la AEAT no responde no se bloquea', async () => {
  await expect(exigenciasDeUnidades([{ taricCode: '2208303000' }], { consultar: async () => { throw new Error('sin red'); } })).resolves.toEqual({});
});
