/** Las rutas de normativa respondían sin sesión y llamaban a la IA sin límite (UAT por IA, 26/Dic/2026). */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../../src/middleware/auth', () => ({
  auth: (req, res, next) => {
    const id = req.headers.authorization;
    if (!id) return res.status(401).json({ success: false });
    req.user = { _id: id };
    return next();
  }
}));
jest.mock('../../src/services/aiService', () => ({ analyzeRegulation: jest.fn(), askLuci: jest.fn() }));

const express = require('express');
const request = require('supertest');
const aiService = require('../../src/services/aiService');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use('/api/regulations', require('../../src/routes/regulations'));

const enviar = (ruta, cuerpo, usuario = 'u1') =>
  request(app).post(`/api/regulations/${ruta}`).set('Authorization', usuario).send(cuerpo);

beforeEach(() => {
  aiService.askLuci.mockResolvedValue({ message: 'ok' });
  aiService.analyzeRegulation.mockResolvedValue({ message: 'ok' });
});

test.each([
  ['post', '/query'], ['post', '/analyze'], ['post', '/analyze-classification'],
  ['get', '/search?q=x'], ['get', '/boe/search?q=x'], ['get', '/eurlex/search?q=x'],
  ['get', '/document?source=BOE&id=x'], ['get', '/article?celex=x&article=1'], ['get', '/cau/catalog'], ['get', '/boe/catalog']
])('%s %s exige sesión', async (metodo, ruta) => {
  await request(app)[metodo](`/api/regulations${ruta}`).expect(401);
  expect(aiService.askLuci).not.toHaveBeenCalled();
});

test('con sesión se responde', async () => {
  await enviar('query', { question: '¿Qué es el CAU?' }).expect(200);
  await request(app).get('/api/regulations/cau/catalog').set('Authorization', 'u1').expect(200);
});

test.each([
  ['query', { question: 'a'.repeat(2001) }, /pregunta admite hasta 2000/],
  ['analyze', { documentId: 'D', question: 'a'.repeat(2001) }, /pregunta/],
  ['analyze', { documentId: 'D', question: 'q', content: 'a'.repeat(100001) }, /content/],
  ['analyze', { documentId: 'D', question: 'q', content: { length: 1 } }, /texto/],
  ['analyze-classification', { productDescription: 'a'.repeat(5001) }, /productDescription/],
  ['analyze-classification', { productDescription: 'x', regulations: Array(51).fill({ id: 'a' }) }, /hasta 50/]
])('%s rechaza lo que se pasa de tamaño sin llamar a la IA', async (ruta, cuerpo, mensaje) => {
  const r = await enviar(ruta, cuerpo, 'u2').expect(400);
  expect(r.body.error).toMatch(mensaje);
  expect(aiService.askLuci).not.toHaveBeenCalled();
  expect(aiService.analyzeRegulation).not.toHaveBeenCalled();
});

test('un usuario agota su cupo de IA sin afectar a otro ni a las búsquedas', async () => {
  let ultima;
  for (let i = 0; i < 41; i++) ultima = await enviar('query', { question: 'q' }, 'insistente');
  expect(ultima.status).toBe(429);
  await enviar('query', { question: 'q' }, 'otra').expect(200);
  await request(app).get('/api/regulations/cau/catalog').set('Authorization', 'insistente').expect(200);
});
