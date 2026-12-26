/**
 * Tipos estacionales contrastados con el TARIC de la Comision (medida 103, 2026-2027).
 */
const { SEASONAL_TARIFFS, getSeasonalTariff, hasSeasonalTariff } = require('../../src/data/seasonalTariffs');

const en = (codigo, mes, dia) => getSeasonalTariff(codigo, new Date(2026, mes - 1, dia));

test.each([
  // codigo, mes, dia, tipo, precio de entrada
  ['0806101090', 12, 15, 11.5, null],
  ['0806101090', 8, 15, 14.1, 54.6],
  ['0806101090', 7, 16, 14.1, null],
  ['0806101090', 11, 10, 11.5, 47.6],
  ['0805102290', 7, 15, 3.2, null],
  ['0805102290', 2, 15, 16, 35.4],
  ['0805102290', 4, 15, 10.4, 35.4],
  ['0702000007', 4, 10, 8.8, 112.6],
  ['0702000007', 9, 15, 14.4, 52.6],
  ['0702000007', 12, 26, 8.8, 67.6],
  ['0808108090', 5, 1, 0, 56.8],
  ['0707000599', 1, 10, 12.8, 67.5],
  ['0707000599', 6, 10, 16, 48.1]
])('%s el dia %#: %i/%i', (codigo, mes, dia, tipo, precio) => {
  const r = en(codigo, mes, dia);
  expect(r.currentRate).toBe(tipo);
  expect(r.currentEntryPrice).toBe(precio);
});

// Reg. (UE) 2025/1926: la Emperador lleva el 8 % solo en enero y diciembre; las
// clementinas monreales tienen un precio de entrada de 28,6 y las demás de 64,9.
test.each([
  ['0806101005', 1, 15, 8, null],
  ['0806101005', 12, 15, 8, null],
  ['0806101005', 8, 15, 14.1, 54.6],
  ['0805220011', 1, 15, 16, 28.6],
  ['0805220090', 1, 15, 16, 64.9]
])('subdivisión TARIC %s, mes %i', (codigo, mes, dia, tipo, precio) => {
  expect(en(codigo, mes, dia)).toMatchObject({ currentRate: tipo, currentEntryPrice: precio });
});

test('fuera de sus periodos no se toma el tipo de otra epoca', () => {
  expect(en('0701905000', 9, 1)).toBeNull();
  expect(hasSeasonalTariff('0701905000')).toBe(true);
});

test('el 29 de febrero tiene tipo', () => {
  expect(getSeasonalTariff('0805211010', new Date(2028, 1, 29)).currentEntryPrice).toBe(28.6);
});

test('el minimo especifico se dice en la etiqueta', () => {
  expect(en('0810100000', 6, 1)).toMatchObject({ currentRate: 12.8 });
  expect(en('0810100000', 6, 1).periodLabel).toContain('mínimo de 2,40 EUR/100 kg');
});

test('los periodos de cada codigo no se solapan', () => {
  for (const { seasons } of Object.values(SEASONAL_TARIFFS)) {
    seasons.slice(1).forEach((s, i) => expect(s.from > seasons[i].to).toBe(true));
  }
});
