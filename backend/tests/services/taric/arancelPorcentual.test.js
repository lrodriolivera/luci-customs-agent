const { arancelPorcentual } = require('../../../src/services/taric/arancelPorcentual');

test.each([
  ['0 % oficial', { thirdCountry: 0, origen: { fuente: 'taric_oficial' } }, 0],
  ['porcentaje', { thirdCountry: 12 }, 12],
  ['precio de entrada (tomate, H1-47)', { thirdCountry: 0, origen: { fuente: 'no_calculable' } }, undefined],
  ['sin dato', { thirdCountry: null }, undefined],
  ['sin derechos', undefined, undefined]
])('%s', (_caso, duties, esperado) => {
  expect(arancelPorcentual(duties)).toBe(esperado);
});
