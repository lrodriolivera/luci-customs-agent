jest.mock('../../../src/services/aeat/arancelIntegrado', () => ({ consultarArancelIntegrado: jest.fn() }));
const { consultarArancelIntegrado } = require('../../../src/services/aeat/arancelIntegrado');
const { avisosAeat, consultarTipos, preferenciaAeatPara, aplicarPreferenciaAeat } = require('../../../src/services/aeat/preferenciaCalculadora');

// Cerezas de Chile (Jenifer, 17/11/2026): 12 % general, 0 % con la medida 142.
const CEREZAS_CHILE = {
  existe: true, areaGeografica: 'CL',
  medidas: [
    { codigo: '103-APPL', tipo: 'ue', areaGeografica: 'TODOS ERGA OMNES', derecho: '12,000%' },
    { codigo: '142-PREF', tipo: 'ue', areaGeografica: 'CL - CHILE', derecho: '0,000%' },
    { codigo: 'IVA-IVA', tipo: 'iva', areaGeografica: 'TODOS', derecho: '4,000%' }
  ]
};
const PREF = { general: 12, derechoTexto: null, iva: 4, adicionales: [], preferencial: 0, medida: '142-PREF', codigoPreferencia: '300', preferencias: [{ codigo: '142-PREF', tipo: 0 }] };
const CALCULO = { customsValue: 1000, dutyRate: 12, dutyAmount: 120, adValoremDuty: 120, specificDuty: 0, vatRate: 4, vatBase: 1120, vatAmount: 44.8, totalTaxes: 164.8, totalToPay: 1164.8 };

