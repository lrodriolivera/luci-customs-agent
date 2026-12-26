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
