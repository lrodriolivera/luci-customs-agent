/**
 * El panel solo enseña datos de la empresa del usuario (HUMO-02).
 *
 * /alerts y /stats consultaban sin ningun filtro: cualquier usuario veia los
 * expedientes, requerimientos, garantias y controles de todas las empresas. Y
 * el aviso de «garantia agotada» leia campos que el modelo no tiene, asi que
 * saltaba con todas las garantias activas.
 */
jest.mock('../../src/config/logger', () => ({
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()
}));

let mockUsuario;
jest.mock('../../src/middleware/auth', () => ({
  auth: (req, _res, next) => { req.user = mockUsuario; next(); }
}));

const mongoose = require('mongoose');
const request = require('supertest');
const express = require('express');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const { Expedition, Requirement, Guarantee, SpecialRegime, ParaduaneroControl } = require('../../src/models');
const expeditionController = require('../../src/controllers/expeditionController');

const app = express();
app.use('/api/dashboard', require('../../src/routes/dashboard'));
app.get('/api/expeditions', (req, _res, next) => { req.user = mockUsuario; next(); }, expeditionController.list);

usarBaseDeDatosEnMemoria();

const id = () => new mongoose.Types.ObjectId();
const DIA = 24 * 60 * 60 * 1000;
const enDias = (n) => new Date(Date.now() + n * DIA);
const A = { _id: id(), role: 'admin', tenantId: id() };
const B = { _id: id(), role: 'admin', tenantId: id() };

/** Un aviso de cada clase para la empresa del usuario. insertOne: sin validar el resto del modelo. */
async function sembrar(usuario, marca) {
  const expedicion = id();
  await Expedition.collection.insertOne({
    _id: expedicion, expeditionId: `EXP-${marca}`, tenantId: usuario.tenantId, status: 'red_channel', deletedAt: null,
    declaration: { channel: 'red', channelAssignedAt: enDias(-3) }, createdAt: new Date()
  });
  await Requirement.collection.insertMany([1, -5].map((d) => ({
    requirementNumber: `REQ-${marca}${d}`, tenantId: usuario.tenantId, expeditionId: expedicion,
    status: 'pending', deadline: enDias(d), createdAt: new Date()
  })));
  await Guarantee.collection.insertMany([
    { reference: `BAJA-${marca}`, owner: usuario._id, status: 'active', totalAmount: 1000, availableAmount: 50, validUntil: enDias(300) },
    { reference: `LLENA-${marca}`, owner: usuario._id, status: 'active', totalAmount: 50000, availableAmount: 50000, validUntil: enDias(10) }
  ]);
  await SpecialRegime.collection.insertOne({
    reference: `RE-${marca}`, owner: usuario._id, status: 'active', regimeCode: '51', deadlineDate: enDias(5)
  });
  await ParaduaneroControl.collection.insertOne({
    controlNumber: `C-${marca}`, controlType: 'MAPA', tenantId: usuario.tenantId, expeditionId: expedicion, status: 'documents_required', createdAt: enDias(-2)
  });
}

beforeEach(async () => {
  mockUsuario = A;
  await sembrar(A, 'A');
  await sembrar(B, 'B');
});

test('las alertas son solo las de la empresa del usuario, una de cada clase', async () => {
  const { body } = await request(app).get('/api/dashboard/alerts').expect(200);
  const { alerts, stats } = body.data;

  expect(stats.byType).toEqual({
    requirement_deadline: 1, requirement_overdue: 1, red_channel_pending: 1,
    guarantee_low_balance: 1, guarantee_expiring: 1, regime_expiring: 1, paraduanero_pending: 1
  });
  expect(JSON.stringify(alerts)).not.toMatch(/-B/);
});

test('una garantía con todo su saldo no avisa de saldo bajo y el enlace abre la avisada', async () => {
  const { body } = await request(app).get('/api/dashboard/alerts').expect(200);
  const bajas = body.data.alerts.filter((a) => a.type === 'guarantee_low_balance');
  expect(bajas.map((a) => a.message)).toEqual(['BAJA-A: 95% utilizado']);
  expect(bajas[0].link).toBe(`/guarantees?id=${bajas[0].id}`);
});

test('los contadores son solo los de la empresa del usuario', async () => {
  const { body } = await request(app).get('/api/dashboard/stats').expect(200);
  expect(body.data.expeditions).toMatchObject({ total: 1, byStatus: { red_channel: 1 } });
  expect(body.data.requirements).toMatchObject({ total: 2, overdue: 1 });
  expect(body.data.guarantees).toEqual({ active: 2, totalAmount: 51000, availableAmount: 50050 });
});

test('un admin sin empresa no ve los datos de las demás', async () => {
  mockUsuario = { _id: id(), role: 'admin' };
  const alertas = await request(app).get('/api/dashboard/alerts').expect(200);
  expect(alertas.body.data.alerts).toEqual([]);
  const lista = await request(app).get('/api/expeditions').expect(200);
  expect(lista.body.data.expeditions).toEqual([]);
});

test('la lista pagina, dice el total y no admite límites absurdos', async () => {
  await Expedition.collection.insertMany(Array.from({ length: 24 }, (_, i) => ({
    expeditionId: `EXP-L${i}`, tenantId: A.tenantId, status: 'draft', deletedAt: null, createdAt: enDias(-i - 1)
  })));
  const p2 = await request(app).get('/api/expeditions?page=2').expect(200);
  expect(p2.body.data.expeditions).toHaveLength(5);
  expect(p2.body.data.pagination).toEqual({ page: 2, limit: 20, total: 25, pages: 2 });
  const enorme = await request(app).get('/api/expeditions?limit=100000&page=-3').expect(200);
  expect(enorme.body.data.pagination).toMatchObject({ page: 1, limit: 100 });
});
