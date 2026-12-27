/**
 * Que controles paraduaneros se proponen, en importacion y en exportacion.
 * Casos de la campana de pruebas del 26/12/2026 (tarjetas AES-22 a 35, H1-44 a
 * 63). Las fuentes oficiales estan citadas en services/paraduanero/.
 */
jest.mock('../../src/config/logger');
jest.mock('../../src/services/taric/controles/controlesOficiales', () => ({ controlesPara: jest.fn() }));
jest.mock('mongoose', () => {
  const real = jest.requireActual('mongoose');
  return Object.assign(Object.create(real), { connection: { readyState: 0 } });
});
jest.mock('../../src/models', () => {
  function ParaduaneroControl(datos) {
    Object.assign(this, datos, { save: async () => this });
  }
  ParaduaneroControl.find = jest.fn();
  return { ParaduaneroControl, Expedition: { findById: jest.fn() }, Document: {} };
});

const mongoose = require('mongoose');
const { Expedition, ParaduaneroControl } = require('../../src/models');
const { controlesPara } = require('../../src/services/taric/controles/controlesOficiales');
const servicio = require('../../src/services/paraduaneroService');

const partida = (taricCode, originCountry, description = 'Mercancía') => ({ itemNumber: 1, taricCode, originCountry, description });
const importar = (taricCode, origen = 'CN', descripcion) =>
  servicio.analyzeExpedition({ expeditionId: 'IMP', operationType: 'import', goods: [partida(taricCode, origen, descripcion)] });
const exportar = (taricCode, destino, descripcion) =>
  servicio.analyzeExpedition({
    expeditionId: 'EXP',
    operationType: 'export',
    consignee: destino ? { address: { country: destino } } : undefined,
    goods: [partida(taricCode, 'ES', descripcion)]
  });
const claves = (controles) => controles.map((c) => `${c.controlType}/${c.subType}`).sort();
const de = (controles, subType) => controles.find((c) => c.subType === subType);
const codigos = (control) => control.documents.map((d) => d.code);

/** TARIC sincronizado con esas medidas: { '410': ['N853'] }. */
const conTaric = (medidas) => {
  mongoose.connection.readyState = 1;
  controlesPara.mockResolvedValue({
    fuente: { mes: 'diciembre' },
    medidas: Object.entries(medidas).map(([tipo, certs]) => ({ tipo, condiciones: [{ certificados: certs.map((codigo) => ({ codigo })) }] }))
  });
};

beforeEach(() => {
  mongoose.connection.readyState = 0;
  ParaduaneroControl.find.mockResolvedValue([]);
});

describe('códigos de certificado', () => {
  test('ningún control pide códigos que significan otra cosa (C620 es el T2LF, C057 gases fluorados...)', async () => {
    const equivocados = ['C620', 'C633', 'C057', 'Y922', 'Y923', 'Y925', 'Y926'];
    const muestras = ['0102290000', '0201300000', '0303890000', '0406906900', '0702000099', '0901110000', '1001190000', '1604141800', '2309909600',
      '2807000000', '2901100000', '3004900000', '3304990000', '3824999600', '4403110000', '9018908400', '9503001000', '6109100010', '9601100000'];
    for (const codigo of muestras) {
      const todos = [...await importar(codigo), ...await exportar(codigo, 'US')].flatMap(codigos);
      expect(todos.filter((c) => equivocados.includes(c))).toEqual([]);
    }
  });

  test.each([
    ['0102290000', 'veterinary', 'C640'],
    ['0201300000', 'veterinary', 'N853'],
    ['1604141800', 'veterinary', 'N853']
  ])('%s: DSCE que corresponde', async (codigo, subType, dsce) => {
    expect(codigos(de(await importar(codigo, 'AR'), subType))).toContain(dsce);
  });
});

