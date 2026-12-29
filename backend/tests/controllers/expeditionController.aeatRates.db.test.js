/**
 * «Usar los datos de la AEAT» en una partida y recálculo del arancel al cambiar
 * el TARIC (UAT 16/Nov/2026). Modelo Expedition real sobre Mongo en memoria;
 * la consulta a la AEAT y el catálogo TARIC se simulan.
 */
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

const mockConsultar = jest.fn();
jest.mock('../../src/services/aeat/arancelIntegrado', () => ({ consultarArancelIntegrado: (...a) => mockConsultar(...a) }));
jest.mock('../../src/services/emailService', () => ({}));
jest.mock('../../src/services/aiService', () => ({}));

const { Expedition, TaricCode } = require('../../src/models');
const TaricQuotaMeasure = require('../../src/models/TaricQuotaMeasure');
const ctrl = require('../../src/controllers/expeditionController');

usarBaseDeDatosEnMemoria();

const usuario = () => ({ _id: new mongoose.Types.ObjectId(), tenantId: new mongoose.Types.ObjectId(), role: 'operator', name: 'Patricia' });
const crearRes = () => {
  const res = { statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
};

const medida = (codigo, derecho, area = 'TODOS ERGA OMNES') => ({ codigo, tipo: /^IVA/.test(codigo) ? 'iva' : 'ue', areaGeografica: area, derecho, documentos: [] });
const AEAT_CN = { existe: true, codigo: '6302210089', areaGeografica: 'CN', fechaConsulta: '16-11-2026', medidas: [medida('103-APPL', '12,000%'), medida('IVA-IVA', '21,000%')] };
const AEAT_VN = { ...AEAT_CN, areaGeografica: 'VN', medidas: [...AEAT_CN.medidas, medida('142-PREF', '0%', 'VN Vietnam')] };

async function crearExpediente(user, partida = {}) {
  return Expedition.create({
    tenantId: user.tenantId, createdBy: user._id, assignedTo: user._id,
    operationType: 'import', transportMode: 'maritime', status: 'draft',
    client: { companyName: 'Cliente SL', nif: 'B99999999' },
    goods: [{ itemNumber: 1, description: 'Sábanas', quantity: 10, invoiceValue: 1000, taricCode: '6302210089', originCountry: 'CN', dutyRate: 8, vatRate: 10, ...partida }]
  });
}

const aplicar = (user, exp, body = {}, goodId = String(exp.goods[0]._id)) => {
  const res = crearRes();
  return ctrl.applyAeatRates({ params: { id: String(exp._id), goodId }, body, user, tenantId: user.tenantId }, res).then(() => res);
};

beforeEach(() => jest.clearAllMocks());

describe('applyAeatRates', () => {
  test('guarda el arancel general y el IVA de la AEAT y lo deja en el historial', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    mockConsultar.mockResolvedValue(AEAT_CN);

    const res = await aplicar(user, exp);

    expect(res.statusCode).toBe(200);
    expect(mockConsultar).toHaveBeenCalledWith({ codigo: '6302210089', origen: 'CN' });
    const guardado = await Expedition.findById(exp._id);
    expect(guardado.goods[0]).toMatchObject({ dutyRate: 12, vatRate: 21 });
    expect(guardado.goods[0].aeatTariff).toMatchObject({ medidaArancel: '103-APPL', dutyRate: 12, vatRate: 21, areaGeografica: 'CN', appliedBy: 'Patricia' });
    const entrada = guardado.timeline.find((t) => t.action === 'aeat_rates_applied');
    expect(entrada.description).toContain('arancel 8 % → 12 %');
    expect(entrada.description).toContain('IVA 10 % → 21 %');
  });

  test('anota que el código exige unidades suplementarias (medida 109; H1-04, H1-39)', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    mockConsultar.mockResolvedValue({ ...AEAT_CN, medidas: [...AEAT_CN.medidas, medida('109-SUPUN', undefined)] });

    await aplicar(user, exp);

    expect((await Expedition.findById(exp._id)).goods[0].aeatTariff.codigoConUnidadSuplementaria).toBe('6302210089');
  });

  test('la agente puede elegir la preferencia del origen', async () => {
    const user = usuario();
    const exp = await crearExpediente(user, { originCountry: 'VN' });
    mockConsultar.mockResolvedValue(AEAT_VN);

    const res = await aplicar(user, exp, { medida: '142-PREF' });

    expect(res.statusCode).toBe(200);
    const guardado = await Expedition.findById(exp._id);
    expect(guardado.goods[0]).toMatchObject({ dutyRate: 0, vatRate: 21 });
    expect(guardado.goods[0].aeatTariff.medidaArancel).toBe('142-PREF');
  });

  test('guarda el grupo de países de la preferencia elegida (SPG; 3ce063)', async () => {
    const user = usuario();
    const grupo = 'SPGL SPG - Régimen general';
    const exp = await crearExpediente(user, { originCountry: 'KE' });
    mockConsultar.mockResolvedValue({ ...AEAT_CN, areaGeografica: 'KE', medidas: [...AEAT_CN.medidas, medida('142-PREF', '0%', 'KE Kenia'), medida('142-PREF', '6,900%', grupo)] });

    expect((await aplicar(user, exp, { medida: '142-PREF', grupo: 7 })).statusCode).toBe(400);
    expect((await aplicar(user, exp, { medida: '142-PREF', grupo })).statusCode).toBe(200);

    const { dutyRate, aeatTariff } = (await Expedition.findById(exp._id)).goods[0];
    expect(dutyRate).toBe(6.9);
    expect(aeatTariff).toMatchObject({ medidaArancel: '142-PREF', grupoMedida: grupo });
  });

  test('una preferencia que no es del origen se rechaza sin tocar la partida', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    mockConsultar.mockResolvedValue(AEAT_CN);

    const res = await aplicar(user, exp, { medida: '142-PREF' });

    expect(res.statusCode).toBe(422);
    expect((await Expedition.findById(exp._id)).goods[0].dutyRate).toBe(8);
  });

  test('si la AEAT no responde no se cambia nada (502)', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    mockConsultar.mockRejectedValue(new Error('timeout'));

    const res = await aplicar(user, exp);

    expect(res.statusCode).toBe(502);
    expect((await Expedition.findById(exp._id)).goods[0].dutyRate).toBe(8);
  });

  test('un código que la AEAT no tiene da 422', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    mockConsultar.mockResolvedValue({ ...AEAT_CN, existe: false, medidas: [] });
    expect((await aplicar(user, exp)).statusCode).toBe(422);
  });

  test('partida inexistente o identificador no válido', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    expect((await aplicar(user, exp, {}, String(new mongoose.Types.ObjectId()))).statusCode).toBe(404);
    expect((await aplicar(user, exp, {}, 'x')).statusCode).toBe(400);
    expect(mockConsultar).not.toHaveBeenCalled();
  });

  test('el expediente de otro tenant no se toca', async () => {
    const exp = await crearExpediente(usuario());
    const res = await aplicar(usuario(), exp);
    expect(res.statusCode).toBe(404);
    expect(mockConsultar).not.toHaveBeenCalled();
  });
});

