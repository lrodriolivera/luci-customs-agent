/**
 * Restricciones de la operacion: sanciones del origen y del destino, residuos y
 * patata de siembra (hallazgos de la campaña de pruebas de diciembre de 2026).
 */
jest.mock('../../src/services/taric/controles/controlesOficiales', () => ({ controlesPara: jest.fn() }));
jest.mock('mongoose', () => ({ connection: { readyState: 1 }, set: jest.fn() }));

const mongoose = require('mongoose');
const { controlesPara } = require('../../src/services/taric/controles/controlesOficiales');
const { evaluarRestricciones, sancionDePais } = require('../../src/services/restriccionesOperacion');

const fuente = { nombre: 'TARIC', mes: '2026-12' };
const conMedidas = (medidas) => controlesPara.mockResolvedValue({ fuente, medidas });
const importar = (originCountry, taricCode) => ({ type: 'import', originCountry, destinationCountry: 'ES', goods: [{ taricCode }] });

// Medida real del TARIC de diciembre de 2026 para la madera rusa (capitulo 44).
const maderaRusa = {
  tipo: '762', nombre: 'Control de importación', baseLegal: 'Regulation 0833/14', prohibicion: false,
  sancion: { pais: 'Rusia', norma: 'Reglamento (UE) n.º 833/2014' }, ambito: { origen: 'RU' },
  condiciones: [{ grupo: 'B', certificados: ['L142', 'Y874', 'L143', 'Y859'].map((codigo) => ({ codigo })), impideSinCertificado: true }]
};
const fitosanitarioRuso = { tipo: '415', nombre: 'Fitosanitario', baseLegal: 'Regulation 2072/19', prohibicion: false, sancion: null, ambito: { origen: 'RU' }, condiciones: [] };

beforeEach(() => { mongoose.connection.readyState = 1; conMedidas([]); });

describe('sanciones al importar', () => {
  test('la madera rusa sale como prohibida salvo excepcion, con los codigos que la acreditan', async () => {
    conMedidas([maderaRusa, fitosanitarioRuso]);
    const r = await evaluarRestricciones(importar('RU', '4407119090'));
    expect(r.bloquea).toBe(true);
    expect(r.alerts).toHaveLength(1);
    expect(r.alerts[0].message).toMatch(/prohibida salvo/);
    expect(r.alerts[0].message).toContain('833/2014');
    expect(r.documentos[0].name).toContain('L142, Y874, L143, Y859');
    expect(r.documentos.some((d) => d.code === 'C990')).toBe(false);
  });

  test('si el TARIC no restringe el codigo ruso, avisa pero no exige nada', async () => {
    const r = await evaluarRestricciones(importar('RU', '6109100010'));
    expect(r.bloquea).toBe(false);
    expect(r.documentos).toEqual([]);
    expect(r.warnings[0].message).toMatch(/no recoge ninguna restricción/);
  });

  test.each([['sin base de datos', () => { mongoose.connection.readyState = 0; }],
    ['sin sincronizar', () => controlesPara.mockResolvedValue({ fuente: null, medidas: [] })],
    ['con error', () => controlesPara.mockRejectedValue(new Error('caida'))]])('%s no se da por libre', async (_, preparar) => {
    preparar();
    const r = await evaluarRestricciones(importar('RU', '4407119090'));
    expect(r.bloquea).toBe(true);
    expect(r.alerts[0].message).toMatch(/No se han podido consultar/);
  });

  test('una camiseta venezolana no necesita autorizacion', async () => {
    const r = await evaluarRestricciones(importar('VE', '6109100010'));
    expect(r.bloquea).toBe(false);
    expect(r.documentos).toEqual([]);
    expect(r.alerts).toEqual([]);
    expect(r.warnings[0].message).toContain('2017/2063');
  });

  test('Corea del Norte: la documentacion dice que no se puede despachar', async () => {
    const r = await evaluarRestricciones(importar('KP', '6109100010'));
    expect(r).toMatchObject({ bloquea: true, embargo: true });
    expect(r.documentos[0].name).toMatch(/^No se puede despachar/);
  });

  test('Siria ya no es un embargo total (Reglamento (UE) 2025/1098)', () => {
    expect(sancionDePais('SY')).toMatchObject({ level: 'parcial', action: 'check_scope' });
  });
});

describe('sanciones al exportar', () => {
  const exportar = (destinationCountry) => ({ type: 'export', originCountry: 'ES', destinationCountry, goods: [{ taricCode: '8471300000' }] });

  test('mira el pais de destino', async () => {
    const r = await evaluarRestricciones(exportar('RU'));
    expect(r.bloquea).toBe(true);
    expect(r.sanctions.country).toBe('RU');
    // 0d12c3: dice que el código no se ha comprobado, no solo que hay sanciones
    expect(r.alerts[0].message).toMatch(/^Sin comprobar: .*8471300000 está prohibida por las sanciones a Rusia/);
    expect(r.documentos[0].name).toMatch(/Pendiente de comprobar.*833\/2014.*8471300000/);
    expect(controlesPara).not.toHaveBeenCalled();
  });

  test('un destino sin sanciones no genera avisos', async () => {
    expect(await evaluarRestricciones(exportar('US'))).toMatchObject({ sanctions: null, bloquea: false, alerts: [] });
  });
});

describe('mercancias con restriccion propia', () => {
  test.each(['8549132010', '8549142000'])('%s se avisa como residuo con el Reglamento 2024/1157', async (codigo) => {
    const r = await evaluarRestricciones(importar('MA', codigo));
    expect(r.bloquea).toBe(true);
    expect(r.alerts[0]).toMatchObject({ code: 'WASTE' });
    expect(r.alerts[0].message).toContain('2024/1157');
    expect(r.documentos[0].code).toBe('C669 / C670 / C672');
  });

  test('una resina nueva no es un residuo', async () => {
    expect((await evaluarRestricciones(importar('CN', '3907610000'))).alerts).toEqual([]);
  });

  test('la patata de siembra de Marruecos tiene prohibida la entrada; la suiza, no', async () => {
    const ma = await evaluarRestricciones(importar('MA', '0701100000'));
    expect(ma.bloquea).toBe(true);
    expect(ma.alerts[0].message).toMatch(/2019\/2072, anexo VI, punto 15/);
    expect((await evaluarRestricciones(importar('CH', '0701100000'))).alerts).toEqual([]);
    expect((await evaluarRestricciones(importar('MA', '0701905000'))).alerts).toEqual([]);
  });

  test('una prohibicion del TARIC se avisa aunque el pais no este sancionado', async () => {
    conMedidas([{ tipo: '277', baseLegal: 'Regulation 0478/22', prohibicion: true, ambito: { origen: 'TR' }, condiciones: [] }]);
    const r = await evaluarRestricciones(importar('TR', '0307110000'));
    expect(r.alerts[0]).toMatchObject({ code: 'PROHIBITED' });
  });
});