describe('importación con el TARIC de la Comisión sincronizado', () => {
  test('un queso suizo sin medida 410 no lleva control veterinario (H1-50)', async () => {
    conTaric({});
    expect(claves(await importar('0406906900', 'CH'))).toEqual([]);
  });

  test('con la medida 410 el DSCE-P es obligatorio', async () => {
    conTaric({ 410: ['N853', 'Y930'] });
    expect(de(await importar('0201300000', 'AR'), 'veterinary').documents.find((d) => d.code === 'N853').mandatory).toBe(true);
  });

  test('con la medida 415 se piden certificado fitosanitario y DSCE-PP, solo al MAPA', async () => {
    conTaric({ 415: ['C085', 'Y146'] });
    const controles = await importar('0702000099', 'MA');
    expect(codigos(de(controles, 'phytosanitary'))).toEqual(['N851', 'C085']);
    expect(controles.some((c) => c.controlType === 'SANIDAD')).toBe(false);
  });

  test('un certificado C678 en el TARIC se pide en el control de alimentos', async () => {
    conTaric({ 410: ['C678'] });
    expect(codigos(de(await importar('0904110010', 'BR'), 'food_safety'))).toEqual(['C678']);
  });
});

describe('importación', () => {
  test('la piña está exenta de certificado fitosanitario (H1-45)', async () => {
    expect(claves(await importar('0804300090', 'CR'))).toEqual(['MAPA/food_safety', 'SOIVRE/commercial_quality']);
  });

  test('las patatas de siembra desde Marruecos están prohibidas: aviso crítico y ningún certificado que lo arregle', async () => {
    const control = de(await importar('0701100000', 'MA'), 'phytosanitary');
    expect(control).toMatchObject({ priority: 'critical', documents: [] });
    expect(control.reason).toMatch(/PROHIBIDO.*2019\/2072/);
    expect(de(await importar('0701100000', 'CH'), 'phytosanitary')).toBeUndefined();
  });

  test.each(['0708200020', '0804300090', '0805102490', '0702001099', '1604142100', '0304741990', '0306179290'])(
    'calidad comercial del SOIVRE a la importación: %s', async (codigo) => {
      const control = de(await importar(codigo, 'MA'), 'commercial_quality');
      expect(control).toMatchObject({ controlType: 'SOIVRE' });
      expect(control.reason).toContain('importación (Orden PRE/3026/2003');
      expect(codigos(control)).toEqual(['N380', 'N785']);
    });

  test('aceitunas y pimientos picantes quedan fuera; de los higos secos solo se mira el origen', async () => {
    expect(de(await importar('0709921000', 'MA'), 'commercial_quality')).toBeUndefined();
    const higos = de(await importar('0804209000', 'TR'), 'commercial_quality');
    expect(higos).toMatchObject({ inspectionRequired: false, notes: expect.stringContaining('país de origen') });
  });

  test('una resina en formas primarias no es un residuo; los desechos de plástico sí (H1-54)', async () => {
    expect(claves(await importar('3907300080'))).toEqual([]);
    expect(codigos(de(await importar('3915100000'), 'waste'))).toEqual(['C669', 'C670', 'C672']);
  });

  test('nitrato de amonio, ácido sulfúrico y acetona son precursores de explosivos (H1-53, 55 y 56)', async () => {
    const nitrato = de(await importar('3102309000', 'EG'), 'explosive_precursors');
    expect(nitrato).toMatchObject({ controlType: 'INTERIOR', reason: expect.stringContaining('nitrato de amonio') });
    expect(nitrato.notes).toContain('16 %');
    expect(claves(await importar('2807000000'))).toEqual(['AEAT/drug_precursors', 'INTERIOR/explosive_precursors', 'MITERD/chemicals_reach']);
    expect(claves(await importar('2914110000'))).toEqual(['AEAT/drug_precursors', 'INTERIOR/explosive_precursors', 'MITERD/chemicals_reach']);
  });

  test('una sustancia de la categoría 1 exige la autorización de importación L135', async () => {
    expect(de(await importar('2939410000'), 'drug_precursors').documents).toEqual([expect.objectContaining({ code: 'L135', mandatory: true })]);
    expect(de(await importar('2914110000'), 'drug_precursors').documents).toEqual([]);
  });

  test('la pirotecnia necesita el permiso previo de circulación de la Guardia Civil (H1-59)', async () => {
    const control = de(await importar('3604100000'), 'pyrotechnics');
    expect(control).toMatchObject({ controlType: 'INTERIOR', priority: 'high' });
    expect(codigos(control)).toContain('PERMISO-CIRCULACION');
  });

  test('los cosméticos los controla la AEMPS, no Sanidad (H1-58)', async () => {
    const controles = await importar('3307200000');
    expect(de(controles, 'cosmetics').controlType).toBe('AEMPS');
    expect(codigos(de(controles, 'cosmetics'))).toEqual(['DECL-COSMETICOS', 'DOIFE-IMPORT', 'CPNP']);
  });

  test('un espectrómetro de laboratorio no se da por producto sanitario (3c1e23)', async () => {
    const control = de(await importar('9027300000', 'US', 'Espectrofotómetro'), 'medical_devices');
    expect(control.documents.every((d) => !d.mandatory)).toBe(true);
    expect(control.notes).toContain('uso declarado');
    expect(de(await importar('9031499000'), 'medical_devices')).toBeUndefined();
    expect(de(await importar('9018390000'), 'medical_devices').documents[0].mandatory).toBe(true);
  });

  test('un bolso de cocodrilo lleva control CITES de fauna con C400 (27ec2b); uno de vacuno no', async () => {
    conTaric({ 710: ['C400', 'Y900'] });
    const control = de(await importar('4202210000', 'CH', 'Bolso de piel de cocodrilo'), 'cites_fauna');
    expect(codigos(control)).toEqual(['C400', 'CITES-ORIGEN']);
    expect(claves(await importar('4202210000', 'CH', 'Bolso de piel de vacuno'))).not.toContain('MITERD/cites_fauna');
  });

  test('aparatos usados: se pide probar que no son residuos (f4205e)', async () => {
    expect(de(await importar('8471300000', 'US', 'Portátiles usados'), 'waste').reason).toContain('110/2015');
    expect(de(await importar('8471300000', 'US', 'Portátiles nuevos'), 'waste')).toBeUndefined();
  });

  test('dos partidas con documentos distintos van en controles separados (c432c5)', async () => {
    const controles = await servicio.analyzeExpedition({
      expeditionId: 'MIX',
      operationType: 'import',
      goods: [
        { ...partida('0102211000', 'AR'), itemNumber: 1 },
        { ...partida('0201300090', 'AR'), itemNumber: 2 },
        { ...partida('0202309000', 'AR'), itemNumber: 3 }
      ]
    });
    const veterinarios = controles.filter((c) => c.subType === 'veterinary')
      .map((c) => [codigos(c), c.affectedGoods.map((g) => g.itemNumber)]);
    expect(veterinarios).toEqual([
      [['C640', 'CERT-SANITARIO'], [1]],
      [['N853', 'CERT-SANITARIO'], [2, 3]]
    ]);
  });

  test('una mercancía prohibida no comparte control con las que pueden entrar', async () => {
    const controles = await servicio.analyzeExpedition({
      expeditionId: 'MIX2',
      operationType: 'import',
      goods: [{ ...partida('0701100000', 'MA'), itemNumber: 1 }, { ...partida('0702000099', 'MA'), itemNumber: 2 }]
    });
    const fitosanitarios = controles.filter((c) => c.subType === 'phytosanitary');
    expect(fitosanitarios.map((c) => [c.prohibited, c.affectedGoods.map((g) => g.itemNumber)])).toEqual([[true, [1]], [false, [2]]]);
  });

  test('una vacuna veterinaria no pide el DOIFE, que es de medicamentos de uso humano', async () => {
    expect(codigos(de(await importar('3002420000', 'US'), 'pharmaceuticals'))).toEqual(['AUT-AEMPS']);
    expect(codigos(de(await importar('3002411000', 'US'), 'pharmaceuticals'))).toEqual(['AUT-AEMPS', 'DOIFE-IMPORT']);
  });

  test('la segunda partida CITES también queda afectada', async () => {
    const controles = await servicio.analyzeExpedition({
      expeditionId: 'CITES',
      goods: [{ ...partida('0106390000', 'BR'), itemNumber: 1 }, { ...partida('9601100000', 'ZA'), itemNumber: 2 }]
    });
    expect(de(controles, 'cites_fauna').affectedGoods.map((g) => g.itemNumber)).toEqual([1, 2]);
  });
});

