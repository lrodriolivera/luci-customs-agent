/**
 * Códigos adicionales TARIC, antidumping y antisubvención: qué se exige y qué se
 * liquida en cada partida. Las filas copian las del fichero oficial de diciembre
 * de 2026; los importes, los que admitió la AEAT de pruebas el 29/12/2026.
 */
const { usarBaseDeDatosEnMemoria } = require('../../../helpers/memoryDb');
const mongoose = require('mongoose');
const TaricQuotaMeasure = require('../../../../src/models/TaricQuotaMeasure');
const TaricReference = require('../../../../src/models/TaricReference');
const { leerMedidasContingente, leerExclusionesDeContingente } = require('../../../../src/services/taric/contingentes/medidasContingente');
const {
  exigenciasCodigoAdicional, evaluarCodigosAdicionales, codigosAdicionalesDelExpediente, arancelDelCodigo, SIN_COMPROBAR
} = require('../../../../src/services/taric/codigosAdicionales/exigencia');

usarBaseDeDatosEnMemoria();

const HOY = new Date('2026-12-29T12:00:00Z');
const CABECERA = ['Goods code', 'Add code', 'Order No.', 'Start date', 'End date', 'RED_IND', 'Origin', 'Measure type', 'Legal base', 'Duty', 'Origin code', 'Meas. type code'];
const fila = (codigo, adicional, origen, tipo, derecho, hasta = '') => [codigo, adicional, '', '01-01-2024', hasta, '', origen, '', 'Regulation 1198/25', derecho, origen, tipo];
const D008 = (empresa, general) => `Cond:  A cert: D-008 (01):${empresa} ; A (01):${general} `;
const FILAS = [CABECERA,
  fila('6911100090', '', 'CN', '552', '79.000 % '),
  fila('3907610000', 'A184', 'IN', '554', 'NIHIL '), fila('3907610000', 'A999', 'IN', '554', '74.600 EUR TNE '),
  fila('3907610000', '8999', 'CN', '552', '24.200 % '), fila('3907610000', 'C912', 'CN', '552', D008('6.600 %', '24.200 %')),
  fila('4011201000', 'C332', 'CN', '552', '21.120 EUR NAR '), fila('4011201000', 'C332', 'CN', '554', '3.750 EUR NAR '),
  fila('4011201000', 'C999', 'CN', '552', '38.980 EUR NAR '), fila('4011201000', 'C999', 'CN', '554', '3.750 EUR NAR '),
  fila('3826001000', 'A933', 'US', '552', '172.200 EUR TNE I '),
  fila('2932140000', '89AA', 'CN', '551', '71.200 % '),
  fila('8305100021', '8900', 'CN', '552', 'Cond:  F 325.000 EUR/MIL(01):0.000 EUR MIL ; F (01):27.500 % '),
  fila('2818300090', '2500', '1011', '103', '0.000 % '), fila('2818300090', '2501', '1011', '103', '5.500 % '),
  fila('2309101100', '8999', 'US', '566', ''),
  fila('2106909200', '4010', '1011', '475', ''), fila('0201000000', '', '1011', '475', ''),
  fila('7318150000', 'A999', 'CN', '552', '50.000 % ', '01-12-2026')
];
const EXCLUSIONES = [['Goods code', 'Add code', 'Order No.', 'Origin code', 'Meas. type code', 'Excluded country'], ['2818300090', '2501', '', '1011', '103', 'CH']];

beforeEach(async () => {
  const medidas = leerMedidasContingente(FILAS, { fecha: HOY, exclusiones: leerExclusionesDeContingente(EXCLUSIONES) });
  await TaricQuotaMeasure.insertMany(medidas.map((m) => ({ ...m, lote: 'x' })));
  await TaricReference.insertMany([
    { clase: 'area', codigo: '1011', miembros: ['CN', 'US', 'IN', 'CH'] },
    { clase: 'codigoAdicional', codigo: 'C912', descripcion: 'Far Eastern Industries (Shanghai) Ltd' }
  ]);
});

