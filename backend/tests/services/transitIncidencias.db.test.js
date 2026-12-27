/** Incidencias del transporte en tránsito (tarjeta 552389). */
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const { Transit } = require('../../src/models');
const transitService = require('../../src/services/transitService');
const { construirIncidencia } = require('../../src/services/transit/incidencias');

usarBaseDeDatosEnMemoria();

const oid = () => new mongoose.Types.ObjectId();
const USUARIO = { _id: oid(), name: 'Ana Pérez' };
const DATOS = { type: 'seal_broken', place: 'Zaragoza', description: 'Precinto P1 cortado', occurredAt: '2026-12-20T10:30:00.000Z' };
const AHORA = new Date('2026-12-27T12:00:00Z');

const insertar = async (status) => {
  const { insertedId } = await Transit.collection.insertOne({ owner: USUARIO._id, status, lrn: `L-${oid()}`, transitType: 'T1' });
  return insertedId;
};

test('guarda la incidencia de un tránsito en curso con quién la registró', async () => {
  const id = await insertar('in_transit');
  await transitService.recordIncident(id, { ...DATOS, recordedByName: 'Otra persona' }, USUARIO);
  const { incidents, status } = await Transit.findById(id).lean();
  expect(incidents).toHaveLength(1);
  expect(incidents[0]).toMatchObject({ type: 'seal_broken', place: 'Zaragoza', customsNotified: false, recordedByName: 'Ana Pérez' });
  expect(status).toBe('in_transit');
});

test('no se registra en un borrador ni en el tránsito de otra persona', async () => {
  await expect(transitService.recordIncident(await insertar('draft'), DATOS, USUARIO)).rejects.toThrow('en curso');
  await expect(transitService.recordIncident(await insertar('in_transit'), DATOS, { _id: oid() })).rejects.toThrow('no encontrado');
});

test.each([
  ['el tipo', { type: 'constructor' }, 'tipo'],
  ['el lugar', { place: '  ' }, 'lugar'],
  ['la descripción', { description: { $ne: '' } }, 'Describe'],
  ['la fecha', { occurredAt: 'ayer' }, 'fecha'],
  ['una fecha futura', { occurredAt: '2027-01-01T00:00:00Z' }, 'futura']
])('exige %s', (_n, cambio, mensaje) => {
  expect(() => construirIncidencia({ ...DATOS, ...cambio }, USUARIO, AHORA)).toThrow(mensaje);
});
