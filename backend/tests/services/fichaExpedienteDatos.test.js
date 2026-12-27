/** Datos que recibe la IA al analizar un expediente. */
const { exportadorDe, nombreDocumento } = require('../../src/services/ayuda/fichaExpediente');

const client = { companyName: 'Ibertrade', nif: 'A35678903', address: { country: 'ES' } };

test('en una exportacion sin exportador propio, el exportador es el cliente', () => {
  expect(exportadorDe({ operationType: 'export', client })).toEqual({
    companyName: 'Ibertrade (es el cliente)', country: 'ES', vatNumber: 'A35678903'
  });
});

test('en una importacion no se confunde al cliente con el proveedor', () => {
  expect(exportadorDe({ operationType: 'import', client })).toEqual({});
  const exporter = { companyName: 'Shanghai Ltd', country: 'CN' };
  expect(exportadorDe({ operationType: 'export', client, exporter })).toBe(exporter);
});

test('la autorizacion de despacho se explica; un tipo desconocido sale tal cual', () => {
  expect(nombreDocumento('dispatch_authorization')).toContain('Poder de representacion aduanera');
  expect(nombreDocumento('raro')).toBe('raro');
});