const expediente = (taricCode, originCountry, { codigos, docs = [], declaration = {}, ...good } = {}) => ({
  operationType: 'import', declaration: { regime: '40', preference: '100', ...declaration },
  goods: [{ _id: 'g1', itemNumber: 1, taricCode, originCountry, netWeight: 900, invoiceValue: 10000, documentosC44: docs, codigosAdicionalesTaric: codigos, ...good }]
});
async function evaluar(exp) {
  const [exigencia] = await exigenciasCodigoAdicional(exp, { fecha: HOY });
  return evaluarCodigosAdicionales(exp, exp.goods[0], exigencia, { valorEuros: 10000 });
}
const EMPRESA = [{ tipo: 'D008', referencia: 'FAC-1' }];

describe('derechos definitivos', () => {
  test('sin código adicional en el TARIC se liquida sin pedir nada (vajilla de China)', async () => {
    const r = await evaluar(expediente('6911100090', 'CN'));
    expect(r.problemas).toEqual([]);
    expect(r.derechos).toEqual([{ tributo: 'A30', provisional: false, base: { tipoImpositivo: 79, importe: 10000, cuota: 7900 } }]);
  });

  test('de otro origen no hay nada', async () => {
    expect(await exigenciasCodigoAdicional(expediente('6911100090', 'VN'), { fecha: HOY })).toEqual([null]);
  });

  test('si depende del fabricante, sin código no se presenta; con F15 es opcional', async () => {
    expect((await evaluar(expediente('3907610080', 'CN'))).problemas).toEqual([expect.stringMatching(/código adicional TARIC del fabricante/)]);
    expect((await evaluar(expediente('3907610080', 'CN', { declaration: { additionalProcedure: 'F15' } }))).problemas).toEqual([]);
  });

  test('el tipo de la empresa solo con D008; sin él, el general, y lo avisa', async () => {
    const con = await evaluar(expediente('3907610080', 'CN', { codigos: ['C912'], docs: EMPRESA }));
    expect(con.derechos[0].base).toEqual({ tipoImpositivo: 6.6, importe: 10000, cuota: 660 });
    const sin = await evaluar(expediente('3907610080', 'CN', { codigos: ['C912'] }));
    expect(sin.derechos[0].base.cuota).toBe(2420);
    expect(sin.avisos).toContain('Sin el certificado D008 en la casilla 44 se aplica el tipo general, 24,2 %; con él, 6,6 %.');
  });

  test('un código con antidumping y antisubvención lleva los dos, por unidad', async () => {
    const r = await evaluar(expediente('4011201000', 'CN', { codigos: ['C999'], supplementaryUnits: 100 }));
    expect(r.derechos.map((d) => [d.tributo, d.base])).toEqual([
      ['A30', { tipoImpositivo: 38.98, unidad: 'NAR', cantidad: 100, cuota: 3898 }],
      ['A40', { tipoImpositivo: 3.75, unidad: 'NAR', cantidad: 100, cuota: 375 }]
    ]);
    expect((await evaluar(expediente('4011201000', 'CN', { codigos: ['C999'] }))).problemas[0]).toMatch(/unidades suplementarias/);
  });

  test('NIHIL: el código se declara pero no hay tributo; por tonelada, sobre la masa neta', async () => {
    expect(await evaluar(expediente('3907610080', 'IN', { codigos: ['A184'] }))).toMatchObject({ codigos: ['A184'], derechos: [], problemas: [] });
    const r = await evaluar(expediente('3907610080', 'IN', { codigos: ['A999'] }));
    expect(r.derechos[0]).toEqual({ tributo: 'A40', provisional: false, base: { tipoImpositivo: 74.6, unidad: 'TNE', cantidad: 0.9, cuota: 67.14 } });
  });

  test('biodiésel: por tonelada de contenido, que hay que indicar', async () => {
    expect((await evaluar(expediente('3826001000', 'US', { codigos: ['A933'] }))).problemas[0]).toMatch(/contenido de biodiésel/);
    const r = await evaluar(expediente('3826001000', 'US', { codigos: ['A933'], contenidoBiodiesel: 50 }));
    expect(r.derechos[0].base).toEqual({ tipoImpositivo: 172.2, unidad: 'TNEI', cantidad: 0.45, cuota: 77.49 });
  });

  test('con un precio mínimo no se inventa el importe: no se presenta', async () => {
    const r = await evaluar(expediente('8305100021', 'CN', { codigos: ['8900'] }));
    expect(r.derechos).toEqual([]);
    expect(r.problemas[0]).toMatch(/LUCI aún no liquida/);
  });

  test('una medida caducada no cuenta', async () => {
    expect(await exigenciasCodigoAdicional(expediente('7318150000', 'CN'), { fecha: HOY })).toEqual([null]);
  });
});

