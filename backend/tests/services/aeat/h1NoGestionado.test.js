const { comprobarLoQueLuciNoDeclara } = require('../../../src/services/aeat/h1NoGestionado');
const { normalizarDocumentosC44 } = require('../../../src/services/aeat/documentosC44');

const faltaCon = (regime, additionalProcedure) => {
  const faltan = [];
  comprobarLoQueLuciNoDeclara({ declaration: { regime, additionalProcedure } }, faltan);
  return faltan;
};

describe('lo que LUCI aún no declara en el H1', () => {
  test.each([['4000', undefined], ['4000', '000'], ['4000', 'C08'], ['4400', undefined], ['6100', 'F01']])('%s con %s se presenta', (r, a) => {
    expect(faltaCon(r, a)).toEqual([]);
  });

  test.each(['F48', 'F49', 'F53'])('venta a distancia %s: remite al H7', (a) => {
    expect(faltaCon('4000', a)).toEqual([expect.stringMatching(/usa el H7/)]);
  });

  test.each(['4200', '6300'])('%s: faltan los números de IVA', (r) => {
    expect(faltaCon(r)).toEqual([expect.stringMatching(/números de IVA del régimen/)]);
  });

  test('importación temporal: pide el supuesto si no está (D30 no vale)', () => {
    expect(faltaCon('5300')[0]).toMatch(/D01 a D29, o D51/);
    expect(faltaCon('5300', 'D30')[0]).toMatch(/D01 a D29, o D51/);
    expect(faltaCon('5300', 'D12')[0]).not.toMatch(/D01 a D29/);
    expect(faltaCon('5300', 'D51')[0]).toMatch(/autorización y garantía/);
  });

  test.each(['5100', '7100'])('%s: faltan autorización y garantía', (r) => {
    expect(faltaCon(r)).toEqual([expect.stringMatching(/autorización y garantía/)]);
  });

  test('Gibraltar', () => expect(faltaCon('4000', '5GI')).toEqual([expect.stringMatching(/Gibraltar/)]));

  test.each(['Y040', 'Y041', 'Y042'])('%s ya no va en la casilla 44', (tipo) => {
    expect(() => normalizarDocumentosC44([{ tipo, referencia: 'ESB12345678' }])).toThrow(/ya no lo admite/);
  });
});
