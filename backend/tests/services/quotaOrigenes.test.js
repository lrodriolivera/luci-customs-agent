const { origenAdmitido } = require('../../src/services/quotaOrigenes');

test.each([
  ['Túnez', 'TN', true], ['Túnez', 'KP', false],
  ['Rusia, Federación de', 'RU', true], ['Africa del Sur', 'ZA', true], ['Feroe (Islas)', 'FO', true],
  ['Kosovo', 'XK', true], ['Mercosur', 'AR', true], ['Mercosur', 'CL', false],
  ['ERGA OMNES', 'CN', true], ['Todos los terceros países', 'CN', true],
  ['Orígenes múltiples', 'CN', null], ['Socios de ALC', 'CN', null],
  ['Productos de seda o de algodón tejidos en telares a mano (Handloom)', 'IN', null],
  [null, 'CN', null], ['Túnez', '', null]
])('%s con origen %s → %s', (texto, pais, esperado) => {
  expect(origenAdmitido(texto, pais)).toBe(esperado);
});
