/** Los documentos antiguos se insertan con el driver, sin Mongoose: así están hoy en la base. */
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const { Transit, Requirement, Deadline, Inspection, Expedition } = require('../../src/models');
const User = require('../../src/models/User');
const { rellenarTenantId } = require('../../scripts/rellenarTenantId');

usarBaseDeDatosEnMemoria();

const oid = () => new mongoose.Types.ObjectId();
const [A, B] = [oid(), oid()];
const logger = { info: () => {}, warn: () => {} };
let n = 0;
const insertar = async (Modelo, doc) => {
  n += 1;
  const unicos = {
    [Transit.modelName]: { lrn: `L${n}`, mrn: `M${n}` }, [Requirement.modelName]: { requirementNumber: `R${n}` },
    [Inspection.modelName]: { inspectionNumber: `I${n}` }, [Expedition.modelName]: { expeditionId: `E${n}`, portalToken: `P${n}` },
    [User.modelName]: { email: `u${n}@x.es`, cognitoSub: `c${n}` }
  }[Modelo.modelName];
  return (await Modelo.collection.insertOne({ ...unicos, ...doc })).insertedId;
};
const empresa = async (Modelo, id) => {
  const { tenantId } = await Modelo.collection.findOne({ _id: id });
  return tenantId ? String(tenantId) : tenantId;
};

let d;
beforeEach(async () => {
  const [userA, userSin] = [await insertar(User, { tenantId: A }), await insertar(User, {})];
  const [expA, expB, expSin] = [await insertar(Expedition, { tenantId: A }), await insertar(Expedition, { tenantId: B }), await insertar(Expedition, {})];
  const reqA = await insertar(Requirement, { expeditionId: expA, tenantId: null });
  d = {
    traPropietario: [Transit, await insertar(Transit, { owner: userA })],
    traExpediente: [Transit, await insertar(Transit, { owner: userSin, expeditionId: expA })],
    req: [Requirement, reqA],
    plazoExpediente: [Deadline, await insertar(Deadline, { references: { expeditionId: expA } })],
    plazoRequerimiento: [Deadline, await insertar(Deadline, { references: { requirementId: reqA } })],
    plazoAutor: [Deadline, await insertar(Deadline, { references: {}, createdBy: userA })],
    insp: [Inspection, await insertar(Inspection, { expeditionId: expA })]
  };
  d.conflicto = [Transit, await insertar(Transit, { owner: userA, expeditionId: expB })];
  d.huerfano = [Inspection, await insertar(Inspection, { expeditionId: expSin, createdBy: oid() })];
  d.conEmpresa = [Transit, await insertar(Transit, { owner: userA, tenantId: B })];
});

const RESOLUBLES = ['traPropietario', 'traExpediente', 'req', 'plazoExpediente', 'plazoRequerimiento', 'plazoAutor', 'insp'];
const cuentas = (informe) => ['Tránsitos', 'Requerimientos', 'Plazos', 'Inspecciones']
  .map((k) => [informe[k].sinEmpresa, informe[k].resolubles, informe[k].actualizados, informe[k].sinResolver.length]);

test('por defecto solo simula y cuenta', async () => {
  const informe = await rellenarTenantId({ logger });
  expect(informe.simulacion).toBe(true);
  expect(cuentas(informe)).toEqual([[3, 2, 0, 1], [1, 1, 0, 0], [3, 3, 0, 0], [2, 1, 0, 1]]);
  for (const k of RESOLUBLES) expect(await empresa(...d[k])).toBeFalsy();
});

test('con aplicar rellena la empresa del propietario o del expediente', async () => {
  const informe = await rellenarTenantId({ aplicar: true, logger });
  expect(cuentas(informe)).toEqual([[3, 2, 2, 1], [1, 1, 1, 0], [3, 3, 3, 0], [2, 1, 1, 1]]);
  for (const k of RESOLUBLES) expect([k, await empresa(...d[k])]).toEqual([k, String(A)]);
});

test('no toca lo que ya tiene empresa, ni los conflictos, ni lo que no se puede saber', async () => {
  const informe = await rellenarTenantId({ aplicar: true, logger });
  expect(await empresa(...d.conEmpresa)).toBe(String(B));
  expect(await empresa(...d.conflicto)).toBeUndefined();
  expect(await empresa(...d.huerfano)).toBeUndefined();
  expect(informe['Tránsitos'].sinResolver).toEqual([{ id: d.conflicto[1], motivo: expect.stringMatching(/conflicto/) }]);
});

test('repetirlo no cambia nada más', async () => {
  await rellenarTenantId({ aplicar: true, logger });
  expect(cuentas(await rellenarTenantId({ aplicar: true, logger }))).toEqual([[1, 0, 0, 1], [0, 0, 0, 0], [0, 0, 0, 0], [1, 0, 0, 1]]);
});
