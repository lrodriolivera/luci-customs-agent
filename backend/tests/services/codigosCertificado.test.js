/**
 * Los certificados que pide el Motor de Reglas llevan el codigo que el TARIC da a ese documento (lista «Box 44 codes» de la
 * Comision, diciembre de 2026). C620 es el T2LF, C057 los gases fluorados, C400
 * el CITES, Y922 y Y923 pieles y residuos, y C633 no existe.
 */
jest.mock('../../src/config/logger');
const rulesEngine = require('../../src/services/rulesEngine');

const EQUIVOCADOS = /\b(C620|C633|C057|Y922|Y923)\b/;

describe('códigos de certificado', () => {
  test('Motor de Reglas', async () => {
    const goods = ['0102290000', '0201300000', '0702000099', '1604141800', '2005999000', '8471300000'].map((taricCode) => ({ taricCode }));
    const controles = await rulesEngine.determineParacustomsControls({ goods });
    const documentos = controles.flatMap((c) => c.documents);
    expect(documentos.filter((d) => EQUIVOCADOS.test(d))).toEqual([]);
    expect(documentos).toEqual(expect.arrayContaining([expect.stringMatching(/^N853 - /), 'N851 - Certificado Fitosanitario']));
  });
});