describe('update: el arancel sigue al TARIC', () => {
  const guardar = async (user, exp, goods) => {
    const res = crearRes();
    await ctrl.update({ params: { id: String(exp._id) }, body: { goods }, user, tenantId: user.tenantId }, res);
    return res;
  };

  test('al cambiar el TARIC se toma el arancel del catálogo y se borra el de la AEAT', async () => {
    jest.spyOn(TaricCode, 'findOne').mockReturnValue({ lean: async () => ({ code: '6302100000', duties: { thirdCountry: 12 } }) });
    const user = usuario();
    const exp = await crearExpediente(user, { aeatTariff: { medidaArancel: '103-APPL', dutyRate: 8 } });
    const partida = exp.goods[0].toObject();

    const res = await guardar(user, exp, [{ ...partida, taricCode: '6302100000' }]);

    expect(res.statusCode).toBe(200);
    const guardado = await Expedition.findById(exp._id);
    expect(guardado.goods[0]).toMatchObject({ taricCode: '6302100000', dutyRate: 12 });
    expect(guardado.goods[0].aeatTariff?.medidaArancel).toBeUndefined();
    TaricCode.findOne.mockRestore();
  });

  test('sin cambiar TARIC ni origen se respeta el arancel guardado', async () => {
    const spy = jest.spyOn(TaricCode, 'findOne');
    const user = usuario();
    const exp = await crearExpediente(user);
    const partida = exp.goods[0].toObject();

    await guardar(user, exp, [{ ...partida, description: 'Sábanas de algodón' }]);

    expect((await Expedition.findById(exp._id)).goods[0].dutyRate).toBe(8);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('al cambiar el origen se borra la marca de la AEAT pero no el arancel', async () => {
    const user = usuario();
    const exp = await crearExpediente(user, { originCountry: 'VN', aeatTariff: { medidaArancel: '142-PREF', dutyRate: 0 }, dutyRate: 0 });
    const partida = exp.goods[0].toObject();

    await guardar(user, exp, [{ ...partida, originCountry: 'CN' }]);

    const guardado = await Expedition.findById(exp._id);
    expect(guardado.goods[0].dutyRate).toBe(0);
    expect(guardado.goods[0].aeatTariff?.medidaArancel).toBeUndefined();
  });
});

describe('setDocumentosC44', () => {
  const guardarDocs = (user, exp, documentos, goodId = String(exp.goods[0]._id)) => {
    const res = crearRes();
    return ctrl.setDocumentosC44({ params: { id: String(exp._id), goodId }, body: { documentos }, user, tenantId: user.tenantId }, res).then(() => res);
  };

  test('guarda los documentos de la partida y lo deja en el historial', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);

    const res = await guardarDocs(user, exp, [{ tipo: 'n003', referencia: 'CAL-1', medida: 'COM-COMER' }, { tipo: 'Y081' }]);

    expect(res.statusCode).toBe(200);
    const guardado = await Expedition.findById(exp._id);
    expect(guardado.goods[0].documentosC44.map((d) => ({ tipo: d.tipo, referencia: d.referencia }))).toEqual([
      { tipo: 'N003', referencia: 'CAL-1' }, { tipo: 'Y081', referencia: undefined }
    ]);
    expect(guardado.timeline.find((t) => t.action === 'c44_documents_updated').description)
      .toBe('Partida 1: documentos de la casilla 44 ninguno → N003, Y081');
  });

  test('400 si un documento no es válido, sin tocar la partida', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    const res = await guardarDocs(user, exp, [{ tipo: 'N003' }]);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/falta el número/);
    expect((await Expedition.findById(exp._id)).goods[0].documentosC44).toHaveLength(0);
  });

  test('una lista vacía borra los documentos', async () => {
    const user = usuario();
    const exp = await crearExpediente(user, { documentosC44: [{ tipo: 'N003', referencia: 'CAL-1' }] });
    await guardarDocs(user, exp, []);
    expect((await Expedition.findById(exp._id)).goods[0].documentosC44).toHaveLength(0);
  });

  test('partida inexistente, identificador no válido y otro tenant', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    expect((await guardarDocs(user, exp, [], String(new mongoose.Types.ObjectId()))).statusCode).toBe(404);
    expect((await guardarDocs(user, exp, [], 'x')).statusCode).toBe(400);
    expect((await guardarDocs(usuario(), exp, [])).statusCode).toBe(404);
  });
});

