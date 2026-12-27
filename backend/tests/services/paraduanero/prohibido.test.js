const { esControlProhibido } = require('../../../src/services/paraduanero/prohibido');
const { farmaciaImportacion } = require('../../../src/services/paraduanero/farmaciaExterior');

describe('control de una mercancia prohibida', () => {
  const creado = (motivo) => ({ timeline: [{ action: 'control_created', description: `Control MAPA creado - ${motivo}` }] });

  test('reconoce los guardados antes del campo, tambien con varias partidas', () => {
    expect(esControlProhibido({ prohibited: true })).toBe(true);
    expect(esControlProhibido(creado('PROHIBIDO: patata de siembra'))).toBe(true);
    expect(esControlProhibido(creado('Vegetales | PROHIBIDO: patata de siembra'))).toBe(true);
    expect(esControlProhibido(creado('Vegetales'))).toBe(false);
    expect(esControlProhibido(null)).toBe(false);
  });
});

test('«uso humano (no veterinario)» no es un medicamento veterinario', () => {
  const humano = farmaciaImportacion('3004900000', 'Paracetamol, uso humano (no veterinario)');
  expect(humano.documents.map((d) => d.code)).toContain('DOIFE-IMPORT');
  expect(farmaciaImportacion('3004900000', 'Antibiótico veterinario').documents.map((d) => d.code)).not.toContain('DOIFE-IMPORT');
});
