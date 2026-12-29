/**
 * Contingentes, 50 % adicional del acero y país de fusión: qué exige el TARIC a
 * cada partida. Las filas copian las del fichero oficial de diciembre de 2026.
 */
const { usarBaseDeDatosEnMemoria } = require('../../../helpers/memoryDb');
const TaricQuotaMeasure = require('../../../../src/models/TaricQuotaMeasure');
const TaricControlMeasure = require('../../../../src/models/TaricControlMeasure');
const TaricReference = require('../../../../src/models/TaricReference');
const TariffQuota = require('../../../../src/models/TariffQuota');
const { interpretarCondiciones } = require('../../../../src/services/taric/controles/medidasControl');
const {
  leerMedidasContingente, leerExclusionesDeContingente, leerCertificadosDeContingente
} = require('../../../../src/services/taric/contingentes/medidasContingente');
const {
  exigenciasContingente, evaluarContingente, contingentesDelExpediente, interpretarAdicional
} = require('../../../../src/services/taric/contingentes/exigencia');

usarBaseDeDatosEnMemoria();

const HOY = new Date('2026-12-28T12:00:00Z');
const ENERO = new Date('2027-01-07T12:00:00Z');
const CABECERA = ['Goods code', 'Add code', 'Order No.', 'Start date', 'End date', 'RED_IND', 'Origin', 'Measure type', 'Legal base', 'Duty', 'Origin code', 'Meas. type code'];
const fila = (codigo, orden, origen, tipo, derecho, base, desde = '01-10-2026') => [codigo, '', orden, desde, '', '', origen, '', `Regulation ${base}`, derecho, origen, tipo];
const DERECHOS = [CABECERA,
  fila('8703401000', '090254', 'CN', '122', '10.000 % ', '2614/26'),
  fila('8703401000', '090255', 'JP', '122', '10.000 % ', '2614/26'),
  fila('8703401000', '090255', 'JP', '143', '0.000 % ', '2614/26'),
  fila('8703401000', '090256', 'TR', '147', '0.000 % ', '2614/26'),
  fila('8703401000', '', '5010', '103', '10.000 % ', '2614/26'),
  fila('7208000000', '', '1011', '103', '0.000 % ', '2658/87'),
  fila('7208100000', '099801', 'TR', '122', '0.000 % ', '1457/26'),
  fila('7208100000', '099600', '1011', '122', '0.000 % ', '1457/26'),
  fila('7208100000', '', '1011', '696', '50.000 % ', '1457/26'),
  fila('7225110011', '', '1011', '103', '0.000 % ', '2658/87'),
  fila('7225110011', '', '1011', '696', 'Cond:  F 3,500.000 EUR/TNE(01):0.000 EUR TNE ; F 0.000 EUR/TNE(11):3,500.000 EUR TNE ', '2133/26'),
  fila('8504210000', '', '1011', '103', '3.700 % ', '2658/87'),
  fila('8504210000', '', '1011', '696', 'Cond:  B cert: Y-501 (01):NIHIL ; B (01):1,140.000 EUR TNE O ', '2133/26')
];
const EXCLUSIONES = [['Goods code', 'Add code', 'Order No.', 'Origin code', 'Meas. type code', 'Excluded country'],
  ['7208100000', '', '099600', '1011', '122', 'TR'], ['7208100000', '', '099600', '1011', '122', 'NO'], ['7208100000', '', '', '1011', '696', 'NO']];
const CONDICIONES = [['Goods code', 'Add code', 'Order No.', 'Origin code', 'Meas. type code', 'Meas. cond', 'Certificate', 'Cond. amount', 'Meas. action'],
  ['8703401000', '', '090254', 'CN', '122', 'B', 'E024', '', '27'], ['8703401000', '', '090254', 'CN', '122', 'B', '', '', '07'],
  // Este grupo también se cumple sin certificado: no exige nada.
  ['7208100000', '', '099801', 'TR', '122', 'C', 'N990', '', '27'], ['7208100000', '', '099801', 'TR', '122', 'C', '', '', '27']];
const cond764 = (pruebas) => interpretarCondiciones(`Cond:  B cert: Y-376 (29):; B cert: Y-384 (29):; B (09):; ${pruebas.map((p) => `C cert: C-${p} (29):; `).join('')}C (09):`);
const fusion = (pruebas, desde, hasta) => ({
  codigo: '7208100000', prefijo: '720810', origen: '1011', tipo: '764', baseLegal: 'Regulation 1963/26', desde, hasta, flujo: 'import', excluidos: [], lote: 'x', condiciones: cond764(pruebas)
});

