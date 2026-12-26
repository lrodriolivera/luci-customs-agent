/** La vista previa del AES es el mismo CC515C que se envia, no otro formato. */
jest.mock('../../../src/services/divisas/cambioDelExpediente', () => ({ cambioDelExpediente: jest.fn() }));
const { cambioDelExpediente } = require('../../../src/services/divisas/cambioDelExpediente');
const { vistaPreviaAes } = require('../../../src/services/aeat/vistaPreviaAes');
const { TENANT_AGENTE, expedienteAes } = require('../../fixtures/aeat-aes/expedienteAes');

describe('vistaPreviaAes', () => {
  test('factura en CAD: divisa CAD, valor estadístico en euros y sin código de estado', async () => {
    cambioDelExpediente.mockResolvedValue({ divisa: 'CAD', tipo: 1.6 });
    const goods = [{ ...expedienteAes().goods[0], currency: 'CAD' }];
    const { xml, faltan } = await vistaPreviaAes(expedienteAes({ goods }), { tenant: TENANT_AGENTE });
    expect(faltan).toEqual([]);
    expect(xml).toContain('<ent:CC515C');
    expect(xml).toContain('<ent:invoiceCurrency>CAD</ent:invoiceCurrency>');
    expect(xml).toContain('<ent:statisticalValue>625.00</ent:statisticalValue>');
    expect(xml).not.toMatch(/StatusCode/);
  });

  test('sin tipo oficial: pide el valor estadístico y lo enumera en el borrador', async () => {
    cambioDelExpediente.mockRejectedValue(new Error('sin tipo'));
    const goods = [{ ...expedienteAes().goods[0], currency: 'VES' }];
    const { xml, faltan } = await vistaPreviaAes(expedienteAes({ goods }), { tenant: TENANT_AGENTE });
    expect(faltan.join(' ')).toMatch(/valor estadístico en euros/);
    expect(xml).toMatch(/<BorradorAES[\s\S]*<Falta>valor estadístico en euros/);
  });
});
