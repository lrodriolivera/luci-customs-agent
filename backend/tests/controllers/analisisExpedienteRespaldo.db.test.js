/** Analisis del expediente cuando la IA principal no responde: lo hace el modelo de respaldo. */
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const { esperarHasta } = require('../helpers/esperarHasta');

let usuario;
const aiService = require('../../src/services/aiService');
const { Expedition } = require('../../src/models');
const controlador = require('../../src/controllers/expeditionController');

usarBaseDeDatosEnMemoria();

const oid = () => new mongoose.Types.ObjectId();
const app = express();
app.use((req, res, next) => { req.user = usuario; next(); });
app.post('/:id/ai/detect-inconsistencies', controlador.aiDetectInconsistencies);
app.get('/:id/ai/detect-inconsistencies/:trabajo', controlador.leerAnalisisPendiente);

const TENANT = oid();
let id;
beforeEach(async () => {
  usuario = { _id: oid(), tenantId: TENANT, role: 'agent' };
  id = (await Expedition.create({
    tenantId: TENANT, createdBy: usuario._id, operationType: 'export', transportMode: 'road', status: 'draft',
    client: { companyName: 'Cliente Test', nif: 'B11111111' },
    goods: [{ itemNumber: 1, description: 'Naranjas', quantity: 1, invoiceValue: 100 }]
  }))._id;
  jest.spyOn(aiService, 'detectInconsistencies').mockRejectedValue(new Error('sin saldo'));
});
afterEach(() => { jest.restoreAllMocks(); aiService.modeloRespaldo = null; });

/** Sondea el trabajo hasta que termina. El margen es amplio: con la bateria entera en paralelo tarda mas de un segundo. */
async function resultadoDe(ruta) {
  let respuesta;
  await esperarHasta(async () => { respuesta = await request(app).get(ruta); return respuesta.status; }, 200, { timeoutMs: 8000, descripcion: 'el resultado del respaldo' });
  return respuesta;
}

test('responde 202, guarda el resultado y solo lo lee quien lo pidio', async () => {
  aiService.modeloRespaldo = { url: 'http://local', modelo: 'q' };
  jest.spyOn(aiService, 'analizarExpedienteConRespaldo').mockResolvedValue({ inconsistencies: [], respaldoLocal: true });
  const { body } = await request(app).post(`/${id}/ai/detect-inconsistencies`).expect(202);
  const ruta = `/${id}/ai/detect-inconsistencies/${body.data.trabajo}`;
  const respuesta = await resultadoDe(ruta);
  expect(respuesta.body.data.respaldoLocal).toBe(true);
  expect((await Expedition.findById(id).lean()).aiAnalysis.inconsistencies.analyzedAt).toBeInstanceOf(Date);
  usuario = { ...usuario, _id: oid() };
  await request(app).get(ruta).expect(404);
});

test('sin modelo de respaldo sigue dando el error', async () => {
  aiService.modeloRespaldo = null;
  await request(app).post(`/${id}/ai/detect-inconsistencies`).expect(500);
});

test('no pisa un analisis guardado mientras trabajaba el respaldo', async () => {
  aiService.modeloRespaldo = { url: 'http://local', modelo: 'q' };
  jest.spyOn(aiService, 'analizarExpedienteConRespaldo').mockImplementation(async () => {
    await Expedition.updateOne({ _id: id }, { $set: { 'aiAnalysis.inconsistencies': { totalIssues: 3, analyzedAt: new Date(Date.now() + 1000) } } });
    return { inconsistencies: [], totalIssues: 0, respaldoLocal: true };
  });
  const { body } = await request(app).post(`/${id}/ai/detect-inconsistencies`).expect(202);
  await resultadoDe(`/${id}/ai/detect-inconsistencies/${body.data.trabajo}`);
  expect((await Expedition.findById(id).lean()).aiAnalysis.inconsistencies.totalIssues).toBe(3);
});
