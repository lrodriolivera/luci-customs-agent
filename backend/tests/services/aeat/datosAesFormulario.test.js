const fs = require('fs');
const path = require('path');
const { normalizarAes, normalizarContenedores } = require('../../../src/services/aeat/datosAesFormulario');

const lista = (n) => Array.from({ length: n }, (_, i) => ({ number: `MSCU${String(1000000 + i)}`, sealNumber: `P${i}`, goodsItems: [1] }));

describe('exportador particular (AES-10)', () => {
  test('sin naturaleza elegida es 99; solo valen 2X y 99; sin particular no se guarda', () => {
    expect(normalizarAes({ exportadorParticular: true }).aes).toMatchObject({ exportadorParticular: true, naturalezaTransaccion: '99' });
    expect(normalizarAes({ exportadorParticular: true, naturalezaTransaccion: '11' }).errores.join()).toMatch(/99, 21, 22, 23/);
    expect(normalizarAes({ naturalezaTransaccion: '21' }).aes).toMatchObject({ exportadorParticular: false, naturalezaTransaccion: '' });
  });
});

describe('contenedores del AES (AES-20)', () => {
  test('admite 100 contenedores, cada uno con su precinto', () => {
    const { containers, errores } = normalizarContenedores(lista(100));
    expect(errores).toEqual([]);
    expect(containers).toHaveLength(100);
  });

  test('el máximo es el del esquema oficial CC515C de la AEAT', () => {
    const xsd = fs.readFileSync(path.join(__dirname, '../../fixtures/aeat-aes-xsd/ES_ctypes_v514.xsd'), 'utf8');
    const maximo = Number(/name="TransportEquipment" type="[^"]+" minOccurs="0" maxOccurs="(\d+)"/.exec(xsd)[1]);
    expect(normalizarContenedores(lista(maximo)).errores).toEqual([]);
    expect(normalizarContenedores(lista(maximo + 1)).errores).toEqual([`Los contenedores deben ser una lista (${maximo} como máximo)`]);
  });
});