describe('exportación: solo controles de salida', () => {
  test.each([
    ['0810100000', ['MAPA/phytosanitary', 'SOIVRE/commercial_quality']], // AES-22
    ['0406906900', ['MAPA/veterinary']], // AES-25
    ['1604144130', ['MAPA/veterinary']], // AES-26
    ['1509200010', ['SOIVRE/commercial_quality']], // AES-27
    ['3907300080', []], // AES-29
    ['3102309000', ['INTERIOR/explosive_precursors']], // AES-30
    ['8507600028', []], // AES-31
    ['3307200000', []], // AES-32
    ['3004310000', ['AEMPS/pharmaceuticals']], // AES-34
    ['0306179220', ['MAPA/veterinary']], // AES-35
    ['9503001000', []]
  ])('%s', async (codigo, esperado) => {
    expect(claves(await exportar(codigo, 'US'))).toEqual(esperado);
  });

  test('un medicamento pide los trámites de exportación de la AEMPS, no los de importación (AES-33 y 34)', async () => {
    const [control] = await exportar('3004310000', 'MX');
    expect(codigos(control)).toEqual(['EXP-AEMPS', 'DOIFE-EXPORT']);
  });

  test('vacunas veterinarias: control del MAPA y, si no están registradas, autorización de la AEMPS (AES-33)', async () => {
    const controles = await exportar('3002420000', 'MA');
    expect(claves(controles)).toEqual(['AEMPS/pharmaceuticals', 'MAPA/veterinary']);
    expect(de(controles, 'veterinary').documents).toEqual([expect.objectContaining({ code: 'CEXGAN-MED-VET', mandatory: true })]);
    expect(de(controles, 'pharmaceuticals').documents).toEqual([expect.objectContaining({ code: 'EXP-AEMPS-VET', mandatory: false })]);
    // La AEAT excluye a Suiza, Noruega, Andorra... del control veterinario a la exportacion.
    expect(claves(await exportar('3002420000', 'CH'))).toEqual(['AEMPS/pharmaceuticals']);
  });

  test('vacunas humanas y demás códigos nuevos de la 3002: inspección farmacéutica, sin MAPA', async () => {
    for (const codigo of ['3002411000', '3002490000', '3002510000', '3002590000', '3002150000']) {
      const controles = await exportar(codigo, 'MA');
      expect(claves(controles)).toEqual(['AEMPS/pharmaceuticals']);
      expect(codigos(controles[0])).toEqual(['EXP-AEMPS', 'DOIFE-EXPORT']);
    }
  });

  test('un medicamento de la 3004 declarado de uso veterinario sigue el circuito veterinario', async () => {
    expect(claves(await exportar('3004200000', 'MA', 'Antibiótico de uso veterinario'))).toEqual(['AEMPS/pharmaceuticals', 'MAPA/veterinary']);
  });

  describe('Sanidad Exterior: solo lo que pide el destino, según su lista oficial (AES-27)', () => {
    const sanidad = async (codigo, destino) => (await exportar(codigo, destino)).find((c) => c.controlType === 'SANIDAD');

    test('aceite de oliva a China: registro CIFER y certificado provisional, nada obligatorio', async () => {
      const control = await sanidad('1509200010', 'CN');
      expect(codigos(control)).toEqual(['CIFER', 'CSE-SANIDAD']);
      expect(control.documents.every((d) => !d.mandatory)).toBe(true);
      expect(control.notes).toMatch(/China figura de forma provisional/);
    });

    test.each([
      ['1509200010', 'MA', ['CSE-SANIDAD']], // todos los alimentos
      ['1509200010', 'PE', ['CSE-SANIDAD']], // por codigo
      ['1701990000', 'PE', undefined], // el azucar no esta en la lista de Peru
      ['1509200010', 'AR', ['CLV']], // solo libre venta
      ['1509200010', 'US', undefined], // no se requiere
      ['1509200010', 'BY', undefined], // «No tenemos evidencias»
      ['2204210000', 'PH', undefined], // todos salvo bebidas alcoholicas
      ['1509200010', 'GB', ['CSE-SANIDAD']], // consultar
      ['1509200010', undefined, ['CSE-SANIDAD']], // sin destino
      ['1509200010', 'CH', undefined], // no figura en la lista
      ['2106909800', 'US', ['EXENCION-SANIDAD']], // la aduana controla la 2106
      ['8471300000', 'MA', undefined],
      ['0201300000', 'MA', undefined] // origen animal: MAPA
    ])('%s a %s', async (codigo, destino, esperado) => {
      const control = await sanidad(codigo, destino);
      expect(control && codigos(control)).toEqual(esperado);
    });

    test('sin país de destino se pide que se indique', async () => {
      expect((await sanidad('1509200010', undefined)).notes).toContain('falta en el expediente');
      expect((await sanidad('1509200010', 'China')).notes).toContain('código de dos letras');
    });
  });

  test('ácido sulfúrico: la autorización X035 depende del destino (AES-28)', async () => {
    const docs = async (destino) => de(await exportar('2807000000', destino), 'drug_precursors').documents;
    expect(await docs('CO')).toEqual([expect.objectContaining({ code: 'X035', mandatory: true })]);
    expect(await docs('MA')).toEqual([]);
    expect(await docs(undefined)).toEqual([expect.objectContaining({ code: 'X035', mandatory: false })]);
  });

  test('CITES en la salida: permiso de exportación C401', async () => {
    expect(codigos(de(await exportar('9601100000', 'US'), 'cites_fauna'))).toEqual(['C401']);
  });

  test('no se consultan las medidas de importación del TARIC', async () => {
    conTaric({ 410: ['N853'] });
    controlesPara.mockClear();
    await exportar('0201300000', 'US');
    expect(controlesPara).not.toHaveBeenCalled();
  });
});

