/**
 * Nada simulado puede parecer real: solo la AEAT esta conectada y solo ella se prueba.
 */
const express = require('express');
const request = require('supertest');

jest.mock('../../../src/middleware/auth', () => ({ auth: (req, res, next) => next() }));
jest.mock('../../../src/services/aeat/estadoConexion', () => ({ estadoConexionAeat: jest.fn() }));
jest.mock('../../../src/services/aeat/aeatRealService', () => ({ testConnectivity: jest.fn() }));

const { estadoConexionAeat } = require('../../../src/services/aeat/estadoConexion');
const { testConnectivity } = require('../../../src/services/aeat/aeatRealService');

const app = express().use(express.json()).use('/api/integrations', require('../../../src/routes/integrations'));
const RUTA = '/api/integrations';

describe('/api/integrations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    estadoConexionAeat.mockReturnValue({ estado: 'connected', lastCheck: '2026-12-29T10:00:00Z', environment: 'test' });
  });

  test('la AEAT sale con su última prueba real y los demás, sin conexión y con el motivo', async () => {
    const { body } = await request(app).get(RUTA).expect(200);
    const estado = Object.fromEntries(body.data.sistemas.map(s => [s.code, s.status]));
    expect(estado).toEqual({ AEAT: 'active', VUA: 'inactive', TRACES: 'inactive', NCTS: 'inactive' });
    expect(body.data.sistemas.find(s => s.code === 'NCTS').message).toMatch(/a través de la AEAT/);
    expect(body.data.resumen).toEqual({ total: 4, active: 1, error: 0, unchecked: 0, inactive: 3 });
    expect(testConnectivity).not.toHaveBeenCalled();
  });

  test('la respuesta no contiene códigos de aduana, puestos ni servicios inventados', async () => {
    const { text } = await request(app).get(RUTA).expect(200);
    expect(text).not.toMatch(/simulation|FR000001|ESBCN01|DUA_IMP/);
  });

  test('una prueba con error se enseña como error', async () => {
    estadoConexionAeat.mockReturnValue({ estado: 'disconnected', lastCheck: 'x', environment: 'test' });
    const { body } = await request(app).get(RUTA);
    expect(body.data.sistemas[0].status).toBe('error');
  });

  test('probar la AEAT lanza la prueba de verdad', async () => {
    testConnectivity.mockResolvedValue({ success: true, connectivity: { environment: 'test', lastCheck: 'ahora' }, luciAnalysis: { message: 'ok' } });
    const { body } = await request(app).get(`${RUTA}/AEAT/test`).expect(200);
    expect(body.data).toEqual({ code: 'AEAT', success: true, status: 'active', environment: 'test', message: 'ok', timestamp: 'ahora' });
  });

  test.each(['VUA', 'TRACES', 'NCTS'])('probar %s no finge éxito', async (code) => {
    const { body } = await request(app).get(`${RUTA}/${code}/test`).expect(200);
    expect(body.data).toMatchObject({ success: false, status: 'inactive' });
  });

  test('sistema desconocido: 404; fallo de la prueba: 500 sin detalles internos', async () => {
    await request(app).get(`${RUTA}/OTRO/test`).expect(404);
    testConnectivity.mockRejectedValue(new Error('ruta interna'));
    const { text } = await request(app).get(`${RUTA}/AEAT/test`).expect(500);
    expect(text).not.toMatch(/ruta interna/);
  });

  test.each([
    ['post', '/vua/submit'], ['post', '/traces/ched'], ['get', '/traces/ched/X/status'],
    ['post', '/ncts/declaration'], ['post', '/ncts/arrival'], ['get', '/ncts/guarantee/GRN'], ['get', '/ncts/declaration/MRN/status']
  ])('la operación simulada %s %s ya no existe', async (metodo, ruta) => {
    await request(app)[metodo](RUTA + ruta).send({}).expect(404);
  });
});
