/** Derechos antidumping tal como los escribe el fichero de la Comisión (diciembre de 2026). */
const { leerDerecho, ramaAplicable } = require('../../../../src/services/taric/codigosAdicionales/derechoCondicionado');

const con = (...c) => new Set(c);

describe('leer el derecho de una medida antidumping', () => {
  test.each([
    ['79.000 % ', [{ certificado: null, importe: 79, unidad: null }]],
    ['NIHIL ', [{ certificado: null, importe: 0, unidad: null }]],
    ['0.740 EUR KGM ', [{ certificado: null, importe: 0.74, unidad: 'KGM' }]],
    ['1,140.000 EUR TNE ', [{ certificado: null, importe: 1140, unidad: 'TNE' }]],
    ['172.200 EUR TNE I ', [{ certificado: null, importe: 172.2, unidad: 'TNEI' }]],
    ['42.730 EUR NAR ', [{ certificado: null, importe: 42.73, unidad: 'NAR' }]]
  ])('%s', (texto, ramas) => expect(leerDerecho(texto)).toEqual(ramas));

  test('con condiciones: la rama del certificado y la que se aplica sin él', () => {
    const ramas = leerDerecho('Cond:  A cert: D-008 (01):6.600 % ; A (01):24.200 % ');
    expect(ramas).toEqual([{ certificado: 'D008', importe: 6.6, unidad: null }, { certificado: null, importe: 24.2, unidad: null }]);
    expect(ramaAplicable(ramas, con('D008')).importe).toBe(6.6);
    expect(ramaAplicable(ramas, con('N380')).importe).toBe(24.2);
  });

  test('una rama que no se entiende no impide aplicar las demás', () => {
    const ramas = leerDerecho('Cond:  A cert: K-520 (01):; A cert: D-008 (01):99.800 % ; A (01):110.600 % ');
    expect(ramas.map((r) => [r.certificado, r.importe])).toEqual([['K520', null], ['D008', 99.8], [null, 110.6]]);
  });

  test.each(['Cond:  F 325.000 EUR/MIL(01):0.000 EUR MIL ; F (01):27.500 % ', '3.000 EUR ENC ENP ', '', 'Cond:  A (09):'])('lo que no sabe liquidar no lo inventa: %s', (texto) => {
    expect(leerDerecho(texto)).toBeNull();
  });
});
