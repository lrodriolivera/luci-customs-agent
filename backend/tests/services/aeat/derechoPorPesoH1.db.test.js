/** Un derecho por peso se liquidaba como 0 % = 0 EUR sin avisar (H1-17). */
const { usarBaseDeDatosEnMemoria } = require('../../helpers/memoryDb');
const TaricCode = require('../../../src/models/TaricCode');
const { derechosNoPorcentuales, comprobarDerechoPorPeso } = require('../../../src/services/aeat/derechoPorPesoH1');

usarBaseDeDatosEnMemoria();

const ACEITE = { taricCode: '1509200010', netWeight: 8280, dutyRate: 0 };
const ESPECIFICO = { thirdCountry: 0, specific: { amount: 124.5, unit: 'EUR/100 kg' } };
const comprobar = (good, duties, datos = {}) => {
  const faltan = [];
  comprobarDerechoPorPeso(good, duties, { n: 1, valorAduana: 40000, ...datos }, faltan);
  return faltan;
};

test('toma del catálogo solo los derechos que no son un porcentaje', async () => {
  await TaricCode.collection.insertMany([
    { code: '1509200010', duties: ESPECIFICO },
    { code: '6109100010', duties: { thirdCountry: 12 } }
  ]);
  const r = await derechosNoPorcentuales([ACEITE, { taricCode: '6109100010' }]);
  expect(Object.keys(r)).toEqual(['1509200010']);
});

test('dice el derecho y su importe: 8.280 kg a 124,5 EUR/100 kg son 10.308,60 EUR', () => {
  expect(comprobar(ACEITE, ESPECIFICO)[0]).toMatch(/partida 1.*124,5 EUR\/100 kg; 10\.308,60 EUR/);
});

test('derecho compuesto y peso que falta', () => {
  const carne = { thirdCountry: 12.8, combinacion: 'suma', specific: { amount: 303.4, unit: 'EUR/100 kg' } };
  expect(comprobar({ taricCode: '0201300090', netWeight: 100 }, carne, { valorAduana: 1000 })[0]).toMatch(/12,8 % \+ 303,4 EUR\/100 kg; 431,40 EUR/);
  expect(comprobar({ taricCode: '0201300090' }, carne)[0]).toMatch(/no se puede calcular/);
});

test('no aplica con porcentaje simple ni con una preferencia', () => {
  expect(comprobar(ACEITE, undefined)).toEqual([]);
  expect(comprobar({ ...ACEITE, aeatTariff: { medidaArancel: '142-PREF' } }, ESPECIFICO)).toEqual([]);
  expect(comprobar(ACEITE, ESPECIFICO, { preferencia: '300' })).toEqual([]);
});

describe('derecho que depende del código adicional', () => {
  const VARIANTES = { thirdCountry: null, variantes: [{ codigoAdicional: '2500', thirdCountry: 0 }, { codigoAdicional: '2501', thirdCountry: 5.5 }] };
  const quimico = (dutyRate, aeatTariff) => ({ taricCode: '2933399990', netWeight: 10, dutyRate, aeatTariff });
  const aeat = (dutyRate) => ({ medidaArancel: '103', dutyRate });

  test.each([0, 5.5])('no bloquea con el %s %% aplicado desde la AEAT', (tipo) => {
    expect(comprobar(quimico(tipo, aeat(tipo)), VARIANTES)).toEqual([]);
  });

  test.each([
    ['sin consultar la AEAT', quimico(5.5)],
    ['cambiado a mano después', quimico(0, aeat(5.5))],
    ['que no es ninguna de las variantes', quimico(3, aeat(3))]
  ])('bloquea con un tipo %s y dice los posibles', (_caso, good) => {
    expect(comprobar(good, VARIANTES)).toEqual([expect.stringMatching(/código adicional \(0 % o 5,5 %\)/)]);
  });

  test('si alguna variante es por peso sigue bloqueado', () => {
    const conPeso = { ...VARIANTES, variantes: [...VARIANTES.variantes, { codigoAdicional: '2502', thirdCountry: 0, specific: { amount: 10, unit: 'EUR/100 kg' } }] };
    expect(comprobar(quimico(0, aeat(0)), conPeso)).toEqual([expect.stringContaining('no es un porcentaje')]);
  });
});
