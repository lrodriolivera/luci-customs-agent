/**
 * HUMO-09: un plazo o una inspeccion se encuentran por texto, sin adivinar la pagina.
 */
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const Deadline = require('../../src/models/Deadline');
const Inspection = require('../../src/models/Inspection');
require('../../src/models/User');
require('../../src/models/Expedition');
const plazos = require('../../src/controllers/deadlineController');
const inspecciones = require('../../src/controllers/inspectionController');

usarBaseDeDatosEnMemoria();
const tenantId = new mongoose.Types.ObjectId();
const otro = new mongoose.Types.ObjectId();
async function listar(ctrl, query) {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await ctrl.list({ user: { _id: new mongoose.Types.ObjectId(), tenantId }, query }, res);
  expect(res.statusCode).toBe(200);
  return res.body.data;
}

test('plazos: busca por título, literal y solo en la empresa', async () => {
  const base = { deadlineType: 'other', category: 'other', dueDate: new Date(), active: true };
  await Deadline.collection.insertMany([
    { ...base, tenantId, title: 'QA Requerimiento (12)' }, { ...base, tenantId, title: 'Garantía' }, { ...base, tenantId: otro, title: 'QA Requerimiento (12) ajeno' }
  ]);
  expect((await listar(plazos, { search: 'requerimiento (12)' })).deadlines.map((d) => d.title)).toEqual(['QA Requerimiento (12)']);
  expect((await listar(plazos, { search: '.*' })).total).toBe(0);
  expect((await listar(plazos, { search: { $ne: null } })).total).toBe(2);
});

test('inspecciones: busca por número, MRN o recinto', async () => {
  await Inspection.collection.insertMany([
    { tenantId, inspectionNumber: 'INS-1', mrn: '26ES1', location: { name: 'Recinto QA' } }, { tenantId, inspectionNumber: 'INS-2', mrn: '26ES2', location: { name: 'Muelle' } }
  ]);
  for (const search of ['ins-1', '26es1', 'recinto']) {
    expect((await listar(inspecciones, { search })).inspections.map((i) => i.inspectionNumber)).toEqual(['INS-1']);
  }
});
