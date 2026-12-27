/** «Cálculo Inteligente» de la garantia: ignoraba lo tecleado y no se veia importe (UAT por IA, 26/Dic/2026). */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
const aiService = require('../../src/services/aiService');

const operacion = { regime: 'transit', subType: 'T1', customsValue: 0, dutyAmount: 1200, vatAmount: 2500, duration: 3, oeaStatus: 'AEOC' };

describe('calculateSmartGuaranteeAmount', () => {
  let llamada;
  beforeEach(() => { llamada = jest.spyOn(aiService, 'callClaude'); });
  afterEach(() => jest.restoreAllMocks());

  test('usa los derechos, el IVA, la duración y el OEA de la pantalla', async () => {
    llamada.mockResolvedValue({ content: '{"calculation":{"finalAmount":3700}}' });
    await aiService.calculateSmartGuaranteeAmount(operacion);
    const prompt = llamada.mock.calls[0][2];
    expect(prompt).toContain('Derechos de importación: 1200 EUR');
    expect(prompt).toContain('IVA: 2500 EUR');
    expect(prompt).toContain('Duración: 3 meses');
    expect(prompt).toContain('Subtipo: T1');
    expect(prompt).toContain('AEOC');
    expect(prompt).toContain('Valor CIF/Aduanero: sin informar');
  });

  // 930 EUR calculados y 1.023 EUR «recomendados» con un 10 % sin base en la norma (H1-31).
  test('no pide ni devuelve un margen sobre la garantía', async () => {
    llamada.mockResolvedValue({
      content: JSON.stringify({ calculation: { finalAmount: 930, recommendedAmount: 1023, safetyMargin: { percent: 10, amount: 93 } } })
    });
    const r = await aiService.calculateSmartGuaranteeAmount(operacion);
    expect(llamada.mock.calls[0][2]).not.toMatch(/safetyMargin|recommendedAmount|Margen de seguridad recomendado/);
    expect(llamada.mock.calls[0][2]).toContain('art. 90 del CAU');
    expect(r.calculation.finalAmount).toBe(930);
    expect(r.calculation).not.toHaveProperty('recommendedAmount');
    expect(r.calculation).not.toHaveProperty('safetyMargin');
  });

  test('devuelve los campos que lee la pantalla', async () => {
    llamada.mockResolvedValue({
      content: JSON.stringify({
        calculation: { baseGuaranteeAmount: 3700, finalAmount: 1850, recommendedAmount: 2000, oeaReduction: { applicable: true, reductionPercent: 50, reductionAmount: 1850 } },
        specialConsiderations: [{ consideration: 'Garantía global', impact: 'Exige autorización' }],
        alternatives: [{ scenario: 'Individual', amount: 3700, conditions: 'Sin autorización' }]
      })
    });
    const r = await aiService.calculateSmartGuaranteeAmount(operacion);
    expect(r.calculation).toMatchObject({ baseAmount: 3700, adjustedAmount: 1850, finalAmount: 1850, reductions: ['Reducción OEA: 50 % (1850 EUR)'] });
    expect(r.specialConsiderations[0]).toMatchObject({ factor: 'Garantía global', impact: 'Exige autorización' });
    expect(r.alternatives[0]).toMatchObject({ scenario: 'Individual', benefit: 'Sin autorización' });
  });

  // La deuda ya ha nacido: 100 % o 30 %, nunca 50 % ni dispensa (art. 95.3 del CAU, H1-31).
  test('en pago diferido quita las alternativas que no caben', async () => {
    llamada.mockResolvedValue({
      content: JSON.stringify({
        calculation: { totalPotentialDebt: 3100, finalAmount: 930 },
        alternatives: [3100, 1550, 930, 0].map((amount) => ({ scenario: `${amount}`, amount }))
      })
    });
    const importes = async (regime) => (await aiService.calculateSmartGuaranteeAmount({ ...operacion, regime })).alternatives.map((a) => a.amount);
    expect(await importes('duty_deferment')).toEqual([3100, 930]);
    expect(await importes('transit')).toEqual([3100, 1550, 930, 0]);
  });

  test.each([['no es JSON'], ['{"calculation":{}}']])('no presenta una garantía de 0 EUR si la respuesta no vale: %s', async (content) => {
    llamada.mockResolvedValue({ content });
    const r = await aiService.calculateSmartGuaranteeAmount(operacion);
    expect(r).toMatchObject({ analysisFailed: true, calculation: null });
  });
});
