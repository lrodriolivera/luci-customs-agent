/**
 * 233d79: una H7 sin derecho fijo debe el arancel normal de la partida. LUCI
 * enseñaba un total sin el, con el IVA calculado como si no existiera. Desde el
 * Reglamento Delegado (UE) 2026/1022 el derecho fijo alcanza a toda venta a
 * distancia, asi que esto rige cuando acaba la medida transitoria (1/7/2028).
 */
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const TaricCode = require('../../src/models/TaricCode');
const { H7Declaration } = require('../../src/models');
const h7Service = require('../../src/services/h7Service');
const { conArancelDelCatalogo } = require('../../src/services/arancelH7');

usarBaseDeDatosEnMemoria();
const HOY = new Date('2026-12-28T12:00:00Z');
beforeEach(() => TaricCode.create([
  { code: '6109100000', level: 10, description: { es: 'Camisetas' }, duties: { thirdCountry: 12 } },
  { code: '4901990000', level: 10, description: { es: 'Libros' }, duties: { thirdCountry: 0 } }
]));

const camiseta = (extra = {}) => ({ description: 'Camiseta', taricCode: '61091000', quantity: 1, unitValue: 45, netWeight: 0.3, ...extra });
const libro = () => camiseta({ description: 'Libro', taricCode: '49019900' });
const FIN_DEL_TRANSITORIO = new Date('2028-07-02T00:00:00Z');
async function derechos(datos, fecha = FIN_DEL_TRANSITORIO) {
  const calculado = await conArancelDelCatalogo(h7Service.calculateValues({ carrier: { code: 'AIRGO' }, ...datos }), fecha);
  const declaracion = new H7Declaration(calculado);
  declaracion.calculateDuties(fecha);
  return declaracion.toObject().duties;
}

test('camiseta sin IOSS: 12 % de arancel, y el IVA lo incluye en la base', async () => {
  const d = await derechos({ items: [camiseta()] });
  expect(d.tariff).toMatchObject({ rate: 12, amount: 5.4, pending: false });
  expect(d.vat.amount).toBeCloseTo(11, 2); // (45 + 5,40 + 2 de tasa de la Unión) × 21 %
  expect(d.totalDue).toBeCloseTo(5.4 + 2 + 11 + d.handlingFee, 2);
});

test('libro: un 0 % del catálogo está calculado, no pendiente', async () => {
  expect((await derechos({ items: [libro()] })).tariff).toMatchObject({ rate: 0, amount: 0, pending: false });
});

test('artículos con tipos distintos: suma de los importes, sin un tipo único', async () => {
  expect((await derechos({ items: [camiseta(), libro()] })).tariff).toMatchObject({ rate: 0, amount: 5.4, pending: false });
});

test('código que no está en el catálogo: pendiente, nunca un 0 calculado', async () => {
  expect((await derechos({ items: [camiseta(), camiseta({ taricCode: '99999999' })] })).tariff).toMatchObject({ amount: 0, pending: true });
});

test('hasta el 1/7/2028, 3 € por artículo con cualquier transportista', async () => {
  expect((await derechos({ items: [camiseta()], iossNumber: 'IM2760000001' }, HOY)).tariff.amount).toBe(3);
  expect((await derechos({ items: [camiseta()], carrier: { code: 'DHL' } }, HOY)).tariff.amount).toBe(3);
  expect((await derechos({ items: [camiseta(), libro()], carrier: { code: 'CORREOS' } }, HOY)).tariff.amount).toBe(6);
});
