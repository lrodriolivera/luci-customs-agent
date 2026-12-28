const { leerComposicionSpg, grupoSpgDelPais, paisesDelGrupoSpg, esAreaSpg, datosSpg } = require('../../../src/services/taric/gruposSpg');

const CABECERA = ['Country group', 'Start date', 'Language', 'Abbrev.', 'Country group descr.', 'Member country', 'Abbrev.', 'Description', 'Mbship start date', 'Mbship end date', 'End date'];
const fila = (grupo, pais, desde, hasta = '', idioma = 'EN') => [grupo, '', idioma, '', '', pais, '', '', desde, hasta, ''];

describe('composición oficial de los grupos del SPG', () => {
  test('lee los tres grupos con sus fechas y descarta los demás', () => {
    const grupos = leerComposicionSpg([CABECERA, fila('2005', 'BD', '01-01-1997'), fila('2020', 'KE', '01-10-2014', '31-12-2026'),
      fila('2027', 'PK', '01-01-2014', '31-12-2028'), fila('2027', 'PK', '01-01-2014', '31-12-2028', 'FR'), fila('1011', 'CN', '01-01-1997')]);
    expect(grupos).toEqual({
      2005: { BD: [{ desde: '1997-01-01', hasta: null }] },
      2020: { KE: [{ desde: '2014-10-01', hasta: '2026-12-31' }] },
      2027: { PK: [{ desde: '2014-01-01', hasta: '2028-12-31' }] }
    });
  });
  test('un fichero con otras columnas o sin algún grupo falla', () => {
    expect(() => leerComposicionSpg([['x']])).toThrow(/columnas/);
    expect(() => leerComposicionSpg([CABECERA, fila('2005', 'BD', '')])).toThrow(/composición/);
  });
  test('los datos guardados dicen de dónde salen', () => {
    expect(datosSpg().fuente).toMatchObject({ fichero: 'Geographical areas composition.xlsx', mes: expect.stringMatching(/^\d{4}-\d{2}$/) });
  });
  test.each([['BD', '2005'], ['pk', '2027'], ['IN', '2020'], ['EG', null], ['CN', null], ['', null]])('%s -> %s', (pais, grupo) => {
    expect(grupoSpgDelPais(pais, new Date('2026-12-26'))).toBe(grupo);
  });
  test('respeta la fecha de salida: Kenia deja el SPG el 31-12-2026', () => {
    expect(grupoSpgDelPais('KE', new Date('2026-12-26'))).toBe('2020');
    expect(grupoSpgDelPais('KE', new Date('2027-01-02'))).toBeNull();
  });
  test.each([['SPGL SPG - Régimen general', true], ['2027', true], ['XX GSP-EBA (un régimen especial a favor de los países menos desarrollados (Todo menos armas))', true], ['CAMER América Central', false], ['', false]])('área «%s» del SPG: %s', (area, si) => {
    expect(esAreaSpg(area)).toBe(si);
  });
});

describe('cambio de año del SPG: Kenia e Indonesia salen el 31-12-2026', () => {
  const preferencesService = require('../../../src/services/preferencesService');
  const rulesEngine = require('../../../src/services/rulesEngine');
  const claves = (pais) => preferencesService.findApplicableAgreements(pais).map((a) => a.key);
  const delMotor = (pais) => rulesEngine.getApplicableAgreements(pais).map((a) => a.name);
  const enFecha = (dia) => jest.useFakeTimers({ now: new Date(`${dia}T12:00:00Z`), doNotFake: ['nextTick', 'setImmediate'] });
  afterEach(() => jest.useRealTimers());

  test('el 31-12-2026 siguen siendo beneficiarios', () => {
    enFecha('2026-12-31');
    expect(claves('ID')).toEqual(['GSP']);
    expect(claves('KE')).toEqual(expect.arrayContaining(['GSP', 'EU-KENYA']));
    expect(delMotor('ID')).toEqual(['GSP']);
    expect(preferencesService.getAgreementInfo('GSP').legalBasis).toMatch(/978\/2012/);
  });

  test('el 1-1-2027 Indonesia y Kenia pasan del SPG a su acuerdo', () => {
    enFecha('2027-01-01');
    expect(claves('ID')).toEqual(['EU-INDONESIA']);
    expect(preferencesService.getAgreementInfo('EU-INDONESIA').certificate).toMatch(/U083/);
    expect(claves('KE')).toEqual(['EU-KENYA']);
    expect(delMotor('ID')).toEqual(['EU-Indonesia']);
    expect(delMotor('KE')).toEqual(['EU-Kenya']);
    expect(claves('IN')).toEqual(['GSP']);
    const { legalBasis } = preferencesService.getAgreementInfo('GSP');
    expect(legalBasis).toMatch(/2026\/1395.*2015\/2447/);
    expect(legalBasis).not.toMatch(/978\/2012/);
  });

  test('el Motor de Reglas no da SPG a países que ya no son beneficiarios', () => {
    for (const pais of ['CN', 'MA', 'PE', 'CO', 'EC', 'TH', 'VE', 'AM']) {
      expect(delMotor(pais).filter((n) => /^(GSP|GSP_PLUS|EBA)$/.test(n))).toEqual([]);
    }
    expect(delMotor('BD')).toEqual(['EBA']);
    expect(paisesDelGrupoSpg('2027')).toContain('PK');
  });
});
