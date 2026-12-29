const { usarBaseDeDatosEnMemoria } = require('../../helpers/memoryDb');

usarBaseDeDatosEnMemoria({ limpiarEntreTests: true });

const { TaricCode } = require('../../../src/models');
const { completarCodigoTaric } = require('../../../src/services/taric/completarCodigo');
const { calculationValidators } = require('../../../src/middleware/validators');

const alta = (code, extra = {}) => TaricCode.collection.insertOne({ code, isActive: true, isLeaf: true, ...extra });

/** Pasa la petición por los validadores reales de POST /api/calculation/duties. */
async function validar(body) {
  const req = { body };
  const res = { status(c) { this.codigo = c; return this; }, json(b) { this.cuerpo = b; return this; } };
  for (const paso of calculationValidators.calculate) {
    let sigue = false;
    await paso(req, res, () => { sigue = true; });
    if (!sigue) break;
  }
  return { req, res };
}

describe('completarCodigoTaric', () => {
  test('8 cifras con un único código declarable: se completa (mimbre, 14019000)', async () => {
    await alta('1401900000');
    await expect(completarCodigoTaric('14019000')).resolves.toEqual({ codigo: '1401900000' });
  });

  test('acepta puntos y espacios, y respeta un código ya completo', async () => {
    await alta('1401900000');
    await expect(completarCodigoTaric(' 1401.90.00 ')).resolves.toEqual({ codigo: '1401900000' });
    await expect(completarCodigoTaric('8471 30 00 00')).resolves.toEqual({ codigo: '8471300000' });
  });

  test('con varios códigos no elige: los enseña', async () => {
    await alta('6403999600', { isLeaf: false });
    await alta('6403999610');
    await alta('6403999690');
    const { codigo, error } = await completarCodigoTaric('64039996');
    expect(codigo).toBeUndefined();
    expect(error).toMatch(/varios códigos de 10 cifras: 6403999610, 6403999690\./);
  });

  test('si no existe, está dado de baja o le faltan cifras, dice qué pasa', async () => {
    await alta('1401900000', { isActive: false });
    expect((await completarCodigoTaric('14019000')).error).toMatch(/no existe en el TARIC/);
    expect((await completarCodigoTaric('140190')).error).toMatch(/debe tener 10 cifras/);
    expect((await completarCodigoTaric(undefined)).error).toMatch(/debe tener 10 cifras/);
  });
});

describe('validación de la calculadora', () => {
  test('14019000 llega al cálculo como 1401900000', async () => {
    await alta('1401900000');
    const { req, res } = await validar({ taricCode: '14019000', value: 10000, origin: 'CL' });
    expect(res.codigo).toBeUndefined();
    expect(req.body.taricCode).toBe('1401900000');
  });

  test('un código incompleto devuelve 400 con el motivo', async () => {
    const { res } = await validar({ taricCode: '1401', value: 10000, origin: 'CL' });
    expect(res.codigo).toBe(400);
    expect(res.cuerpo.details[0]).toEqual({ field: 'taricCode', message: expect.stringMatching(/10 cifras/) });
  });
});
