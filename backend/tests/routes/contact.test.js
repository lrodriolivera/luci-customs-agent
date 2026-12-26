/** El contacto solo dice «enviado» si el correo ha salido (HUMO-17). */
jest.mock('../../src/services/emailService', () => ({ sendEmail: jest.fn() }));
const express = require('express');
const request = require('supertest');
const { sendEmail } = require('../../src/services/emailService');

const app = express().use(express.json()).use('/api/contact', require('../../src/routes/contact'));
const DATOS = { name: 'Ana', email: 'ana@x.es', message: '<b>Hola</b>' };
const enviar = (body = DATOS) => request(app).post('/api/contact').send(body);

test('correo enviado -> 200, con el texto escapado', async () => {
  sendEmail.mockResolvedValue({ success: true });
  expect((await enviar()).status).toBe(200);
  expect(sendEmail.mock.calls[0][2]).toContain('&lt;b&gt;Hola');
});

test('correo sin configurar o con error -> 502, no «enviado»', async () => {
  sendEmail.mockResolvedValue({ success: false, reason: 'not_configured' });
  expect((await enviar()).status).toBe(502);
  sendEmail.mockRejectedValue(new Error('SMTP'));
  const res = await enviar();
  expect(res.status).toBe(502);
  expect(res.body.success).toBe(false);
});

test('faltan datos -> 400', async () => {
  expect((await enviar({ name: 'Ana' })).status).toBe(400);
});
