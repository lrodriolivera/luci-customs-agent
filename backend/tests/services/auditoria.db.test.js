/** Auditoria permanente: quien hizo que, por empresa (HUMO-16). */
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const AuditLog = require('../../src/models/AuditLog');
const auditService = require('../../src/services/auditService');
const auditoria = require('../../src/services/auditoria');

usarBaseDeDatosEnMemoria();

const USER = { _id: new mongoose.Types.ObjectId(), email: 'agente@a.es', role: 'admin', tenantId: new mongoose.Types.ObjectId() };

function app(user = USER) {
  const a = express();
  a.use(express.json(), auditService.middleware, auditoria.registrarEscrituras, (req, res, next) => { req.user = user; next(); });
  a.post('/api/expeditions', (req, res) => res.status(201).json({}));
  a.post('/api/auth/login', (req, res) => { req.audit({ action: 'login', resource: 'User' }); res.json({}); });
  a.post('/api/chat', (req, res) => res.json({}));
  a.put('/api/expeditions/:id', (req, res) => res.status(400).json({}));
  a.get('/api/expeditions', (req, res) => res.json({}));
  return a;
}

async function esperar(n) {
  for (let i = 0; i < 50 && (await AuditLog.countDocuments()) < n; i++) await new Promise(r => setTimeout(r, 20));
}

test('guarda altas y entradas, una vez cada una, y no las consultas ni los errores', async () => {
  const a = app();
  await request(a).post('/api/expeditions').send({ secreto: 'no-guardar' });
  await request(a).post('/api/auth/login').send({});
  await request(a).post('/api/chat').send({});
  await request(a).put('/api/expeditions/1').send({});
  await request(a).get('/api/expeditions');
  await esperar(2);
  const { logs, total } = await auditoria.listar(USER);
  expect(total).toBe(2);
  expect(logs.map(l => `${l.module}:${l.action}:${l.userName}`).sort()).toEqual(['auth:LOGIN:agente@a.es', 'expeditions:CREATE:agente@a.es']);
  expect(JSON.stringify(logs)).not.toContain('no-guardar');
});

test('filtra por modulo y accion, pagina y resume', async () => {
  await auditoria.registrarAdmin({ user: USER, method: 'POST' }, 'USER_CREATE', 'users', 'Creó usuario');
  await AuditLog.create({ tenantId: USER.tenantId, action: 'login', resource: 'User' });
  expect((await auditoria.listar(USER, { module: 'users' })).total).toBe(1);
  expect((await auditoria.listar(USER, { module: 'auth', action: 'LOGIN' })).total).toBe(1);
  expect((await auditoria.listar(USER, { action: 'CREATE' })).total).toBe(1);
  expect((await auditoria.listar(USER, { limit: 1 })).logs).toHaveLength(1);
  expect(await auditoria.estadisticas(USER)).toMatchObject({ totalLogs: 2, byModule: { users: 1, auth: 1 } });
});

test('un admin sin empresa no ve entradas de nadie', async () => {
  await AuditLog.create({ action: 'login_failed', resource: 'User' });
  expect((await auditoria.listar({ role: 'admin' })).total).toBe(0);
});

describe('consultas y escrituras de un mismo módulo', () => {
  const ID = '6560000000000000000000aa';
  const crearApp = () => {
    const a = express();
    a.use(express.json(), auditService.middleware, auditoria.registrarEscrituras, (req, res, next) => { req.user = USER; next(); });
    a.use((req, res) => res.json({}));
    return a;
  };

  test.each([
    ['post', 'classification/apply'], ['post', 'classification/ai/record-feedback'], ['delete', 'classification/cache/clean'],
    ['delete', 'calculation/cache'], ['post', 'ml/classify/feedback'], ['delete', `analytics/reports/${ID}`],
    ['post', 'analytics/reports/generate'], ['post', 'analytics/reports/schedule'], ['put', `analytics/kpis/${ID}/target`],
    ['post', 'calculation/total', { expeditionId: ID }], ['post', 'classification/suggest', { expeditionId: ID }]
  ])('%s %s deja constancia', async (metodo, ruta, cuerpo = {}) => {
    await request(crearApp())[metodo](`/api/${ruta}`).send(cuerpo).expect(200);
    await esperar(1);
    expect((await auditoria.listar(USER, { module: ruta.split('/')[0] })).total).toBe(1);
  });

  test('las consultas no se registran', async () => {
    const a = crearApp();
    const consultas = [
      'chat/ask-luci', `chat/${ID}`, 'calculation/duties', 'calculation/total', 'classification/suggest', 'classification/ai/full-analysis',
      'ml/predict-channel', 'ml/fraud/analyze', 'ml/auto-response/preview', 'analytics/query', 'analytics/predictions/volume',
      'analytics/ai/insights', 'regulations/query', 'special-regimes/ai/advise', 'special-regimes/calculate-duties/'
    ];
    for (const ruta of consultas) await request(a).post(`/api/${ruta}`).send({}).expect(200);
    await request(a).post('/api/expeditions').send({});
    await esperar(1);
    expect((await auditoria.listar(USER)).logs.map((l) => l.module)).toEqual(['expeditions']);
  });
});

describe('la auditoria se lee en español (HUMO-16)', () => {
  const Expedition = require('../../src/models/Expedition');
  const ID = new mongoose.Types.ObjectId();
  const entrada = (extra) => AuditLog.create({ tenantId: USER.tenantId, resource: 'expeditions', ...extra });

  test('dice que se hizo y en que expediente, sin direcciones internas', async () => {
    await Expedition.collection.insertOne({ _id: ID, tenantId: USER.tenantId, expeditionId: 'EXP-2026-PRUEBA01' });
    await entrada({
      action: 'UPDATE', resourceId: String(ID),
      metadata: { module: 'expeditions', description: `Cambio en /expeditions/${ID}` }
    });

    const [log] = (await auditoria.listar(USER)).logs;
    expect(log).toMatchObject({
      action: 'UPDATE', actionLabel: 'Cambio', moduleLabel: 'Expedientes',
      description: 'Cambio en Expedientes: EXP-2026-PRUEBA01'
    });
  });

  test('no revela la referencia de un expediente de otra empresa', async () => {
    await Expedition.collection.insertOne({ _id: ID, tenantId: new mongoose.Types.ObjectId(), expeditionId: 'EXP-2026-AJENO' });
    await entrada({ action: 'DELETE', resourceId: String(ID), metadata: { module: 'expeditions', description: `Borrado en /expeditions/${ID}` } });

    expect((await auditoria.listar(USER)).logs[0].description).toBe('Borrado en Expedientes');
  });

  test('conserva las descripciones de administracion y no enseña claves desconocidas', async () => {
    await entrada({ action: 'USER_CREATE', resource: 'users', metadata: { module: 'users', description: 'Creó usuario' } });
    await entrada({ action: 'algo_nuevo', resource: 'modulo-nuevo' });

    const { logs } = await auditoria.listar(USER);
    expect(logs.map((l) => [l.actionLabel, l.moduleLabel, l.description]).sort()).toEqual([
      ['Alta de usuario', 'Usuarios', 'Creó usuario'], ['Otra acción', 'Otro módulo', '']
    ]);
  });
});
