const { porcentaje, tiposAeat, diferencias, tiposParaAplicar } = require('../../../src/services/aeat/contrasteArancel');

const medida = (codigo, derecho, extra = {}) => ({ codigo, tipo: /^IVA/.test(codigo) ? 'iva' : (/^\d/.test(codigo) ? 'ue' : 'nacional'), areaGeografica: 'TODOS ERGA OMNES', derecho, documentos: [], ...extra });
const CN = { existe: true, areaGeografica: 'CN', medidas: [medida('103-APPL', '12,000%'), medida('107-LVC', '3,000 EUR'), medida('COM-COMER'), medida('IVA-IVA', '21,000%')] };
const VN = { ...CN, areaGeografica: 'VN', medidas: [...CN.medidas, medida('142-PREF', '0%', { areaGeografica: 'VN Vietnam' })] };

describe('porcentaje', () => {
  test.each([['12,000%', 12], ['0%', 0], ['4,5 %', 4.5], ['3,000 EUR', null], [undefined, null]])('%s -> %s', (entrada, salida) => {
    expect(porcentaje(entrada)).toBe(salida);
  });
});

describe('tiposAeat', () => {
  test('general, IVA y sin preferencias para China', () => {
    expect(tiposAeat(CN)).toEqual({ general: 12, preferencias: [], iva: 21 });
  });
  test('preferencia solo si su área es el origen consultado', () => {
    expect(tiposAeat(VN).preferencias).toEqual([{ codigo: '142-PREF', tipo: 0 }]);
    expect(tiposAeat({ ...VN, areaGeografica: 'CN' }).preferencias).toEqual([]);
  });
});

describe('diferencias', () => {
  test('arancel e IVA distintos', () => {
    expect(diferencias({ dutyRate: 8, vatRate: 10 }, CN)).toEqual([
      { campo: 'arancel', expediente: 8, aeat: 12 },
      { campo: 'iva', expediente: 10, aeat: 21 }
    ]);
  });
  test('coinciden: sin diferencias', () => {
    expect(diferencias({ dutyRate: 12, vatRate: 21 }, CN)).toEqual([]);
  });
  test('una preferencia del origen no es diferencia', () => {
    expect(diferencias({ dutyRate: 0, vatRate: 21 }, VN)).toEqual([]);
  });
  test('sin tipos en la partida o código inexistente no se compara', () => {
    expect(diferencias({}, CN)).toEqual([]);
    expect(diferencias({ dutyRate: 5 }, { existe: false, medidas: [] })).toEqual([]);
  });
});

describe('derecho general por peso (aceite de oliva 1509200010, H1-17)', () => {
  const TN = { existe: true, areaGeografica: 'TN', medidas: [medida('103-APPL', '124,500 EUR/100 KG'), medida('IVA-IVA', '4,000%')] };

  test('un 0 % en la partida es una diferencia, no una coincidencia', () => {
    expect(diferencias({ dutyRate: 0, vatRate: 4 }, TN)).toEqual([{ campo: 'arancel', expediente: 0, aeat: '124,500 EUR/100 KG' }]);
  });
  test('una preferencia del origen sí vale', () => {
    const conPreferencia = { ...TN, medidas: [...TN.medidas, medida('142-PREF', '0%', { areaGeografica: 'TN Túnez' })] };
    expect(diferencias({ dutyRate: 0, vatRate: 4 }, conPreferencia)).toEqual([]);
  });
  test('al aplicarlo dice cuál es el derecho', () => {
    expect(() => tiposParaAplicar(TN)).toThrow(/124,500 EUR\/100 KG/);
  });
});