describe('creación de los controles', () => {
  test('sin documentos conocidos queda pendiente, no «documentos requeridos»', async () => {
    Expedition.findById.mockResolvedValue({
      _id: 'e1', operationType: 'import', goods: [partida('0901110000', 'BR'), partida('0805102490', 'ZA')], timeline: [], save: async () => {}
    });
    const creados = await servicio.createControlsForExpedition('e1', { _id: 'u1' });
    const estado = Object.fromEntries(creados.map((c) => [c.subType, c.status]));
    expect(estado).toMatchObject({ food_safety: 'pending', phytosanitary: 'documents_required' });
  });

  test('el control conserva el motivo, la nota y la prohibición del análisis (44c9b5 y 3c1e23)', async () => {
    Expedition.findById.mockResolvedValue({
      _id: 'e1', operationType: 'import', timeline: [], save: async () => {},
      goods: [{ ...partida('0701100000', 'MA'), itemNumber: 1 }, { ...partida('9027300000', 'US'), itemNumber: 2 }]
    });
    const creados = await servicio.createControlsForExpedition('e1', { _id: 'u1' });
    const patata = de(creados, 'phytosanitary');
    expect(patata).toMatchObject({ prohibited: true, reason: expect.stringMatching(/^PROHIBIDO/), notes: expect.stringContaining('Sanidad Vegetal') });
    expect(de(creados, 'medical_devices')).toMatchObject({ prohibited: false, reason: expect.stringContaining('uso médico'), notes: expect.stringContaining('este control no procede') });
    const { schema } = jest.requireActual('../../src/models/ParaduaneroControl');
    expect(schema.path('reason') && schema.path('prohibited')).toBeTruthy();
  });

  test('al repetir la creación solo entran las partidas que no tenían ese control', async () => {
    Expedition.findById.mockResolvedValue({
      _id: 'e1', operationType: 'import', timeline: [], save: async () => {},
      goods: [{ ...partida('0201300090', 'AR'), itemNumber: 1 }, { ...partida('0202309000', 'AR'), itemNumber: 2 }]
    });
    ParaduaneroControl.find.mockResolvedValue([{ affectedGoods: [{ itemNumber: 1, taricCode: '0201300090' }] }]);
    const creados = await servicio.createControlsForExpedition('e1', { _id: 'u1' });
    expect(de(creados, 'veterinary').affectedGoods.map((g) => g.itemNumber)).toEqual([2]);
  });

  test('el modelo admite todos los tipos y subtipos que se proponen', () => {
    const { schema } = jest.requireActual('../../src/models/ParaduaneroControl');
    for (const tipo of ['INTERIOR', 'AEAT']) expect(schema.path('controlType').enumValues).toContain(tipo);
    for (const sub of ['commercial_quality', 'explosive_precursors', 'drug_precursors', 'pyrotechnics']) {
      expect(schema.path('subType').enumValues).toContain(sub);
    }
  });
});
