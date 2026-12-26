/** Codigos de la casilla 44 en los documentos requeridos de la ficha TARIC. */
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const TaricCode = require('../../src/models/TaricCode');
const taricService = require('../../src/services/taricService');

describe('documentos requeridos de la ficha TARIC', () => {
  usarBaseDeDatosEnMemoria();

  test.each([
    ['0201300000', { N853: 'MAPA' }],
    ['0702000099', { N851: 'MAPA' }],
    ['8517130000', { 'DOC-CE': undefined }]
  ])('%s', async (code, esperados) => {
    await TaricCode.create({ code, description: { es: 'Mercancía', en: 'Goods' }, duties: { thirdCountry: 1 }, vat: { applicable: 21 }, level: 10, isLeaf: true, isActive: true });
    const { documents } = await taricService.getRequiredDocuments(code, 'CN');
    const porCodigo = Object.fromEntries(documents.map((d) => [d.code, d.authority]));
    expect(porCodigo).toMatchObject(esperados);
    // C400 es el CITES; Y922, pieles de perro y gato.
    expect(Object.keys(porCodigo)).not.toEqual(expect.arrayContaining(['C400']));
    expect(Object.keys(porCodigo)).not.toEqual(expect.arrayContaining(['Y922']));
  });
});
