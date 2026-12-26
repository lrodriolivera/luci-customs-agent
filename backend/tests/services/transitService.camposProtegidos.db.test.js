/** Alta y edición de tránsitos: el cuerpo no decide empresa, propietario, MRN ni estado (UAT por IA, 26/Dic/2026). */
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const { Transit, Expedition } = require('../../src/models');
const User = require('../../src/models/User');
const transitService = require('../../src/services/transitService');

usarBaseDeDatosEnMemoria();

const oid = () => new mongoose.Types.ObjectId();
const TENANT = oid();
let user;

// Lo que manda formularioATransito (frontend/src/components/Transit/transitFormulario.js).
const formulario = (extra = {}) => ({
  reference: 'REF-1', transitType: 'T1', additionalDeclarationType: 'D', locationAuthorisationNumber: '2801aaaaac',
  principal: { eori: 'ESB12345674', name: 'ACME', address: { street: 'Mayor 1', city: 'Madrid', postalCode: '28001', country: 'ES' } },
  departureOffice: { code: 'es002801', name: '', country: 'ES' }, destinationOffice: { code: 'ES002901', name: '', country: 'ES' },
  guarantee: { type: '1', grn: '26ES0002800000010', amount: 1500 }, route: { countries: ['ES'] },
  transport: {
    mode: '3', vehicleId: '1234ABC', nationality: 'ES', sealCount: 1,
    seals: [{ number: 'P1', sealType: 'customs', affixedBy: '' }], containers: [{ number: 'MSCU1234565' }]
  },
  goodsItems: [{
    itemNumber: 1, description: 'Tubos', taricCode: '73043100', grossWeight: 300, netWeight: 280,
    packages: { count: 5, packageType: 'CT', marks: 'S/M' }, previousDocuments: [{ type: 'N337', reference: '28016000001' }]
  }],
  ...extra
});

const PROHIBIDOS = () => ({
  tenantId: oid(), owner: oid(), mrn: '26ES002801501441J7', status: 'accepted', ncts: { estado: 'DE' },
  dates: { acceptance: new Date() }, deadlines: { arrivalDeadline: new Date() }, controlResult: { performed: true, type: 'A1' },
  messages: [{ type: 'IE028', direction: 'inbound' }], statusHistory: [{ status: 'accepted' }], enquiry: { initiated: true }
});

function comprobarProtegido(t) {
  const d = t.toObject();
  expect(String(d.tenantId)).toBe(String(TENANT));
  expect(String(d.owner)).toBe(String(user._id));
  expect(d.mrn).toBeUndefined();
  expect(d.status).toBe('draft');
  expect(d.ncts?.estado).toBeUndefined();
  expect(d.dates?.acceptance).toBeUndefined();
  expect(d.deadlines?.arrivalDeadline).toBeUndefined();
  expect(d.controlResult.performed).toBe(false);
  expect(d.enquiry.initiated).toBe(false);
  expect(d.messages).toHaveLength(0);
  expect(d.statusHistory.map((h) => h.status)).toEqual(['draft']);
}

beforeEach(async () => {
  user = await User.create({ name: 'A', email: 'a@x.es', password: 'secreto123', tenantId: TENANT });
});

test('el alta ignora los campos que pone el servidor y toma la empresa del usuario', async () => {
  const t = await transitService.create(formulario(PROHIBIDOS()), user._id);
  comprobarProtegido(await Transit.findById(t._id));
});

test('la edición ignora los campos que pone el servidor', async () => {
  const t = await transitService.create(formulario(), user._id);
  await transitService.update(t._id, formulario({ ...PROHIBIDOS(), reference: 'REF-2' }), user._id);
  const guardado = await Transit.findById(t._id);
  comprobarProtegido(guardado);
  expect(guardado.reference).toBe('REF-2');
});

test.each(['alta', 'edición'])('se guarda todo lo que envía el formulario: %s', async (caso) => {
  let t = await transitService.create(caso === 'alta' ? formulario() : formulario({ goodsItems: [], transport: { mode: '1' }, guarantee: { type: '2' } }), user._id);
  if (caso === 'edición') t = await transitService.update(t._id, formulario(), user._id);
  const d = (await Transit.findById(t._id)).toObject();
  expect(d).toMatchObject({
    reference: 'REF-1', transitType: 'T1', additionalDeclarationType: 'D', locationAuthorisationNumber: '2801AAAAAC',
    principal: formulario().principal, departureOffice: { code: 'ES002801' }, destinationOffice: { code: 'ES002901' },
    guarantee: { type: '1', grn: '26ES0002800000010', amount: 1500 }, route: { countries: ['ES'] },
    transport: { mode: '3', nationality: 'ES', sealCount: 1, identityAtDeparture: { identification: '1234ABC' } }
  });
  expect(d.transport.seals[0]).toMatchObject({ number: 'P1', sealType: 'customs' });
  expect(d.transport.containers[0].number).toBe('MSCU1234565');
  expect(d.goodsItems[0]).toMatchObject({ netWeight: 280, packages: { count: 5, packageType: 'CT', marks: 'S/M' } });
  expect(d.goodsItems[0].previousDocuments[0]).toMatchObject({ type: 'N337', reference: '28016000001' });
});

test('al editar no se puede vincular el expediente de otra empresa', async () => {
  const ajeno = await Expedition.create({
    tenantId: oid(), client: { nif: 'B99999999', companyName: 'Otra SL' }, transportMode: 'maritime', operationType: 'import'
  });
  const t = await transitService.create(formulario(), user._id);
  await expect(transitService.update(t._id, { expeditionId: ajeno._id }, user._id)).rejects.toThrow(/Expediente no encontrado/);
});

test('un borrador antiguo sin empresa la recibe al editarlo', async () => {
  const t = await transitService.create(formulario(), user._id);
  await Transit.updateOne({ _id: t._id }, { $unset: { tenantId: 1 } });
  await transitService.update(t._id, { notes: 'x' }, user._id);
  expect(String((await Transit.findById(t._id)).tenantId)).toBe(String(TENANT));
});
