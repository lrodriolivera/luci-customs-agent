/** AES-05: las unidades suplementarias se reclaman si el código las exige y nunca se inventan. */
jest.mock('../../../src/services/divisas/cambioDelExpediente', () => ({ cambioDelExpediente: jest.fn().mockResolvedValue(null) }));
jest.mock('../../../src/services/aeat/arancelIntegrado', () => ({ consultarArancelIntegrado: jest.fn() }));
const { consultarArancelIntegrado } = require('../../../src/services/aeat/arancelIntegrado');
const { usarBaseDeDatosEnMemoria } = require('../../helpers/memoryDb');
const { vistaPreviaAes } = require('../../../src/services/aeat/vistaPreviaAes');
const { TENANT_AGENTE, expedienteAes } = require('../../fixtures/aeat-aes/expedienteAes');

usarBaseDeDatosEnMemoria();

const medida109 = (ue) => ({ existe: true, medidas: [{ codigo: '109-SUPUN', descripcion: 'Unidad suplementaria', derecho: `U.Supl. - Nal.: XX / UE: ${ue}` }] });
// El whisky lleva ademas impuestos especiales: se elige su regimen para mirar aqui solo las unidades.
const conPartida = (cambios, regimenIiee = '121') => {
  const base = expedienteAes();
  return expedienteAes({
    goods: [{ ...base.goods[0], ...cambios }],
    declaration: { ...base.declaration, aes: { ...base.declaration?.aes, regimenIiee } }
  });
};
const previa = (cambios) => vistaPreviaAes(conPartida(cambios), { tenant: TENANT_AGENTE });

test('whisky sin escribirlas: las reclama con su unidad y no declara la cantidad', async () => {
  consultarArancelIntegrado.mockResolvedValue(medida109('LPA'));
  const exp = conPartida({ taricCode: '2208303000', quantity: 4200, unit: 'PCS' });
  const { xml, faltan } = await vistaPreviaAes(exp, { tenant: TENANT_AGENTE });
  expect(faltan).toEqual([expect.stringMatching(/unidades suplementarias de la partida 1 \(2208303000 las exige: litros de alcohol puro\)/)]);
  expect(xml).not.toContain('supplementaryUnits');
  // El país de la consulta es el de destino: con el origen la AEAT no tiene medidas de salida.
  expect(consultarArancelIntegrado).toHaveBeenCalledWith({ codigo: '2208303000', origen: exp.consignee.address.country });
});

test('whisky sin elegir qué ocurre con los impuestos especiales: también lo reclama', async () => {
  consultarArancelIntegrado.mockResolvedValue(medida109('LPA'));
  const exp = conPartida({ taricCode: '2208303000', supplementaryUnits: 1680 }, null);
  const { faltan } = await vistaPreviaAes(exp, { tenant: TENANT_AGENTE });
  expect(faltan).toEqual([expect.stringMatching(/impuestos especiales de la partida 1/)]);
});

test('cantidad 0 o unidades a 0: también las reclama', async () => {
  consultarArancelIntegrado.mockResolvedValue(medida109('LPA'));
  expect((await previa({ taricCode: '2208303000', quantity: 0, supplementaryUnits: 0 })).faltan.join()).toMatch(/litros de alcohol puro/);
});

test('número de artículos con la cantidad en piezas: usa la cantidad', async () => {
  consultarArancelIntegrado.mockResolvedValue(medida109('NAR'));
  const { xml, faltan } = await previa({ taricCode: '8471300000', quantity: 480, unit: 'PCS' });
  expect(faltan).toEqual([]);
  expect(xml).toContain('<ent:supplementaryUnits>480</ent:supplementaryUnits>');
});

test('las escritas a mano se declaran tal cual', async () => {
  consultarArancelIntegrado.mockResolvedValue(medida109('LPA'));
  expect((await previa({ taricCode: '2208303000', supplementaryUnits: 1680 })).xml).toContain('<ent:supplementaryUnits>1680</ent:supplementaryUnits>');
});

test('si el código no las exige no se declaran', async () => {
  consultarArancelIntegrado.mockResolvedValue({ existe: true, medidas: [] });
  const { xml, faltan } = await previa({ taricCode: '6109100010', quantity: 500, unit: 'PCS' });
  expect(faltan).toEqual([]);
  expect(xml).not.toContain('supplementaryUnits');
});

test('código de 8 cifras (nomenclatura combinada): se consulta con dos ceros', async () => {
  consultarArancelIntegrado.mockResolvedValue(medida109('LPA'));
  expect((await previa({ taricCode: '22083030' })).faltan.join()).toMatch(/litros de alcohol puro/);
});
