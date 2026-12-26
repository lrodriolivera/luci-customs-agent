/** Paises Bajos sin configurar no puede salir como operativo (HUMO-14). */
const NLStatusMonitor = require('../../../src/services/customs/netherlands/nlStatusMonitor');

const Monitor = NLStatusMonitor.NLStatusMonitor || NLStatusMonitor;
const estados = async (configurado) => {
  const m = typeof Monitor === 'function' ? new Monitor() : Monitor;
  m.service = { isConfigured: () => configurado, environment: 'test' };
  const { systems } = await m.getSystemHealth();
  return [systems.deco.status, systems.dms.status, systems.digipoort.status];
};

test('sin configurar -> not_configured; configurado -> configured, no operativo', async () => {
  expect(await estados(false)).toEqual(['not_configured', 'not_configured', 'not_configured']);
  expect(await estados(true)).toEqual(['configured', 'configured', 'configured']);
});
