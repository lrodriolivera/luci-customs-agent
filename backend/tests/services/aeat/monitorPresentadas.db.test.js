/**
 * Monitor AEAT con los datos reales de la base (HUMO-13): salen las
 * declaraciones presentadas desde el expediente, el H7 y el transito, solo las
 * de la empresa, y la prediccion llega con circuito y porcentajes.
 */
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../../helpers/memoryDb');
const { Expedition, H7Declaration, Transit } = require('../../../src/models');
const { unirConPresentadas } = require('../../../src/services/aeat/declaracionesPresentadas');
const monitor = require('../../../src/services/aeat/aeatStatusMonitorService');

usarBaseDeDatosEnMemoria();

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();

test('une el seguimiento con lo presentado, sin repetir y sin mezclar empresas', async () => {
  await Expedition.collection.insertMany([
    { expeditionId: 'E1', tenantId: A, status: 'levante', deletedAt: null, declaration: { type: 'H1', mrn: 'MRN-H1', channel: 'green', submittedAt: new Date() } },
    { expeditionId: 'E2', tenantId: A, status: 'declaration_submitted', deletedAt: null, declaration: { type: 'AES', mrn: 'MRN-AES' } },
    { expeditionId: 'E3', tenantId: A, status: 'draft', deletedAt: null, declaration: {} },
    { expeditionId: 'E4', tenantId: B, status: 'levante', deletedAt: null, declaration: { type: 'H1', mrn: 'MRN-AJENO' } }
  ]);
  await H7Declaration.collection.insertOne({ reference: 'H7-1', tenantId: A, status: 'released', mrn: 'MRN-H7', deletedAt: null });
  await Transit.collection.insertOne({ transitNumber: 'T1', tenantId: A, status: 'released', mrn: 'MRN-NCTS' });

  const r = await unirConPresentadas(
    { total: 1, declarations: [{ mrn: 'MRN-H1', type: 'H1', currentStatus: 'RELEASED' }] },
    { tenantId: String(A) }
  );
  expect(r.declarations.map(d => `${d.mrn}:${d.declarationType}:${d.status}`).sort()).toEqual([
    'MRN-AES:AES:submitted', 'MRN-H1:H1:released', 'MRN-H7:H7:released', 'MRN-NCTS:NCTS:released'
  ]);
  expect(r.total).toBe(4);
});

test('la prediccion trae circuito, puntuacion y probabilidades que suman 1', async () => {
  const p = await monitor.predictInspectionChannel({
    operationData: { originCountry: 'CN', customsValue: 120000 }, goods: [{ taricCode: '8517130000' }]
  });
  expect(['green', 'yellow', 'orange', 'red']).toContain(p.predictedChannel);
  expect(p.riskScore).toEqual(expect.any(Number));
  expect(Object.values(p.channelProbabilities).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  expect(p.luciAnalysis.factors).toContain('Valor aduanero elevado');
});