describe('setImpuestoEspecial', () => {
  const CERVEZA = {
    existe: true, codigo: '2203000100', areaGeografica: 'MX', fechaConsulta: '16-11-2026',
    medidas: [{ codigo: 'IA3-IC.A3', tipo: 'nacional', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'IC.Ep.2. Cerveza grado plato < 11', derecho: '7,480 EUR / HL', documentos: [] }]
  };
  const llamar = (user, exp, { body = {}, method = 'POST', goodId = String(exp.goods[0]._id) } = {}) => {
    const res = crearRes();
    return ctrl.setImpuestoEspecial({ method, params: { id: String(exp._id), goodId }, body, user, tenantId: user.tenantId }, res).then(() => res);
  };

  test('guarda el epígrafe con el tipo y la unidad de la AEAT y lo deja en el historial', async () => {
    const user = usuario();
    const exp = await crearExpediente(user, { taricCode: '2203000100', originCountry: 'MX' });
    mockConsultar.mockResolvedValue(CERVEZA);

    const res = await llamar(user, exp, { body: { medida: 'IA3', cantidad: 8, tipo: 1 } });

    expect(res.statusCode).toBe(200);
    const ie = (await Expedition.findById(exp._id)).goods[0].impuestoEspecial;
    expect(ie).toMatchObject({ medida: 'IA3', epigrafe: '0A3', clave: '0', tipo: 7.48, unidad: 'HLT', cantidad: 8, appliedBy: 'Patricia' });
    const entrada = (await Expedition.findById(exp._id)).timeline.find((t) => t.action === 'excise_set');
    expect(entrada.description).toContain('0A30');
    expect(entrada.description).toContain('= 59.84 EUR');
  });

  test('422 con un epígrafe que la AEAT no tiene; 502 si la AEAT no responde', async () => {
    const user = usuario();
    const exp = await crearExpediente(user, { taricCode: '2203000100' });
    mockConsultar.mockResolvedValueOnce(CERVEZA);
    expect((await llamar(user, exp, { body: { medida: 'IZ9', cantidad: 1 } })).statusCode).toBe(422);
    mockConsultar.mockRejectedValueOnce(new Error('timeout'));
    expect((await llamar(user, exp, { body: { medida: 'IA3', cantidad: 1 } })).statusCode).toBe(502);
  });

  test('DELETE lo quita', async () => {
    const user = usuario();
    const exp = await crearExpediente(user, { impuestoEspecial: { medida: 'IA3', epigrafe: '0A3', clave: '0', tipo: 7.48, unidad: 'HLT', cantidad: 8 } });
    expect((await llamar(user, exp, { method: 'DELETE' })).statusCode).toBe(200);
    expect((await Expedition.findById(exp._id)).goods[0].impuestoEspecial?.epigrafe).toBeUndefined();
    expect(mockConsultar).not.toHaveBeenCalled();
  });

  test('al cambiar el TARIC se quita el impuesto especial', async () => {
    jest.spyOn(TaricCode, 'findOne').mockReturnValue({ lean: async () => null });
    const user = usuario();
    const exp = await crearExpediente(user, { impuestoEspecial: { medida: 'IA3', epigrafe: '0A3', clave: '0', tipo: 7.48, unidad: 'HLT', cantidad: 8 } });
    const res = crearRes();
    await ctrl.update({ params: { id: String(exp._id) }, body: { goods: [{ ...exp.goods[0].toObject(), taricCode: '2204210600' }] }, user, tenantId: user.tenantId }, res);
    expect((await Expedition.findById(exp._id)).goods[0].impuestoEspecial?.epigrafe).toBeUndefined();
    TaricCode.findOne.mockRestore();
  });
});