describe('provisionales, arancel y controles', () => {
  test('el provisional va como A35 y se garantiza', async () => {
    const r = await evaluar(expediente('2932140000', 'CN', { codigos: ['89AA'] }));
    expect(r.derechos).toEqual([{ tributo: 'A35', provisional: true, base: { tipoImpositivo: 71.2, importe: 10000, cuota: 7120 } }]);
    expect(r.avisos[0]).toMatch(/no se paga, se garantiza/);
  });

  test('si el arancel depende del código, hay que elegirlo y el tipo tiene que ser el suyo', async () => {
    expect((await evaluar(expediente('2818300090', 'US', { dutyRate: 5.5 }))).problemas).toEqual([expect.stringMatching(/arancel de esta mercancía depende/)]);
    expect((await evaluar(expediente('2818300090', 'US', { dutyRate: 5.5, codigos: ['2500'] }))).problemas).toEqual([expect.stringMatching(/2500 lleva un arancel del 0 %/)]);
    expect(await evaluar(expediente('2818300090', 'US', { dutyRate: 0, codigos: ['2500'] }))).toMatchObject({ problemas: [], arancelDecidido: true });
    const [exigencia] = await exigenciasCodigoAdicional(expediente('2818300090', 'US'), { fecha: HOY });
    expect(arancelDelCodigo(exigencia, ['2501'])).toBe(5.5);
    expect(arancelDelCodigo(exigencia, [])).toBeUndefined();
  });

  test('respeta los países excluidos de cada código', async () => {
    const [familias] = await exigenciasCodigoAdicional(expediente('2818300090', 'CH'), { fecha: HOY });
    expect(familias[0].opciones.map((o) => o.codigo)).toEqual(['2500']);
  });

  test('CITES: se ofrece pero no se exige; sin código adicional no se guarda', async () => {
    expect(await evaluar(expediente('2106909200', 'US'))).toMatchObject({ problemas: [], derechos: [] });
    expect((await evaluar(expediente('2106909200', 'US', { codigos: ['4010'] }))).codigos).toEqual(['4010']);
    expect(await TaricQuotaMeasure.countDocuments({ codigo: '0201000000' })).toBe(0);
  });

  test('dos fabricantes de la misma medida, o un código ajeno: no se presenta', async () => {
    expect((await evaluar(expediente('3907610080', 'CN', { codigos: ['C912', '8999'] }))).problemas).toEqual([expect.stringMatching(/solo se admite un código/)]);
    const ajeno = await evaluar(expediente('6911100090', 'CN', { codigos: ['Z999'] }));
    expect(ajeno.problemas).toEqual([expect.stringMatching(/Z999 no corresponde/)]);
    expect(ajeno.codigos).toEqual([]);
  });

  test('si no se puede consultar el TARIC, un código elegido no se presenta sin comprobar', () => {
    const exp = expediente('3907610080', 'CN', { codigos: ['C912'] });
    for (const nada of [undefined, SIN_COMPROBAR]) expect(evaluarCodigosAdicionales(exp, exp.goods[0], nada).problemas).toEqual([expect.stringMatching(/no se ha podido comprobar/)]);
    const sin = expediente('3907610080', 'CN');
    expect(evaluarCodigosAdicionales(sin, sin.goods[0], undefined).problemas).toEqual([]);
  });

  test('la exportación no se consulta, y un fallo de la base se anota y no rompe', async () => {
    expect(await exigenciasCodigoAdicional({ ...expediente('6911100090', 'CN'), operationType: 'export' })).toEqual([]);
    const espia = jest.spyOn(mongoose.Query.prototype, 'exec').mockRejectedValue(new Error('caída'));
    try { expect(await exigenciasCodigoAdicional(expediente('6911100090', 'CN'))).toEqual([SIN_COMPROBAR]); } finally { espia.mockRestore(); }
  });
});