describe('preferencia de la AEAT en la calculadora', () => {
  beforeEach(() => consultarArancelIntegrado.mockReset());

  test('lee el derecho general y la mejor preferencia del origen', async () => {
    consultarArancelIntegrado.mockResolvedValue(CEREZAS_CHILE);
    await expect(preferenciaAeatPara('0809290000', 'cl')).resolves.toEqual(PREF);
  });

  test('una preferencia sin porcentaje fijo no se da por inexistente (tomate de Marruecos, H1-47)', async () => {
    const condiciones = [{ derecho: '67,600 EUR / QN' }, { derecho: '0,000 EUR / QN' }];
    consultarArancelIntegrado.mockResolvedValue({
      existe: true, areaGeografica: 'MA',
      medidas: [
        { codigo: '103-APPL', tipo: 'ue', areaGeografica: 'TODOS ERGA OMNES', condiciones },
        { codigo: '142-PREF', tipo: 'ue', areaGeografica: 'MA Marruecos', condiciones },
        { codigo: '143-K+ORI', tipo: 'ue', areaGeografica: 'MA Marruecos', condiciones },
        { codigo: '143-K+ORI', tipo: 'ue', areaGeografica: 'MA Marruecos', condiciones }
      ]
    });
    const pref = await consultarTipos('0702001007', 'MA');
    expect(pref).toMatchObject({ preferencias: [], preferencial: null, sinPorcentaje: ['142-PREF', '143-K+ORI'] });
    const [aviso] = avisosAeat({ ...CALCULO, dutyRate: 14.4 }, { ...pref, iva: 4 }, '300');
    expect(aviso).toMatch(/la AEAT la recoge \(medida 142-PREF, 143-K\+ORI\)/);
    expect(avisosAeat(CALCULO, { ...pref, iva: 4 }, '200').join()).toMatch(/la AEAT no la recoge/);
  });

  test('sin origen, con un código incompleto o si la AEAT falla, no hay dato', async () => {
    consultarArancelIntegrado.mockRejectedValue(new Error('timeout'));
    await expect(preferenciaAeatPara('0809290000', '')).resolves.toBeNull();
    await expect(preferenciaAeatPara('080929', 'CL')).resolves.toBeNull();
    await expect(preferenciaAeatPara('0809290000', 'CL')).resolves.toBeNull();
  });

  test('con NMF elegido no cambia el cálculo (solo se informa)', () => {
    expect(aplicarPreferenciaAeat(CALCULO, PREF, '100')).toBe(CALCULO);
  });

  test('con una preferencia elegida aplica el 0 % y recalcula IVA y totales', () => {
    const r = aplicarPreferenciaAeat(CALCULO, PREF, '300');
    expect(r).toMatchObject({ dutyRate: 0, dutyAmount: 0, vatBase: 1000, vatAmount: 40, totalTaxes: 40, totalToPay: 1040 });
    expect(r.preferenceApplied.agreement).toMatch(/142-PREF/);
    expect(CALCULO.dutyAmount).toBe(120); // no muta el original
  });

  test('con derechos específicos no toca el cálculo', () => {
    const conEspecifico = { ...CALCULO, specificDuty: 50 };
    expect(aplicarPreferenciaAeat(conEspecifico, PREF, '300')).toBe(conEspecifico);
  });

  test('un cálculo pendiente no se toca', () => {
    const pendiente = { ...CALCULO, totalPending: true };
    expect(aplicarPreferenciaAeat(pendiente, PREF, '300')).toBe(pendiente);
  });

  test('si solo falta el derecho del precio de entrada, baja el porcentaje y sigue pendiente (H1-47)', () => {
    const r = aplicarPreferenciaAeat({ ...CALCULO, totalPending: true, pendingEntryPrice: true }, PREF, '300');
    expect(r).toMatchObject({ dutyRate: 0, dutyAmount: 0, totalPending: true });
    const avisos = avisosAeat({ ...CALCULO, totalPending: true }, { ...PREF, adicionales: [] }, '300').join(' ');
    expect(avisos).toMatch(/no ha podido calcular todo el derecho/);
  });

  test('el SPG no usa el tipo de un acuerdo, ni al revés (Kenia)', () => {
    const kenia = { ...PREF, preferencias: [{ codigo: '142-PREF', tipo: 0 }, { codigo: '142-PREF', tipo: 6.9, grupo: 'SPGL', spg: true }] };
    expect(aplicarPreferenciaAeat(CALCULO, kenia, '200').dutyRate).toBe(6.9);
    expect(aplicarPreferenciaAeat(CALCULO, kenia, '300').dutyRate).toBe(0);
    expect(aplicarPreferenciaAeat(CALCULO, PREF, '200')).toBe(CALCULO);
  });

  test('la preferencia no quita el antidumping', () => {
    const conAntidumping = { ...CALCULO, antidumpingDuty: 100, dutyAmount: 220, vatBase: 1220, vatAmount: 48.8, totalTaxes: 268.8, totalToPay: 1268.8 };
    expect(aplicarPreferenciaAeat(conAntidumping, PREF, '300')).toMatchObject({ dutyAmount: 100, vatBase: 1100, vatAmount: 44, totalToPay: 1144 });
  });

  test('lee un derecho por peso, no ofrece contingentes y devuelve el antidumping', async () => {
    consultarArancelIntegrado.mockResolvedValue({ existe: true, areaGeografica: 'CN', medidas: [
      { codigo: '103-APPL', tipo: 'ue', areaGeografica: 'TODOS ERGA OMNES', derecho: '41,900 EUR / QN' },
      { codigo: '143-K+ORI', tipo: 'ue', areaGeografica: 'CN China', derecho: '0%' },
      { codigo: '552-DUMPD', tipo: 'ue', areaGeografica: 'CN China', derecho: '79,000%' }
    ] });
    await expect(consultarTipos('1701991000', 'CN')).resolves.toMatchObject({
      general: null, derechoTexto: '41,900 EUR / QN', preferencial: null, adicionales: [{ codigo: '552-DUMPD', derecho: '79,000%' }]
    });
  });

  test('consulta la AEAT en la fecha de importación', async () => {
    consultarArancelIntegrado.mockResolvedValue(CEREZAS_CHILE);
    await preferenciaAeatPara('0809290000', 'CL', '2026-09-15');
    expect(consultarArancelIntegrado).toHaveBeenLastCalledWith({ codigo: '0809290000', origen: 'CL', fecha: new Date('2026-09-15') });
  });

  test('avisa si el cálculo no coincide con la AEAT, si falta el antidumping o si la preferencia no se aplica', () => {
    expect(avisosAeat(CALCULO, PREF, '100')).toEqual([]);
    expect(avisosAeat(CALCULO, null, '300')).toEqual([]);
    expect(avisosAeat({ ...CALCULO, dutyRate: 8 }, PREF, '100')[0]).toMatch(/es 8 %, pero la AEAT publica 12 %/);
    expect(avisosAeat({ ...CALCULO, vatRate: 21 }, PREF, '100')[0]).toMatch(/IVA de este cálculo es 21 %/);
    expect(avisosAeat(CALCULO, { ...PREF, adicionales: [{ codigo: '552-DUMPD', derecho: '79,000%' }] }, '100')[0]).toMatch(/552-DUMPD: 79,000%/);
    expect(avisosAeat(CALCULO, PREF, '200')[0]).toMatch(/no se ha aplicado/);
  });
});
