/**
 * Certificado de deforestación (EUDR): cuándo se exige y qué lo cumple. Las
 * medidas se leen de un Mongo real en memoria, como en producción.
 */
const { usarBaseDeDatosEnMemoria } = require('../../../helpers/memoryDb');
const TaricControlMeasure = require('../../../../src/models/TaricControlMeasure');
const TaricReference = require('../../../../src/models/TaricReference');
const { controlesPara } = require('../../../../src/services/taric/controles/controlesOficiales');
const {
  exigenciasDeforestacion, comprobarDeforestacion, deforestacionEnH7, deforestacionDelExpediente
} = require('../../../../src/services/taric/deforestacion/exigencia');
const { normalizarDocumentosC44 } = require('../../../../src/services/aeat/documentosC44');

usarBaseDeDatosEnMemoria();

const ANTES = new Date('2026-12-29T12:00:00Z');
const DESPUES = new Date('2026-12-30T08:00:00Z');
const DDD = '26ESABCD123456';
const COMUNES = ['C716', 'C717', 'C718', 'Y132', 'Y133', 'Y141', 'Y142', 'Y187'];

const medida = (prefijo, tipo, certificados, extra = {}) => ({
  codigo: prefijo.padEnd(10, '0'), prefijo, origen: '1008', tipo, tipoNombre: 'Deforestation', baseLegal: 'Regulation 1115/23',
  desde: '20261230', hasta: '', flujo: tipo === '777' ? 'export' : 'import', excluidos: [], lote: 'x',
  condiciones: [{ grupo: 'B', certificados, exenciones: [], impideSinCertificado: true }], ...extra
});

beforeEach(async () => {
  await TaricReference.create({ clase: 'area', codigo: '1008', miembros: ['CI', 'BR', 'US'] });
  await TaricControlMeasure.insertMany([
    medida('1801', '776', [...COMUNES, 'C720', 'C725']),
    medida('4407', '776', [...COMUNES, 'C720', 'C725', 'Y129']),
    medida('1805', '777', [...COMUNES, 'Y188', 'Y196'])
  ]);
});

const importacion = (documentosC44 = [], good = {}, extra = {}) => ({
  operationType: 'import', declaration: { regime: '40' }, ...extra,
  goods: [{ _id: 'g1', itemNumber: 1, taricCode: '1801000000', originCountry: 'CI', documentosC44, ...good }]
});
const exportacion = (documentosC44 = []) => ({
  operationType: 'export', consignee: { address: { country: 'US' } },
  goods: [{ _id: 'g1', itemNumber: 1, taricCode: '1805000000', originCountry: 'ES', documentosC44 }]
});
async function falta(expedition, fecha = DESPUES) {
  const faltan = [];
  comprobarDeforestacion(expedition, expedition.goods[0], 0, await exigenciasDeforestacion(expedition, { fecha }), fecha, faltan);
  return faltan;
}

describe('medidas futuras del TARIC', () => {
  test('antes de su fecha salen como próximas; ese día, como vigentes', async () => {
    const antes = await controlesPara('1801000000', 'CI', undefined, { fecha: ANTES });
    expect([antes.medidas.length, antes.proximas.map((m) => [m.tipo, m.desde])]).toEqual([0, [['776', '20261230']]]);
    const despues = await controlesPara('1801000000', 'CI', undefined, { fecha: DESPUES });
    expect([despues.medidas.map((m) => m.tipo), despues.proximas]).toEqual([['776'], []]);
  });

  test('una medida caducada deja de salir aunque siga cargada, y su renovación no es novedad', async () => {
    await TaricControlMeasure.insertMany([
      medida('0901', '410', ['N853'], { desde: '20200101', hasta: '20261229' }),
      medida('0901', '410', ['N853'], { desde: '20261230' })
    ]);
    const antes = await controlesPara('0901110000', 'BR', undefined, { fecha: ANTES });
    expect([antes.medidas.length, antes.proximas.length]).toEqual([1, 0]);
    expect((await controlesPara('0901110000', 'BR', undefined, { fecha: DESPUES })).medidas).toHaveLength(1);
  });

  test('las de exportación no se mezclan con las de importación', async () => {
    expect((await controlesPara('1805000000', 'US', undefined, { fecha: DESPUES })).medidas).toEqual([]);
    expect((await controlesPara('1805000000', 'US', undefined, { fecha: DESPUES, flujo: 'export' })).medidas).toHaveLength(1);
  });
});