describe('update: editar el importador (UAT 16/Nov/2026)', () => {
  const editar = async (user, exp, client) => {
    const res = crearRes();
    await ctrl.update({ params: { id: String(exp._id) }, body: { client }, user, tenantId: user.tenantId }, res);
    return res;
  };

  test('NIF en mayúsculas y EORI derivado del NIF si se deja vacío', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    const res = await editar(user, exp, { companyName: ' Importador de pruebas ', nif: '89890010f', eori: '' });
    expect(res.statusCode).toBe(200);
    const guardado = await Expedition.findById(exp._id);
    expect(guardado.client).toMatchObject({ companyName: 'Importador de pruebas', nif: '89890010F', eori: 'ES89890010F' });
  });

  test('el EORI deducido sigue marcado al guardar sin tocarlo, y al cambiar el NIF se vuelve a deducir (AES-10)', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    const cliente = async () => (await Expedition.findById(exp._id)).client;
    await editar(user, exp, { companyName: 'X', nif: 'B99999999', eori: '' });
    expect(await cliente()).toMatchObject({ eori: 'ESB99999999', eoriDeducido: true });
    await editar(user, exp, { companyName: 'X', nif: '89890010F', eori: 'ESB99999999' });
    expect(await cliente()).toMatchObject({ eori: 'ES89890010F', eoriDeducido: true });
    await editar(user, exp, { companyName: 'X', nif: '89890010F', eori: 'PT500000000' });
    expect(await cliente()).toMatchObject({ eori: 'PT500000000', eoriDeducido: false });
  });

  test('sin razón social o NIF responde 400 y no guarda', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    expect((await editar(user, exp, { companyName: 'X', nif: ' ' })).statusCode).toBe(400);
    expect((await Expedition.findById(exp._id)).client.nif).toBe('B99999999');
  });
});

