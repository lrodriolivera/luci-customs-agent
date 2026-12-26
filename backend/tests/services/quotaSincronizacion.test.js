jest.mock('../../src/services/quotaOfficialClient', () => ({ abrirSesion: jest.fn(), listarAno: jest.fn(), consultarContingente: jest.fn() }));
jest.mock('../../src/services/quotaService', () => ({ guardarContingente: jest.fn() }));
jest.mock('../../src/models/TariffQuota', () => ({ find: jest.fn(), updateMany: jest.fn() }));

const cliente = require('../../src/services/quotaOfficialClient');
const quotaService = require('../../src/services/quotaService');
const TariffQuota = require('../../src/models/TariffQuota');
const { sincronizarContingentes } = require('../../src/services/quotaSincronizacion');

const fila = (orderNumber, amount, unit = 'Kilogram') => ({ orderNumber, startDate: '2026-01-01', endDate: '2026-12-31', balance: { amount, unit } });
const sincronizar = (extra = {}) => sincronizarContingentes({ ano: 2026, pausaMs: 0, esperaReintentoMs: 0, ...extra });

beforeEach(() => {
  cliente.abrirSesion.mockResolvedValue('c0');
  cliente.listarAno.mockResolvedValue([fila('090001', 10), fila('090006', 896044.349), fila('090007', 5)]);
  cliente.consultarContingente.mockImplementation(async (orden) => ({ orderNumber: orden, cookieEnUso: 'c1' }));
  // La unidad guardada («Kilógramo», del detalle) no coincide con la del listado y no cuenta como cambio.
  TariffQuota.find.mockReturnValue({ lean: async () => [fila('090001', 10, 'Kilógramo'), fila('090006', 27624751.299)] });
});

test('pide el detalle solo de los nuevos y de los que han cambiado de saldo', async () => {
  const r = await sincronizar();

  expect(cliente.consultarContingente.mock.calls.map(([o]) => o)).toEqual(['090006', '090007']);
  expect(quotaService.guardarContingente).toHaveBeenCalledTimes(2);
  expect(TariffQuota.updateMany).toHaveBeenCalledWith(
    { year: 2026, orderNumber: { $in: ['090001'] } }, { $set: { syncedAt: expect.any(Date) } }
  );
  expect(r).toMatchObject({ sinCambios: 1, escritos: ['090006', '090007'], fallidos: [] });
});

test('uno que falla se anota, no se escribe y no corta la tirada', async () => {
  cliente.consultarContingente.mockImplementation(async (orden) => {
    if (orden === '090006') throw new Error('302');
    return { orderNumber: orden };
  });

  const r = await sincronizar();

  expect(r.fallidos).toEqual([{ orden: '090006', error: '302' }]);
  expect(r.escritos).toEqual(['090007']);
  expect(cliente.consultarContingente.mock.calls.filter(([o]) => o === '090006')).toHaveLength(3);
});

test('un listado vacio es un fallo: no toca nada', async () => {
  cliente.listarAno.mockResolvedValue([]);
  await expect(sincronizar()).rejects.toThrow(/ningún contingente/);
  expect(TariffQuota.updateMany).not.toHaveBeenCalled();
});

test('en seco no escribe; con ordenes no pide el listado', async () => {
  const r = await sincronizar({ seco: true, ordenes: ['090006'] });
  expect(r.escritos).toEqual(['090006']);
  expect(cliente.listarAno).not.toHaveBeenCalled();
  expect(quotaService.guardarContingente).not.toHaveBeenCalled();
});

test('completo pide el detalle de todos', async () => {
  await sincronizar({ completo: true });
  expect(cliente.consultarContingente).toHaveBeenCalledTimes(3);
});
