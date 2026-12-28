jest.mock('../../../src/services/aeat/preferenciaCalculadora', () => ({ consultarTipos: jest.fn() }));
const { consultarTipos } = require('../../../src/services/aeat/preferenciaCalculadora');
const { preferenciasDelExpediente } = require('../../../src/services/aeat/preferenciasExpediente');

const partida = (taricCode, originCountry) => ({ taricCode, originCountry });

describe('preferenciasDelExpediente', () => {
  beforeEach(() => consultarTipos.mockReset());

  test('judías de Kenia: da el 0 % del acuerdo y el 6,9 % del SPG (H1-44)', async () => {
    consultarTipos.mockResolvedValue({
      general: null, derechoTexto: '10,400% MIN 1,600 EUR / QN',
      preferencias: [{ codigo: '142-PREF', tipo: 0 }, { codigo: '142-PREF', tipo: 6.9, spg: true }]
    });
    const texto = await preferenciasDelExpediente({ operationType: 'import', goods: [partida('0708200020', 'KE')] });
    expect(texto).toContain('0708200020, origen KE: derecho general 10,400% MIN 1,600 EUR / QN; con prueba de origen, 0 % (acuerdo, medida 142-PREF) o 6,9 % (SPG, medida 142-PREF)');
  });

  test('sin preferencia lo dice', async () => {
    consultarTipos.mockResolvedValue({ general: 12, derechoTexto: null, preferencias: [] });
    await expect(preferenciasDelExpediente({ operationType: 'import', goods: [partida('6911100090', 'CN')] })).resolves.toMatch(/general 12 %; la AEAT no recoge preferencia/);
  });

  test('tomate de Marruecos: hay preferencia aunque no traiga porcentaje (H1-47)', async () => {
    consultarTipos.mockResolvedValue({ general: null, derechoTexto: null, preferencias: [], sinPorcentaje: ['142-PREF', '143-K+ORI'] });
    const texto = await preferenciasDelExpediente({ operationType: 'import', goods: [partida('0702001007', 'MA')] });
    expect(texto).toContain('recoge preferencia para este origen (medida 142-PREF, 143-K+ORI)');
    expect(texto).not.toContain('no recoge');
  });

  test('si la AEAT no responde pide no afirmar nada y no insiste', async () => {
    consultarTipos.mockRejectedValue(new Error('timeout'));
    const texto = await preferenciasDelExpediente({ operationType: 'import', goods: [partida('0708200020', 'KE'), partida('0809290000', 'CL')] });
    expect(texto.match(/no afirmes/g)).toHaveLength(2);
    expect(consultarTipos).toHaveBeenCalledTimes(1);
  });

  test('en una exportación o sin código no consulta', async () => {
    await expect(preferenciasDelExpediente({ operationType: 'export', goods: [partida('0708200020', 'ES')] })).resolves.toBe('');
    await expect(preferenciasDelExpediente({ operationType: 'import', goods: [{ description: 'x' }] })).resolves.toBe('');
    expect(consultarTipos).not.toHaveBeenCalled();
  });
});
