/** Analisis del expediente con el modelo de respaldo. */
// La consulta de preferencias a la AEAT tiene sus propias pruebas.
jest.mock('../../src/services/aeat/preferenciasExpediente', () => ({ preferenciasDelExpediente: async () => '' }));
const { depurarAnalisis } = require('../../src/services/expediente/analisisRespaldo');

const expedition = { documents: [{ type: 'commercial_invoice' }] };
const docs = (r) => depurarAnalisis('suggestMissingDocuments', r, expedition);
const riesgo = (r) => depurarAnalisis('analyzeExpeditionRisk', r, expedition);
const incoherencias = (r) => depurarAnalisis('detectInconsistencies', r, expedition);

test('no reclama un documento ya subido ni enseña normas citadas de memoria', () => {
  const r = docs({
    missingRequired: [{ documentType: 'commercial_invoice', name: 'Factura' }, { documentType: 'cmr', name: 'CMR', regulation: 'Reglamento inventado' }, 'Seguro'],
    recommended: null
  });
  expect(r.missingRequired.map((d) => d.name)).toEqual(['CMR', 'Seguro']);
  expect(JSON.stringify(r)).not.toContain('inventado');
  expect(r).toMatchObject({ recommended: [], respaldoLocal: true, model: 'Qwen 4 (respaldo)' });
});

test('los recuentos salen de la lista, no de lo que diga el modelo', () => {
  const r = incoherencias({
    hasInconsistencies: false, totalIssues: 9,
    inconsistencies: [{ severity: 'critical', description: 'El neto supera al bruto' }, { severity: 'LOW', message: 'Falta el pais' }]
  });
  expect(r).toMatchObject({ hasInconsistencies: true, totalIssues: 2, criticalIssues: 1 });
  expect(incoherencias({ inconsistencies: [] }).hasInconsistencies).toBe(false);
});

test.each([
  ['sin lista', () => incoherencias({})],
  ['lista que no es lista', () => incoherencias({ inconsistencies: {} })],
  ['elemento sin descripcion', () => incoherencias({ inconsistencies: [{ severity: 'HIGH', issue: 'neto > bruto' }] })],
  ['elemento nulo', () => incoherencias({ inconsistencies: [null] })],
  ['documentos sin lista', () => docs({ recommended: [] })],
  ['riesgo sin nivel', () => riesgo({})],
  ['nivel desconocido', () => riesgo({ overallRiskLevel: 'ALTO' })],
  ['analisis fallido', () => incoherencias({ analysisFailed: true, inconsistencies: [] })]
])('una respuesta con mala forma es un error, no un «sin problemas»: %s', (_caso, pedir) => {
  expect(pedir).toThrow('modelo de respaldo');
});

test('el riesgo sale sin prediccion de canal y con recomendaciones en texto', () => {
  const r = riesgo({
    overallRiskLevel: 'high', overallRiskScore: 400, channelPrediction: { green: 90 },
    recommendations: ['Revisar', { description: 'Pedir CMR' }, { otra: 1 }]
  });
  expect(r).toMatchObject({ overallRiskLevel: 'HIGH', overallRiskScore: null, recommendations: ['Revisar', 'Pedir CMR'] });
  expect(r).not.toHaveProperty('channelPrediction');
});

test('el resumen de documentos no opina sobre el IVA: no tiene el dato (H1-57)', () => {
  const summary = 'Falta la autorización. Se aplica el tipo general del 2,7 %; EUR.1 no procede. La importación desde China está exenta de IVA, por lo que no hace falta aval.';
  expect(docs({ missingRequired: [], summary }).summary).toBe('Falta la autorización. Se aplica el tipo general del 2,7 %; EUR.1 no procede.');
});