describe('update: plástico reciclado pide su certificado (impuesto al plástico, 1135)', () => {
  const guardarPartidas = async (user, exp, goods) => {
    const res = crearRes();
    await ctrl.update({ params: { id: String(exp._id) }, body: { goods }, user, tenantId: user.tenantId }, res);
    return res;
  };

  test('al declarar kg reciclados en una partida, la lista de documentos pide el certificado una sola vez', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    const partida = { ...exp.goods[0].toObject(), impuestoPlastico: { kg: 6, kgReciclado: 4, certificadoReciclado: 'CERT-1' } };

    expect((await guardarPartidas(user, exp, [partida])).statusCode).toBe(200);
    await guardarPartidas(user, await Expedition.findById(exp._id), [partida]);

    const pedidos = (await Expedition.findById(exp._id)).documentChecklist.filter((c) => c.documentType === 'plastic_recycled_certificate');
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]).toMatchObject({ required: true, received: false });
  });

  test('sin plástico reciclado no lo pide', async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    await guardarPartidas(user, exp, [{ ...exp.goods[0].toObject(), impuestoPlastico: { kg: 6 } }]);
    expect((await Expedition.findById(exp._id)).documentChecklist.map((c) => c.documentType)).not.toContain('plastic_recycled_certificate');
  });
});

describe('getDeforestacion', () => {
  const pedir = async (user, exp) => {
    const res = crearRes();
    await ctrl.getDeforestacion({ params: { id: String(exp._id) }, user, tenantId: user.tenantId }, res);
    return res;
  };

  test('dice qué partidas exigen certificado y no enseña expedientes de otra organización', async () => {
    const [TaricControlMeasure, TaricReference] = [require('../../src/models/TaricControlMeasure'), require('../../src/models/TaricReference')];
    await TaricReference.create({ clase: 'area', codigo: '1008', miembros: ['CI'] });
    await TaricControlMeasure.create({
      codigo: '1801000000', prefijo: '1801', origen: '1008', tipo: '776', desde: '20261230', flujo: 'import', lote: 'x',
      condiciones: [{ grupo: 'B', certificados: ['C716', 'Y132'], impideSinCertificado: true }]
    });
    const user = usuario();
    const exp = await crearExpediente(user, { taricCode: '1801000000', originCountry: 'CI' });

    const res = await pedir(user, exp);
    expect(res.body.data).toEqual([expect.objectContaining({ goodId: String(exp.goods[0]._id), medida: '776', cumplida: false })]);
    expect(res.body.data[0].certificados.map((c) => c.tipo)).toEqual(['C716', 'Y132']);
    expect((await pedir(usuario(), exp)).body.success).toBe(false);
  });
});