describe('certificado de deforestación al presentar', () => {
  test('sin certificado no se presenta desde el 30 de diciembre; el 29 sí', async () => {
    expect(await falta(importacion(), ANTES)).toEqual([]);
    expect(await falta(importacion())).toEqual([expect.stringMatching(/partida 1: falta el certificado de deforestación/)]);
    expect(await falta(exportacion())).toEqual([expect.stringMatching(/falta el certificado/)]);
  });

  test.each([
    ['C716', DDD], ['C717', 'S26ES000000001'], ['C718', '99EU9999999999'], ['C725', '22EU2222222222'], ['Y132', undefined]
  ])('con %s correcto se puede presentar', async (tipo, referencia) => {
    expect(await falta(importacion([{ tipo, referencia }]))).toEqual([]);
  });

  test.each([
    ['C716', '26ES-123'], ['C716', undefined], ['C718', DDD], ['C720', '22EU 222']
  ])('%s con el número «%s» no vale', async (tipo, referencia) => {
    expect((await falta(importacion([{ tipo, referencia }]))).join()).toMatch(/no es válido/);
  });

  test('un certificado que el TARIC no admite para ese código no vale', async () => {
    expect((await falta(importacion([{ tipo: 'Y129' }]))).join()).toMatch(/Y129: el TARIC no lo admite/);
    expect((await falta(exportacion([{ tipo: 'C725', referencia: DDD }]))).join()).toMatch(/no lo admite/);
    expect(await falta(exportacion([{ tipo: 'Y188' }]))).toEqual([]);
  });

  test('Y141 vale para cacao hasta el 29/6/2027 y nunca para madera', async () => {
    const y141 = [{ tipo: 'Y141' }];
    expect(await falta(importacion(y141), new Date('2027-06-29T10:00:00Z'))).toEqual([]);
    expect((await falta(importacion(y141), new Date('2027-06-30T10:00:00Z'))).join()).toMatch(/29 de junio de 2027/);
    expect((await falta(importacion(y141, { taricCode: '4407110000', originCountry: 'BR' }))).join()).toMatch(/reglamento de la madera/);
  });

  test.each(['51', '53', '71'])('el régimen %s no despacha a libre práctica: no se exige', async (regime) => {
    expect(await falta(importacion([], {}, { declaration: { regime } }))).toEqual([]);
  });

  test('otro código u origen comunitario no lo exigen', async () => {
    expect(await falta(importacion([], { taricCode: '6302100000' }))).toEqual([]);
    expect(await falta(importacion([], { originCountry: 'FR' }))).toEqual([]);
  });
});

describe('lo que enseña la pantalla', () => {
  test('avisa antes de la fecha, con las opciones explicadas', async () => {
    const [partida] = await deforestacionDelExpediente(importacion(), { fecha: ANTES });
    expect(partida).toMatchObject({ goodId: 'g1', itemNumber: 1, medida: '776', desde: '20261230', vigente: false, cumplida: false });
    expect(partida.certificados.map((c) => c.tipo)).toEqual(['C716', 'C717', 'C718', 'C720', 'C725', 'Y132', 'Y133', 'Y141', 'Y142', 'Y187']);
    expect(partida.certificados.every((c) => c.nombre && c.explicacion)).toBe(true);
    expect(partida.certificados.find((c) => c.tipo === 'C718').numeroFijo).toBe('99EU9999999999');
  });

  test('no ofrece Y141 en madera y avisa de la contingencia y de la reimportación', async () => {
    const [madera] = await deforestacionDelExpediente(importacion([], { taricCode: '4407110000', originCountry: 'BR' }), { fecha: DESPUES });
    expect(madera.certificados.map((c) => c.tipo)).not.toContain('Y141');
    const [cacao] = await deforestacionDelExpediente(importacion([{ tipo: 'C725', referencia: '00EU0000000000' }]), { fecha: DESPUES });
    expect(cacao.cumplida).toBe(true);
    expect(cacao.avisos.join()).toMatch(/contingencia.*reimportaciones/);
  });

  test('una partida sin exigencia no aparece', async () => {
    expect(await deforestacionDelExpediente(importacion([], { taricCode: '6302100000' }), { fecha: DESPUES })).toEqual([]);
  });
});

test('al guardar la casilla 44 se comprueba el número', () => {
  expect(() => normalizarDocumentosC44([{ tipo: 'C716', referencia: '123' }])).toThrow(/14 letras y cifras/);
  expect(normalizarDocumentosC44([{ tipo: 'C716', referencia: DDD }])).toEqual([{ tipo: 'C716', referencia: DDD }]);
});

describe('H7', () => {
  const items = [{ taricCode: '61091000', countryOfOrigin: 'CI' }, { taricCode: '18010000', countryOfOrigin: 'CI' }];

  test('desde el 30/12 no se puede presentar con mercancía del reglamento, y dice qué partida y qué hacer', async () => {
    const errores = await deforestacionEnH7(items, { fecha: DESPUES });
    expect(errores).toHaveLength(1);
    expect(errores[0]).toMatchObject({ field: 'items.1.taricCode', code: 'H7_DEFORESTACION' });
    expect(errores[0].message).toMatch(/^Partida 2: .*18010000.*H1/);
  });

  test('antes de esa fecha, o sin mercancía del reglamento, no impide nada', async () => {
    expect(await deforestacionEnH7(items, { fecha: ANTES })).toEqual([]);
    expect(await deforestacionEnH7(items.slice(0, 1), { fecha: DESPUES })).toEqual([]);
  });
});
