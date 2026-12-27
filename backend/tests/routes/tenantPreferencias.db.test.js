/** PUT /api/tenant/preferences: Marca, Valores por Defecto y Notificaciones se guardan (HUMO-07). */
const express = require('express');
const request = require('supertest');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

jest.mock('../../src/middleware/auth', () => {
  const auth = (req, res, next) => { req.user = req.app.get('testUser'); next(); };
  return { auth, requireAuth: auth, requirePermission: () => (req, res, next) => next() };
});

const Tenant = require('../../src/models/Tenant');

usarBaseDeDatosEnMemoria();

function crearApp(user) {
  const app = express();
  app.use(express.json());
  app.set('testUser', user);
  app.use('/api', require('../../src/routes/tenant'));
  return app;
}

const sufijo = () => `${Date.now()}-${Math.round(performance.now() * 1000)}`;

async function crearTenant(extra = {}) {
  return Tenant.create({
    name: 'Aduanas Demo',
    slug: `aduanas-demo-${sufijo()}`,
    businessInfo: {
      type: 'customs_agent',
      nif: 'B12345678',
      eori: 'ESB12345678',
      rea: 'REA-1',
      address: { street: 'Calle Vieja 1', city: 'Zaragoza', postalCode: '50001', province: 'Zaragoza', country: 'ES' }
    },
    ...extra
  });
}

const usuario = (tenant, role) => ({ id: `u-${role}`, _id: `u-${role}`, role, tenantId: tenant._id });


const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const guardar = (user, body) => request(crearApp(user)).put('/api/tenant/preferences').send(body);

test('guarda solo lo enviado, en el tenant del usuario', async () => {
  const [mio, otro] = [await crearTenant(), await crearTenant()];
  const res = await guardar(usuario(mio, 'admin'), {
    branding: { companyName: 'Marca Nueva', primaryColor: '#FF5733', logo: PNG }, notifications: { weeklyReport: true }
  });
  expect(res.status).toBe(200);
  expect(res.body.data.settings.branding.companyName).toBe('Marca Nueva');
  const tras = await Tenant.findById(mio._id).lean();
  expect(tras.settings.branding).toMatchObject({ companyName: 'Marca Nueva', primaryColor: '#FF5733', logo: PNG });
  expect(tras.settings.notifications).toMatchObject({ weeklyReport: true });
  expect((await Tenant.findById(otro._id).lean()).settings?.branding?.companyName).toBeUndefined();
});

test.each([
  [{ branding: { primaryColor: 'rojo' } }],
  [{ branding: { logo: 'data:image/svg+xml;base64,PHN2Zz4=' } }],
  [{ defaults: { currency: 'XXX' } }],
  [{ security: { mfaRequired: true } }],
  [{ integrations: { apiKey: 'x' } }],
  [{}]
])('rechaza %j', async (body) => {
  const tenant = await crearTenant();
  expect((await guardar(usuario(tenant, 'admin'), body)).status).toBe(400);
});

test('un agente no puede guardar', async () => {
  const tenant = await crearTenant();
  expect((await guardar(usuario(tenant, 'agent'), { branding: { companyName: 'X' } })).status).toBe(403);
});