describe('setContingente', () => {
  const elegir = (user, exp, body, goodId = String(exp.goods[0]._id)) => {
    const res = crearRes();
    return ctrl.setContingente({ params: { id: String(exp._id), goodId }, body, user, tenantId: user.tenantId }, res).then(() => res);
  };
  const preparar = async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    const { taricCode, originCountry } = exp.goods[0];
    await TaricQuotaMeasure.create({
      codigo: taricCode, prefijo: taricCode, orden: '099801', tipo: '122', origen: originCountry, baseLegal: 'Regulation 1457/26',
      desde: '20200101', hasta: '', derecho: '3.000 %', porcentaje: 3, certificados: [], excluidos: [], lote: 'x'
    });
    return { user, exp };
  };

  test('guarda el número de orden con su derecho y lo deja en el historial', async () => {
    const { user, exp } = await preparar();
    const res = await elegir(user, exp, { numeroOrden: '099801', medida: '122' });
    expect(res.statusCode).toBe(200);
    const guardado = await Expedition.findById(exp._id);
    expect(guardado.goods[0].contingente).toMatchObject({ numeroOrden: '099801', medida: '122' });
    expect(guardado.goods[0].dutyRate).toBe(3);
    expect(guardado.timeline.find((t) => t.action === 'quota_updated').description).toBe('Partida 1: contingente 099801');
  });

  test('al quitarlo no se queda el derecho del contingente', async () => {
    const { user, exp } = await preparar();
    await elegir(user, exp, { numeroOrden: '099801', medida: '122' });
    await elegir(user, exp, { fueraDeContingente: true });
    const guardado = await Expedition.findById(exp._id);
    expect(guardado.goods[0].contingente.fueraDeContingente).toBe(true);
    expect(guardado.goods[0].contingente.numeroOrden).toBeUndefined();
    expect(guardado.goods[0].dutyRate).not.toBe(3);
  });

  test('rechaza un número mal escrito o que no es de esa mercancía, y el expediente de otra empresa', async () => {
    const { user, exp } = await preparar();
    expect((await elegir(user, exp, { numeroOrden: '99801', medida: '122' })).statusCode).toBe(400);
    expect((await elegir(user, exp, { numeroOrden: '090254', medida: '122' })).statusCode).toBe(422);
    expect([403, 404]).toContain((await elegir(usuario(), exp, { fueraDeContingente: true })).statusCode);
    expect((await Expedition.findById(exp._id)).goods[0].contingente?.numeroOrden).toBeUndefined();
  });
});

