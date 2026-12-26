/**
 * Historial de busquedas de codigos TARIC. La ruta es publica y no leia la
 * sesion: la busqueda llegaba sin usuario, el modelo la rechazaba y el registro
 * repetia «Error guardando historial de busqueda». El historial salia vacio.
 */
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

const { User, TaricCode, TaricSearchHistory } = require('../../src/models');

usarBaseDeDatosEnMemoria();

const app = express();
app.use('/api/classification', require('../../src/routes/classification'));

const CODIGO = '8471300000';
const buscar = (token) => {
  const peticion = request(app).get(`/api/classification/taric/${CODIGO}`);
  return token ? peticion.set('Authorization', `Bearer ${token}`) : peticion;
};

beforeEach(async () => {
  await TaricCode.create({ code: CODIGO, description: { es: 'Máquinas portátiles' }, isLeaf: true, level: 10, breakdown: { chapter: '84', heading: '8471' } });
});

test('con sesión, la búsqueda queda en el historial del usuario', async () => {
  const user = await User.create({
    email: 'historial@t-a.es', password: 'Password123!', name: 'Historial', role: 'agent', tenantId: new mongoose.Types.ObjectId(), isActive: true
  });
  const token = user.generateAuthToken();

  expect((await buscar(token)).status).toBe(200);

  const guardadas = await TaricSearchHistory.find().lean();
  expect(guardadas).toHaveLength(1);
  expect(guardadas[0]).toMatchObject({ code: CODIGO, found: true, source: 'local_db' });
  expect(String(guardadas[0].userId)).toBe(String(user._id));
  const historial = await request(app).get('/api/classification/history').set('Authorization', `Bearer ${token}`);
  expect(historial.body.data.count).toBe(1);
});

test('sin sesión responde igual y no intenta guardar nada', async () => {
  const crear = jest.spyOn(TaricSearchHistory, 'create');
  expect((await buscar()).status).toBe(200);
  expect(crear).not.toHaveBeenCalled();
});
