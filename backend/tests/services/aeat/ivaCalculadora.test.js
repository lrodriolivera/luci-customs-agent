jest.mock('../../../src/services/aeat/arancelIntegrado', () => ({ consultarArancelIntegrado: jest.fn() }));
const { consultarArancelIntegrado } = require('../../../src/services/aeat/arancelIntegrado');
const { consultarTipos } = require('../../../src/services/aeat/preferenciaCalculadora');
const { aplicarIvaAeat } = require('../../../src/services/aeat/ivaCalculadora');

// Mimbre de Chile, 10.000 EUR (Patricia y Jenifer, 29/12/2026).
const MIMBRE = { customsValue: 10000, dutyRate: 0, dutyAmount: 0, vatRate: 10, vatType: 'reduced', vatBase: 10000, vatAmount: 1000, totalTaxes: 1000, totalToPay: 11000 };

describe('IVA de la AEAT en la calculadora', () => {
  test('el mimbre pasa del 10 % al 21 % y cambian la cuota y los totales', () => {
    expect(aplicarIvaAeat(MIMBRE, { iva: 21 })).toMatchObject({
      vatRate: 21, vatType: 'standard', vatAmount: 2100, totalTaxes: 2100, totalToPay: 12100,
      vatDescription: expect.stringMatching(/21 % según el Arancel Integrado de la AEAT/)
    });
    expect(MIMBRE.vatRate).toBe(10);
  });

  test('el arancel sigue dentro de la base y del total', () => {
    const datos = { ...MIMBRE, dutyAmount: 1200, vatBase: 11200, vatAmount: 1120, totalTaxes: 2320, totalToPay: 12320 };
    expect(aplicarIvaAeat(datos, { iva: 21 })).toMatchObject({ vatAmount: 2352, totalTaxes: 3552, totalToPay: 13552 });
  });

  test.each([
    ['la AEAT no responde', null],
    ['la AEAT no da el IVA', { iva: null }],
    ['coincide', { iva: 10 }],
    ['la AEAT publica varios tipos', { iva: 21, ivaVarios: true }]
  ])('no cambia nada si %s', (_caso, aeat) => {
    expect(aplicarIvaAeat(MIMBRE, aeat)).toBe(MIMBRE);
  });

  test('consultarTipos marca los códigos con varios tipos de IVA', async () => {
    const iva = (derecho) => ({ codigo: 'IVA-IVA', tipo: 'iva', areaGeografica: 'TODOS', derecho });
    consultarArancelIntegrado.mockResolvedValue({ existe: true, areaGeografica: 'CL', medidas: [iva('21,000%'), iva('10,000%')] });
    await expect(consultarTipos('1401900000', 'CL')).resolves.toMatchObject({ iva: 21, ivaVarios: true });
    consultarArancelIntegrado.mockResolvedValue({ existe: true, areaGeografica: 'CL', medidas: [iva('21,000%'), iva('21,000%')] });
    expect(await consultarTipos('1401900000', 'CL')).not.toHaveProperty('ivaVarios');
  });
});