beforeEach(async () => {
  const medidas = leerMedidasContingente(DERECHOS, {
    fecha: HOY, exclusiones: leerExclusionesDeContingente(EXCLUSIONES), certificados: leerCertificadosDeContingente(CONDICIONES)
  });
  await TaricQuotaMeasure.insertMany(medidas.map((m) => ({ ...m, lote: 'x' })));
  await TaricControlMeasure.insertMany([fusion(['131', '132'], '20261001', '20270930'), fusion(['131'], '20271001', '')]);
  await TaricReference.insertMany([
    { clase: 'area', codigo: '1011', miembros: ['CN', 'TR', 'NO', 'DE', 'JP', 'BR'] }, { clase: 'area', codigo: '5010', miembros: ['BR'] },
    { clase: 'meta', codigo: 'controles', datos: { mes: '2026-12' } }
  ]);
});

const FUSION = [{ tipo: 'Y384' }, { tipo: 'C132', referencia: 'FAC-1' }];
const expediente = (taricCode, originCountry, { contingente, docs = [], declaration = {}, ...good } = {}) => ({
  operationType: 'import', declaration: { regime: '40', ...declaration },
  goods: [{ _id: 'g1', itemNumber: 1, taricCode, originCountry, netWeight: 1000, invoiceValue: 3000, documentosC44: docs, contingente, ...good }]
});
async function evaluar(exp, fecha = HOY) {
  const [exigencia] = await exigenciasContingente(exp, { fecha });
  return evaluarContingente(exp, exp.goods[0], exigencia);
}
const orden = (numeroOrden, medida = '122') => ({ numeroOrden, medida });

describe('híbridos: solo entran con contingente (Reglamento (UE) 2026/2614)', () => {
  test('China sin número de orden: no se presenta', async () => {
    expect((await evaluar(expediente('8703401000', 'CN'))).problemas).toEqual([expect.stringMatching(/solo puede entrar con contingente \(Reglamento \(UE\) 2026\/2614\)/)]);
  });

  test('China con número pide además el E024; con él, va al 10 % y preferencia 120', async () => {
    expect((await evaluar(expediente('8703401000', 'CN', { contingente: orden('090254') }))).problemas).toEqual([expect.stringContaining('E024')]);
    const r = await evaluar(expediente('8703401000', 'CN', { contingente: orden('090254'), docs: [{ tipo: 'E024', referencia: 'X1' }] }));
    expect([r.problemas, r.contingente.porcentaje, r.contingente.preferencia]).toEqual([[], 10, '120']);
  });

  test('el mismo número vale con acuerdo (320, 0 %) o sin él; Turquía, 420', async () => {
    expect((await evaluar(expediente('8703401000', 'JP', { contingente: orden('090255', '143') }))).contingente).toMatchObject({ porcentaje: 0, preferencia: '320' });
    expect((await evaluar(expediente('8703401000', 'JP', { contingente: orden('090255', '122') }))).contingente).toMatchObject({ porcentaje: 10, preferencia: '120' });
    expect((await evaluar(expediente('8703401000', 'TR', { contingente: orden('090256', '147') }))).contingente).toMatchObject({ preferencia: '420' });
  });

  test('un país no afectado tiene derecho general: no se exige nada', async () => {
    expect((await evaluar(expediente('8703401000', 'BR'))).problemas).toEqual([]);
  });

  test('agotado: no puede entrar', async () => {
    await TariffQuota.create({ orderNumber: '090254', year: 2026, startDate: '2026-12-01', endDate: '2027-02-28', exhaustionDate: '2026-12-20' });
    const r = await evaluar(expediente('8703401000', 'CN', { contingente: orden('090254'), docs: [{ tipo: 'E024', referencia: 'X1' }] }));
    expect(r.problemas).toEqual([expect.stringMatching(/agotado desde el 2026-12-20/)]);
  });
});

