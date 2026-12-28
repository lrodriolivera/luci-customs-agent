const { comprobarLoQueLuciNoDeclara } = require('../../../src/services/aeat/h1NoGestionado');
const { normalizarDocumentosC44 } = require('../../../src/services/aeat/documentosC44');

const faltaCon = (regime, additionalProcedure) => {
  const faltan = [];
  comprobarLoQueLuciNoDeclara({ declaration: { regime, additionalProcedure } }, faltan);
  return faltan;
};

describe('lo que LUCI aún no declara en el H1', () => {
  test.each([['4000', undefined], ['4000', '000'], ['4000', 'C08'], ['4400', undefined], ['6110', 'F01'], ['5100', undefined]])('%s con %s se presenta', (r, a) => {
    expect(faltaCon(r, a)).toEqual([]);
  });

  test.each(['F48', 'F53'])('venta a distancia %s: ya se declara', (a) => {
    expect(faltaCon('4000', a)).toEqual([]);
  });

  test.each(['4200', '6300'])('%s ya se declara', (r) => {
    expect(faltaCon(r)).toEqual([]);
  });

  test('importación temporal: pide el supuesto si no está (D30 no vale)', () => {
    expect(faltaCon('5300')[0]).toMatch(/D01 a D29, o D51/);
    expect(faltaCon('5300', 'D30')[0]).toMatch(/D01 a D29, o D51/);
    expect(faltaCon('5300', 'D12')).toEqual([]);
    expect(faltaCon('5300', 'D51')).toEqual([]);
  });

  test('71.00: en el H1, solo con destino Gibraltar', () => {
    expect(faltaCon('7100')).toEqual([expect.stringMatching(/Gibraltar/)]);
  });

  test('Gibraltar: ya se declara', () => {
    expect(faltaCon('4000', '5GI')).toEqual([]);
    expect(faltaCon('7100', '5GA')).toEqual([]);
  });

  test.each(['Y040', 'Y041', 'Y042'])('%s ya no va en la casilla 44', (tipo) => {
    expect(() => normalizarDocumentosC44([{ tipo, referencia: 'ESB12345678' }])).toThrow(/ya no lo admite/);
  });
});
