/**
 * Preferencias contestaba «No hay acuerdos preferenciales» para unos 30 paises que si
 * tienen acuerdo con la UE (y que el Motor de Reglas si conocia).
 */
const preferencesService = require('../../../src/services/preferencesService');
const rulesEngine = require('../../../src/services/rulesEngine');
const { ACUERDOS_UE } = require('../../../src/services/preferencias/acuerdosUe');

const CON_ACUERDO = [
  'AR', 'BR', 'UY', 'PY', 'CO', 'PE', 'EC', 'GT', 'HN', 'NI', 'SV', 'CR', 'PA', 'DO', 'JM', 'TT',
  'ZA', 'BW', 'LS', 'SZ', 'NA', 'MZ', 'CI', 'GH', 'CM', 'MU', 'SC', 'MG', 'FJ', 'PG',
  'UA', 'GE', 'MD', 'LB', 'LI', 'FO', 'NZ', 'SG', 'AD', 'SM', 'XC', 'XL'
];

test.each(CON_ACUERDO)('%s tiene acuerdo en Preferencias y en el Motor de Reglas', (pais) => {
  const conPrueba = preferencesService.findApplicableAgreements(pais).filter(a => a.certificate && a.legalBasis);
  expect(conPrueba.length).toBeGreaterThan(0);
  expect(rulesEngine.checkPreferences({ originCountry: pais }).available).toBe(true);
});

test.each(['US', 'CN', 'AU', 'RU'])('%s sigue sin acuerdo', (pais) => {
  expect(preferencesService.findApplicableAgreements(pais)).toEqual([]);
});

test('donde solo vale la declaración del exportador, el EUR.1 no se ofrece ni se acepta', async () => {
  for (const pais of ['BR', 'NZ', 'SG', 'CI', 'GH']) {
    const [a] = preferencesService.findApplicableAgreements(pais);
    expect(a.proofKind).toBe('exporter_declaration');
    expect(a.certificate).not.toMatch(/EUR\.1/);
    const v = await preferencesService.validateCertificate({
      type: 'EUR.1', certificateNumber: 'BR123456', issuedDate: new Date(), exporterName: 'X', consigneeName: 'Y', originCountry: pais
    });
    expect(v.valid).toBe(false);
  }
});

test('Ghana: el Motor de Reglas pide exportador registrado, no EUR.1 (desde el 20-8-2023)', () => {
  expect(rulesEngine.checkPreferences({ originCountry: 'GH' }).proofOfOrigin).toEqual(['REX']);
});

test('la validez de la prueba solo se afirma con la fuente; si no, se pide comprobarla', () => {
  const [andino] = preferencesService.findApplicableAgreements('CO');
  const requisito = preferencesService.getRequirements(andino).find(r => r.type === 'certificate');
  expect(requisito.validityPeriod).toMatch(/compruébelo/);
  expect(preferencesService.findApplicableAgreements('CR')[0].proofValidity).toMatch(/^12 meses/);
  expect(preferencesService.findApplicableAgreements('ZA')[0].proofValidity).toMatch(/^10 meses/);
});

test('cada país está en un solo acuerdo de esta lista', () => {
  const paises = Object.values(ACUERDOS_UE).flatMap(a => a.countries);
  expect(new Set(paises).size).toBe(paises.length);
});

describe('África Oriental y Meridional: la prueba depende del país', () => {
    const preferencias = require('../../../src/services/preferencesService');
    const reglas = require('../../../src/services/rulesEngine');
    const motivos = async (originCountry) => JSON.stringify(await preferencias.validateCertificate({
      type: 'EUR.1', certificateNumber: 'A1', originCountry, issuedDate: new Date().toISOString(), exporterName: 'x', consigneeName: 'y'
    }));

    test.each(['MG', 'SC'])('%s: el EUR.1 no vale', async (pais) => {
      const r = JSON.parse(await motivos(pais));
      expect(r.valid).toBe(false);
      expect(r.issues).toHaveLength(1);
      expect(r.issues[0].message).toMatch(/EUR\.1/);
      const [acuerdo] = reglas.getApplicableAgreements(pais).filter(a => a.name.startsWith('EU-ESA'));
      expect(acuerdo.certificate).toBe('REX');
    });

    test('MU: el EUR.1 no se rechaza', async () => {
      expect(JSON.parse(await motivos('MU')).valid).toBe(true);
    });

    test('Ghana: el Motor de Reglas dice exportador registrado en todas sus respuestas', () => {
      expect(reglas.getApplicableAgreements('GH')[0].certificate).toBe('REX');
    });
});