describe('acero: 50 % fuera de contingente (Reglamento (UE) 2026/1384)', () => {
  test('sin elegir no se presenta; fuera de contingente se liquida el 50 %', async () => {
    expect((await evaluar(expediente('7208100000', 'TR', { docs: FUSION }))).problemas).toEqual([expect.stringMatching(/50 % adicional.*confirma que declaras fuera/)]);
    const fuera = await evaluar(expediente('7208100000', 'TR', { docs: FUSION, contingente: { fueraDeContingente: true } }));
    expect([fuera.problemas, fuera.adicionales.map((a) => a.porcentaje)]).toEqual([[], [50]]);
  });

  test('con el contingente de su país no hay 50 %; el residual no le corresponde', async () => {
    expect(await evaluar(expediente('7208100000', 'TR', { docs: FUSION, contingente: orden('099801') }))).toMatchObject({ problemas: [], adicionales: [] });
    expect((await evaluar(expediente('7208100000', 'TR', { docs: FUSION, contingente: orden('099600') }))).problemas).toEqual([expect.stringMatching(/099600 no corresponde/)]);
  });

  test('Noruega está excluida del 50 % pero no de la fusión y colada', async () => {
    expect((await evaluar(expediente('7208100000', 'NO'))).problemas).toEqual([expect.stringMatching(/fusión y colada/)]);
  });

  test('desde 2027 el acero originario de la Unión no lo paga', async () => {
    expect((await evaluar(expediente('7208100000', 'DE', { docs: FUSION }))).problemas).toHaveLength(1);
    expect((await evaluar(expediente('7208100000', 'DE', { docs: FUSION }), ENERO)).problemas).toEqual([]);
  });

  test('fusión y colada: país y prueba; desde el 1/10/2027 solo el certificado de fábrica', async () => {
    const con = (docs) => expediente('7208100000', 'NO', { docs });
    expect((await evaluar(con([{ tipo: 'Y384' }]))).problemas).toHaveLength(1);
    expect((await evaluar(con(FUSION), new Date('2027-09-30T10:00:00Z'))).problemas).toEqual([]);
    expect((await evaluar(con(FUSION), new Date('2027-10-01T10:00:00Z'))).problemas).toHaveLength(1);
  });
});

describe('acero eléctrico y transformadores (Reglamento (UE) 2026/2133)', () => {
  test('por debajo del umbral por tonelada se explica; por encima no se debe', async () => {
    expect((await evaluar(expediente('7225110011', 'CN'))).problemas).toEqual([expect.stringMatching(/desde 3500 EUR por tonelada \(la partida sale a 3000\.00\)/)]);
    expect((await evaluar(expediente('7225110011', 'CN', { invoiceValue: 3500 }))).problemas).toEqual([]);
  });

  test('un transformador sin acero lo dice con Y501', async () => {
    expect((await evaluar(expediente('8504210000', 'CN'))).problemas).toEqual([expect.stringContaining('Y501')]);
    expect((await evaluar(expediente('8504210000', 'CN', { docs: [{ tipo: 'Y501' }] }))).problemas).toEqual([]);
  });

  test('un derecho que solo se debe con un código no se exige a los demás', () => {
    const a = interpretarAdicional({ tipo: '695', baseLegal: 'Regulation 1227/25', porcentaje: null, derecho: 'Cond:  B cert: Y-155 (01):50.000 % ; B (01):0.000 % ' });
    expect(a).toMatchObject({ soloCon: 'Y155', porcentajeSoloCon: 50, exime: [] });
  });
});

describe('coherencia de la preferencia y del régimen adicional', () => {
  test('x20 o 9CO sin número de orden no se presentan', async () => {
    expect((await evaluar(expediente('7208100000', 'TR', { declaration: { preference: '120' } }))).problemas).toEqual([expect.stringMatching(/preferencia 120/)]);
    expect((await evaluar(expediente('7208100000', 'TR', { declaration: { additionalProcedure: '9CO' } }))).problemas).toEqual([expect.stringMatching(/9CO/)]);
  });

  test('la pantalla recibe los candidatos con su saldo y si puede quedar fuera', async () => {
    await TariffQuota.create({ orderNumber: '099801', year: 2026, startDate: '2026-10-01', endDate: '2026-12-31', balance: { amount: 2652000, unit: 'Kilogram' } });
    const [p] = await contingentesDelExpediente(expediente('7208100000', 'TR'), { fecha: HOY });
    expect(p).toMatchObject({ goodId: 'g1', obligatorio: false, puedeQuedarFuera: true, eleccion: null });
    expect(p.candidatos.map((c) => [c.numeroOrden, c.saldo?.disponible])).toEqual([['099801', 2652000]]);
  });

  test('una exportación no tiene contingentes', async () => {
    expect(await exigenciasContingente({ ...expediente('7208100000', 'TR'), operationType: 'export' }, { fecha: HOY })).toEqual([]);
  });
});