describe('cuando no se cobra o no se sabe', () => {
  test('en una venta a distancia con derecho fijo se pide el código pero no se liquida ni se piden unidades', async () => {
    const F53 = { declaration: { additionalProcedure: 'F53' } };
    expect((await evaluar(expediente('4011201000', 'CN', F53))).problemas).toEqual([expect.stringMatching(/falta el código/)]);
    expect(await evaluar(expediente('4011201000', 'CN', { ...F53, codigos: ['C999'] }))).toMatchObject({ codigos: ['C999'], derechos: [], problemas: [], avisos: [] });
    // Con preferencia por origen se cobra el arancel, y con el, el antidumping.
    expect((await evaluar(expediente('6911100090', 'CN', { declaration: { additionalProcedure: 'F53', preference: '300' } }))).derechos).toHaveLength(1);
  });

  test('solo vigilancia estadística: pide el código sin hablar de antidumping', async () => {
    expect((await evaluar(expediente('2309101100', 'US'))).problemas).toEqual([expect.stringMatching(/vigilancia estadística/)]);
  });

  test('con las medidas cargadas antes de este cambio no se presenta nada sin comprobar', async () => {
    const meta = (formato) => TaricReference.updateOne({ clase: 'meta', codigo: 'controles' }, { $set: { datos: { mes: '2026-12', formato } } }, { upsert: true });
    await meta(3);
    const exp = expediente('6911100090', 'CN');
    expect(await exigenciasCodigoAdicional(exp, { fecha: HOY })).toEqual([SIN_COMPROBAR]);
    expect((await codigosAdicionalesDelExpediente(exp, { fecha: HOY }))[0]).toMatchObject({ familias: [], problemas: [expect.stringMatching(/no se ha podido comprobar/)] });
    await meta(4);
    expect((await evaluar(exp)).derechos).toHaveLength(1);
  });
});

describe('lo que enseña la pantalla', () => {
  test('opciones con el nombre del fabricante y sus derechos', async () => {
    const [p] = await codigosAdicionalesDelExpediente(expediente('3907610080', 'CN', { codigos: ['C912'] }), { fecha: HOY });
    expect(p).toMatchObject({ goodId: 'g1', elegidos: ['C912'], pideBiodiesel: false });
    expect(p.familias).toEqual([{ clave: 'defensa', obligatorio: true, elegido: 'C912', opciones: [
      { codigo: '8999', descripcion: '', derecho: 'antidumping 24,2 %' },
      { codigo: 'C912', descripcion: 'Far Eastern Industries (Shanghai) Ltd', derecho: 'antidumping 6,6 % con D008, 24,2 % sin él' }
    ] }]);
  });

  test('partidas sin nada no aparecen; las de biodiésel piden el contenido', async () => {
    expect(await codigosAdicionalesDelExpediente(expediente('6911100090', 'VN'), { fecha: HOY })).toEqual([]);
    expect((await codigosAdicionalesDelExpediente(expediente('3826001000', 'US'), { fecha: HOY }))[0].pideBiodiesel).toBe(true);
  });
});