describe('tiposParaAplicar', () => {
  test('por defecto el general y el IVA', () => {
    expect(tiposParaAplicar(CN)).toEqual({ dutyRate: 12, vatRate: 21, medidaArancel: '103-APPL' });
  });
  test('una preferencia elegida del origen', () => {
    expect(tiposParaAplicar(VN, '142-PREF')).toEqual({ dutyRate: 0, vatRate: 21, medidaArancel: '142-PREF' });
  });
  test('una preferencia que no es del origen se rechaza', () => {
    expect(() => tiposParaAplicar(CN, '142-PREF')).toThrow(expect.objectContaining({ codigo: 'PREFERENCIA_NO_VALIDA' }));
  });
  test('sin derecho general en porcentaje no se aplica nada', () => {
    expect(() => tiposParaAplicar({ existe: true, areaGeografica: 'CN', medidas: [medida('IVA-IVA', '21%')] }))
      .toThrow(expect.objectContaining({ codigo: 'SIN_ARANCEL' }));
  });
});

// UAT 26/12/2026 (3ce063): las preferencias de grupos de países (SPG, América
// Central…) se descartaban y Bangladés y Pakistán salían «No Elegible».
describe('preferencias de grupos de países', () => {
  const con = (origen, ...medidas) => ({ ...CN, areaGeografica: origen, medidas: [...CN.medidas, ...medidas] });
  const SPGE = 'SPGE GSP+ (régimen especial de estímulo del desarrollo sostenible y la gobernanza)';
  const SPGL = 'SPGL SPG - Régimen general';
  // Kenia, 26/12/2026: la AEAT devuelve la del país y la del grupo.
  const KE = con('KE', medida('142-PREF', '6,900%', { areaGeografica: SPGL }), medida('142-PREF', '0%', { areaGeografica: 'KE Kenia' }));

  test('SPG+ de Pakistán: es preferencia, no diferencia y se puede aplicar', () => {
    const PK = con('PK', medida('142-PREF', '0%', { areaGeografica: SPGE }));
    expect(tiposAeat(PK).preferencias).toEqual([{ codigo: '142-PREF', tipo: 0, grupo: SPGE, spg: true }]);
    expect(diferencias({ dutyRate: 0, vatRate: 21 }, PK)).toEqual([]);
    expect(tiposParaAplicar(PK, '142-PREF')).toEqual({ dutyRate: 0, vatRate: 21, medidaArancel: '142-PREF', grupoMedida: SPGE });
  });
  test('EBA por el código del TARIC y América Central, que no es SPG', () => {
    expect(tiposAeat(con('BD', medida('142-PREF', '0%', { areaGeografica: '2005 GSP-EBA' }))).preferencias[0]).toMatchObject({ tipo: 0, spg: true });
    expect(tiposAeat(con('CR', medida('142-PREF', '0%', { areaGeografica: 'CAMER América Central' }))).preferencias[0]).toMatchObject({ tipo: 0, spg: false });
  });
  test('con dos preferencias del mismo código se aplica la elegida; sin decir grupo, la del país', () => {
    expect(tiposAeat(KE).preferencias.map((p) => p.tipo)).toEqual([0, 6.9]);
    expect(tiposParaAplicar(KE, '142-PREF')).toEqual({ dutyRate: 0, vatRate: 21, medidaArancel: '142-PREF' });
    expect(tiposParaAplicar(KE, '142-PREF', SPGL)).toMatchObject({ dutyRate: 6.9, grupoMedida: SPGL });
  });
  test('no lo son: el país excluido del grupo, otro país, erga omnes, mercancías reimportadas ni otras medidas 1xx', () => {
    const IN = con('IN',
      medida('142-PREF', '9,600%', { areaGeografica: SPGL, exclusiones: 'India (IN)' }),
      medida('142-PREF', '0%', { areaGeografica: 'KR Corea del Sur' }),
      medida('119-AIRWO', '0%'),
      medida('142-PREF', '0%', { areaGeografica: '1006 Acuerdo UE-Canada: bienes reimportados' }),
      medida('122-KC', '0%', { areaGeografica: 'ALLTC Todos los paises terceros' }));
    expect(tiposAeat(IN).preferencias).toEqual([]);
  });
  test('sin país de origen no hay preferencias', () => {
    expect(tiposAeat(con('1011', medida('142-PREF', '0%', { areaGeografica: SPGL }))).preferencias).toEqual([]);
  });
});