describe('códigos adicionales TARIC', () => {
  const llamar = async (accion, user, exp, body, goodId = String(exp.goods[0]._id)) => {
    const res = crearRes();
    await ctrl[accion]({ params: { id: String(exp._id), goodId }, body, user, tenantId: user.tenantId }, res);
    return res;
  };
  const elegir = (user, exp, body, goodId) => llamar('setCodigosAdicionales', user, exp, body, goodId);
  const preparar = async () => {
    const user = usuario();
    const exp = await crearExpediente(user);
    const { taricCode, originCountry } = exp.goods[0];
    const base = { codigo: taricCode, prefijo: taricCode, origen: originCountry, baseLegal: 'Regulation 1198/25', desde: '20200101', hasta: '', certificados: [], excluidos: [], lote: 'x' };
    await TaricQuotaMeasure.insertMany([
      { ...base, codigoAdicional: '2500', tipo: '103', derecho: '0.000 %', porcentaje: 0 }, { ...base, codigoAdicional: '2501', tipo: '103', derecho: '5.500 %', porcentaje: 5.5 },
      // Los hay con letras al final (899V, 88AX).
      { ...base, codigoAdicional: '899V', tipo: '552', derecho: '6.600 %', porcentaje: 6.6 },
      { ...base, codigoAdicional: 'C999', tipo: '552', derecho: '24.200 %', porcentaje: 24.2 }
    ]);
    return { user, exp };
  };

  test('guarda los elegidos, pone el arancel del código y lo deja en el historial', async () => {
    const { user, exp } = await preparar();
    expect((await elegir(user, exp, { codigos: ['2501', 'C999', 'C999'], contenidoBiodiesel: 20 })).statusCode).toBe(200);
    const guardado = await Expedition.findById(exp._id);
    expect([...guardado.goods[0].codigosAdicionalesTaric]).toEqual(['2501', 'C999']);
    expect(guardado.goods[0]).toMatchObject({ dutyRate: 5.5, contenidoBiodiesel: 20 });
    expect(guardado.timeline.find((t) => t.action === 'additional_code_updated').description).toBe('Partida 1: código adicional TARIC 2501, C999');
    const vista = await llamar('getCodigosAdicionales', user, exp);
    expect(vista.body.data[0]).toMatchObject({ elegidos: ['2501', 'C999'], problemas: [] });

    expect((await elegir(user, exp, { codigos: ['899V'] })).statusCode).toBe(200);
    expect([...(await Expedition.findById(exp._id)).goods[0].codigosAdicionalesTaric]).toEqual(['899V']);
    await elegir(user, exp, { codigos: [] });
    expect([...((await Expedition.findById(exp._id)).goods[0].codigosAdicionalesTaric || [])]).toEqual([]);
  });

  test('«Usar los datos de la AEAT» no pisa el arancel del código elegido', async () => {
    const { user, exp } = await preparar();
    mockConsultar.mockResolvedValue(AEAT_CN); // general: 12 %
    await elegir(user, exp, { codigos: ['2501'] });
    expect((await aplicar(user, exp)).statusCode).toBe(200);
    const { goods } = await Expedition.findById(exp._id);
    expect(goods[0].dutyRate).toBe(5.5);
    expect(goods[0].aeatTariff.dutyRate).toBe(5.5);
  });

  test('al cambiar el origen se quitan', async () => {
    const { user, exp } = await preparar();
    await elegir(user, exp, { codigos: ['C999'] });
    const actual = await Expedition.findById(exp._id);
    const res = crearRes();
    await ctrl.update({ params: { id: String(exp._id) }, body: { goods: [{ ...actual.goods[0].toObject(), originCountry: 'VN' }] }, user, tenantId: user.tenantId }, res);
    expect([...((await Expedition.findById(exp._id)).goods[0].codigosAdicionalesTaric || [])]).toEqual([]);
  });

  test.each([
    [{ codigos: 'C999' }, 400], [{ codigos: ['c99'] }, 400], [{ codigos: [{ $ne: 1 }] }, 400], [{}, 400],
    [{ codigos: [], contenidoBiodiesel: 120 }, 400], [{ codigos: [], contenidoBiodiesel: '20' }, 400], [{ codigos: ['Z999'] }, 422]
  ])('rechaza %j', async (body, estado) => {
    const { user, exp } = await preparar();
    expect((await elegir(user, exp, body)).statusCode).toBe(estado);
  });

  test('ni otra empresa ni una partida que no existe', async () => {
    const { user, exp } = await preparar();
    expect([403, 404]).toContain((await elegir(usuario(), exp, { codigos: [] })).statusCode);
    expect([403, 404]).toContain((await llamar('getCodigosAdicionales', usuario(), exp)).statusCode);
    expect((await elegir(user, exp, { codigos: [] }, 'x')).statusCode).toBe(400);
    expect((await elegir(user, exp, { codigos: [] }, String(new mongoose.Types.ObjectId()))).statusCode).toBe(404);
  });
});
