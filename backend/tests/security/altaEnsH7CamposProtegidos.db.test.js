/**
 * El alta de ENS y de H7 guardaba el cuerpo entero: el cliente podía fijar la
 * empresa, el MRN, la presentación o la respuesta de la AEAT (26/12/2026).
 */
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

const { ENSDeclaration, H7Declaration, Expedition } = require('../../src/models');
const User = require('../../src/models/User');
const ensService = require('../../src/services/ensService');
const h7Service = require('../../src/services/h7Service');
const ensController = require('../../src/controllers/ensController');
const h7Controller = require('../../src/controllers/h7Controller');

usarBaseDeDatosEnMemoria();

const id = () => new mongoose.Types.ObjectId();
const EMPRESA = id();
const OTRA = id();
let user;

beforeEach(async () => {
  user = await User.create({ email: 'agente@luci.es', name: 'Agente', password: 'x'.repeat(60), tenantId: EMPRESA, role: 'agent' });
});

async function llamar(fn, req) {
  const res = { statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  await fn({ user, params: {}, query: {}, ...req }, res);
  return res;
}

const DE_LA_ADUANA = {
  _id: id(), tenantId: OTRA, createdBy: id(), reference: 'FALSA-1', mrn: '26ESH7A000067964R6', status: 'accepted',
  submittedAt: new Date('2026-01-01'), createdAt: new Date('2020-01-01'),
  aeatResponse: { code: 'AC', csv: 'CSVFALSO' },
  statusHistory: [{ status: 'accepted', reason: 'inventado' }], notes: [{ text: 'inventada' }]
};

function comprobarQueNoSeGuardan(doc) {
  expect(String(doc._id)).not.toBe(String(DE_LA_ADUANA._id));
  expect(String(doc.tenantId)).toBe(String(EMPRESA));
  expect(String(doc.createdBy)).toBe(String(user._id));
  expect(doc.reference).not.toBe('FALSA-1');
  expect(doc.mrn).toBeUndefined();
  expect(doc.status).toBe('draft');
  expect(doc.submittedAt).toBeUndefined();
  expect(doc.createdAt.getFullYear()).toBeGreaterThan(2020);
  expect(doc.aeatResponse?.csv).toBeUndefined();
  expect(doc.statusHistory.map((h) => h.reason).filter(Boolean)).toEqual([]);
  expect(doc.notes).toHaveLength(0);
}

// Lo que envía ENSDeclarationForm.jsx, con los campos que el modelo admite.
const formularioEns = () => ({
  transportMode: 'SEA',
  entryOffice: { code: 'ES001131', name: 'Algeciras', expectedArrival: new Date(Date.now() + 48 * 3600e3).toISOString() },
  carrier: { eori: 'ESB12345678', name: 'Naviera SL', address: { city: 'Cádiz', country: 'ES' } },
  transportMeans: { identification: 'IMO9999999', nationality: 'PA' },
  consignment: { referenceNumber: 'MBL-77', containerNumber: 'MSCU1234567', sealNumber: 'P-1', grossMass: '500', numberOfPackages: '10', goodsDescription: 'Camisetas' },
  consignor: { eori: 'CN1', name: 'Exportadora', address: { city: 'Shenzhen', country: 'CN' } },
  consignee: { eori: 'ESB2', name: 'Importadora', address: { city: 'Madrid', country: 'ES' } },
  isGroupage: false,
  houseConsignments: [{ sequenceNumber: 1, referenceNumber: 'HBL-9', consignee: { name: 'Final' }, consignor: { name: 'Origen' }, grossMass: 500, numberOfPackages: 10 }],
  goods: [{ itemNumber: 1, description: 'Camisetas', taricCode: '6109100010', grossMass: '500', numberOfPackages: '10', countryOfOrigin: 'CN' }],
  documents: [{ type: 'BL', documentNumber: 'MBL-77', name: 'bl.pdf', url: 'https://ejemplo.es/bl.pdf' }]
});

describe('ENS', () => {
  const DE_LA_ENS = {
    riskAssessment: { status: 'CLEARED' }, amendmentMRN: '26ESFALSO', cancellation: { reason: 'x' },
    arrival: { unloadingPlace: 'x' }, generatedXML: '<falso/>', amendments: [{ reason: 'x' }]
  };

  test('el alta ignora la empresa, el MRN y todo lo que pone la aduana', async () => {
    const r = await llamar(ensController.create, { body: { ...formularioEns(), ...DE_LA_ADUANA, ...DE_LA_ENS } });
    expect(r.statusCode).toBe(201);
    const doc = await ENSDeclaration.findOne().lean();
    comprobarQueNoSeGuardan(doc);
    expect(doc.riskAssessment.status).toBe('PENDING');
    for (const campo of ['amendmentMRN', 'cancellation', 'arrival', 'generatedXML']) expect(doc[campo]).toBeUndefined();
    expect(doc.amendments).toHaveLength(0);
  });

  test('el lote tampoco los acepta', async () => {
    await ensService.processBatch([{ ...formularioEns(), ...DE_LA_ADUANA, ...DE_LA_ENS }], user._id);
    comprobarQueNoSeGuardan(await ENSDeclaration.findOne().lean());
  });

  test('la edición tampoco los cambia', async () => {
    const { data } = await ensService.createDeclaration(formularioEns(), user._id);
    const { transportMode } = formularioEns();
    const r = await llamar(ensController.update, { params: { id: data._id }, body: { transportMode, ...DE_LA_ADUANA, ...DE_LA_ENS } });
    expect(r.statusCode).toBe(200);
    const doc = await ENSDeclaration.findOne().lean();
    comprobarQueNoSeGuardan(doc);
    expect(doc.generatedXML).toBeUndefined();
  });

  test('guarda todo lo que envía el formulario, y las búsquedas la encuentran', async () => {
    const enviado = formularioEns();
    const r = await llamar(ensController.create, { body: { ...formularioEns(), lrn: 'MI-LRN-1' } });
    expect(r.statusCode).toBe(201);
    const doc = await ENSDeclaration.findOne().lean();
    expect(doc).toMatchObject({
      lrn: 'MI-LRN-1', transportMode: 'SEA', carrier: enviado.carrier, transportMeans: enviado.transportMeans,
      consignor: enviado.consignor, consignee: enviado.consignee, documents: enviado.documents,
      entryOffice: { code: 'ES001131', name: 'Algeciras', expectedArrival: new Date(enviado.entryOffice.expectedArrival) },
      consignment: { ...enviado.consignment, grossMass: 500, numberOfPackages: 10 },
      houseConsignments: enviado.houseConsignments,
      goods: [{ description: 'Camisetas', commodityCode: '6109100010', grossMass: 500, numberOfPackages: 10, countryOfOrigin: 'CN' }]
    });
    expect((await ensService.getByContainer('MSCU1234567', user._id)).count).toBe(1);
    expect((await ensService.getByBillOfLading('MBL-77', user._id)).count).toBe(1);
    expect((await ensService.getByBillOfLading('HBL-9', user._id)).count).toBe(1);
  });

  test('solo se enlaza con un expediente de la propia empresa', async () => {
    const crear = (tenantId) => Expedition.create({
      tenantId, createdBy: user._id, operationType: 'import', transportMode: 'maritime', client: { companyName: 'C', nif: 'B1' }
    });
    const [propio, ajeno] = [await crear(EMPRESA), await crear(OTRA)];
    for (const expedition of [ajeno._id, 'no-es-un-id', { $ne: null }]) {
      const r = await llamar(ensController.create, { body: { ...formularioEns(), expedition } });
      expect(r.statusCode).toBe(400);
    }
    expect(await ENSDeclaration.countDocuments()).toBe(0);
    await llamar(ensController.create, { body: { ...formularioEns(), expedition: String(propio._id) } });
    expect(String((await ENSDeclaration.findOne().lean()).expedition)).toBe(String(propio._id));
  });
});

// Lo que envía H7DirectForm.jsx.
const formularioH7 = () => ({
  trackingNumber: 'AWB-1', carrier: { code: 'DHL', name: 'DHL' }, operationType: 'B2C', customsOffice: 'ES002801',
  country: 'ES', customsSystem: 'AEAT', documentoPrevio: { tipo: 'N337', referencia: '26ES1', descripcion: 'Deposito temporal G4' },
  garantiaGRN: '26ESAGL1', iossNumber: 'IM1234567890', iossAuthorizationRef: 'AUT-1', vatPrepaid: true, ecommercePlatform: 'TEMU',
  sender: { name: 'Vendedor', address: { street: 'Calle 1', city: 'Shenzhen', postalCode: '518000', country: 'CN' }, eori: 'CN1' },
  recipient: {
    name: 'Comprador', taxId: '12345678Z', email: 'c@ejemplo.es', phone: '600',
    address: { street: 'Mayor 1', city: 'Madrid', postalCode: '28001', province: 'Madrid', country: 'ES' }
  },
  items: [{
    description: 'Funda', taricCode: '39269097', quantity: 2, unitValue: 10, totalValue: 20, netWeight: 0.2,
    countryOfOrigin: 'CN', commercialId: 'SKU-1', manufacturerRef: 'REF-1', gtin: '6901234567892'
  }],
  totals: { intrinsicValue: 20, shippingCost: 3, insuranceCost: 1, customsValue: 24, grossWeight: 0.3, netWeight: 0.2, packages: 1, originalCurrency: 'EUR' }
});

describe('H7', () => {
  const DEL_H7 = {
    channel: 'green', releasedAt: new Date('2026-01-01'), simulado: true, expedition: id(),
    correctionRequired: true, correctionHistory: [{ errorCode: 'x' }], validations: { iossValid: { checked: true, valid: true } },
    batch: { id: 'LOTE-FALSO' }
  };
  const comprobarH7 = (doc) => {
    comprobarQueNoSeGuardan(doc);
    for (const campo of ['channel', 'releasedAt', 'expedition']) expect(doc[campo]).toBeUndefined();
    expect(doc.simulado).toBe(false);
    expect(doc.correctionRequired).toBe(false);
    expect(doc.correctionHistory).toHaveLength(0);
    expect(doc.validations.iossValid.checked).toBe(false);
    expect(doc.batch?.id).not.toBe('LOTE-FALSO');
  };

  test('el alta ignora la empresa, el MRN y todo lo que pone la aduana', async () => {
    const r = await llamar(h7Controller.create, { body: { ...formularioH7(), ...DE_LA_ADUANA, ...DEL_H7 } });
    expect(r.statusCode).toBe(201);
    comprobarH7(await H7Declaration.findOne().lean());
  });

  test('el lote tampoco los acepta, y conserva su número de lote', async () => {
    const r = await h7Service.processBatch([{ ...formularioH7(), ...DE_LA_ADUANA, ...DEL_H7 }], user._id, { tenantId: EMPRESA });
    const doc = await H7Declaration.findOne().lean();
    comprobarH7(doc);
    expect(doc.batch).toMatchObject({ id: r.batchId, sequence: 1, totalInBatch: 1 });
  });

  test('guarda todo lo que envía el formulario', async () => {
    const enviado = formularioH7();
    const r = await llamar(h7Controller.create, { body: { ...formularioH7(), invoiceRef: 'INV-1', mandatoRef: 'MAN-1' } });
    expect(r.statusCode).toBe(201);
    expect(await H7Declaration.findOne().lean()).toMatchObject({ ...enviado, invoiceRef: 'INV-1', mandatoRef: 'MAN-1' });
  });
});
