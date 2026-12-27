/** Analisis del expediente con el modelo de respaldo. */
const { depurarAnalisis } = require('../../src/services/expediente/analisisRespaldo');

const expedition = { documents: [{ type: 'commercial_invoice' }] };

test('no reclama un documento ya subido ni enseña normas citadas de memoria', () => {
  const r = depurarAnalisis({
    missingRequired: [{ documentType: 'commercial_invoice', name: 'Factura' }, { documentType: 'cmr', name: 'CMR', regulation: 'Reglamento inventado' }],
    recommended: null
  }, expedition);
  expect(r.missingRequired).toEqual([{ documentType: 'cmr', name: 'CMR' }]);
  expect(r).toMatchObject({ recommended: [], respaldoLocal: true, model: 'Qwen 4 (respaldo)' });
});

test('los recuentos salen de la lista, no de lo que diga el modelo', () => {
  const r = depurarAnalisis({
    hasInconsistencies: false, totalIssues: 9, criticalIssues: 0,
    inconsistencies: [{ severity: 'CRITICAL', description: 'El neto supera al bruto' }, { severity: 'LOW' }]
  }, expedition);
  expect(r).toMatchObject({ hasInconsistencies: true, totalIssues: 1, criticalIssues: 1 });
});

test('un analisis que no termino sigue sin afirmar nada', () => {
  expect(depurarAnalisis({ analysisFailed: true, inconsistencies: [] }, expedition).hasInconsistencies).toBeNull();
});

test('no enseña una prediccion de canal', () => {
  expect(depurarAnalisis({ overallRiskLevel: 'LOW', channelPrediction: { green: 90 } }, {})).not.toHaveProperty('channelPrediction');
});
