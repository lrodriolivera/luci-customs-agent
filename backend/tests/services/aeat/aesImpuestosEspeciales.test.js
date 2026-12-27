/**
 * Exportación de productos con impuestos especiales: la AEAT exige un régimen
 * adicional 121-128 (error 2014, visto en PRE el 27/12/2026 con whisky).
 */
const { expeditionToAesData } = require('../../../src/services/aeat/aesData');
const { buildAESExportXML } = require('../../../src/services/aeat/aesXmlBuilder');
const { normalizarAes } = require('../../../src/services/aeat/datosAesFormulario');
const { TENANT_AGENTE, expedienteAes } = require('../../fixtures/aeat-aes/expedienteAes');

const expediente = (codigos, regimenIiee) => {
  const base = expedienteAes();
  const goods = codigos.map((taricCode) => ({ ...base.goods[0], taricCode, supplementaryUnits: 10, packages: { quantity: 1, type: 'CT' } }));
  return expedienteAes({ goods, declaration: { ...base.declaration, aes: { ...base.declaration.aes, regimenIiee } } });
};
const datosDe = (...args) => expeditionToAesData(expediente(...args), { tenant: TENANT_AGENTE });
const faltanDe = (...args) => {
  try { datosDe(...args); } catch (e) { return e.faltan.join('; '); }
  return '';
};

describe('régimen adicional de impuestos especiales en el AES', () => {
  test.each(['2208303000', '2204217800', '2203000100', '2402209000'])('%s sin régimen: LUCI lo reclama antes de enviar', (codigo) => {
    expect(faltanDe([codigo])).toContain('impuestos especiales de la partida 1');
  });

  test.each(['6109100010', '2209001100', '2710192100'])('%s no lo exige', (codigo) => {
    expect(faltanDe([codigo])).not.toContain('impuestos especiales');
  });

  test('solo lo lleva la partida con impuestos especiales', () => {
    const datos = datosDe(['2208303000', '6109100010'], '122');
    expect(datos.goodsItems.map((g) => g.regimenAdicional)).toEqual(['122', null]);
    expect(buildAESExportXML(datos).match(/<ent:additionalProcedure>/g)).toHaveLength(1);
  });

  test('un gasóleo lo declara si la agente lo ha elegido', () => {
    expect(datosDe(['2710192100'], '121').goodsItems[0].regimenAdicional).toBe('121');
  });

  test('sin impuestos especiales el mensaje no cambia', () => {
    expect(buildAESExportXML(datosDe(['6109100010']))).not.toContain('AdditionalProcedure');
  });

  test('el formulario rechaza un código que no existe y admite vaciarlo', () => {
    expect(normalizarAes({ regimenIiee: '999' }).errores.join()).toContain('impuestos especiales');
    expect(normalizarAes({ regimenIiee: '125' })).toMatchObject({ errores: [], aes: { regimenIiee: '125' } });
    expect(normalizarAes({}).errores).toEqual([]);
  });
});
