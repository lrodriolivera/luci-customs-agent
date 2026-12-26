/**
 * Tests for Paraduanero Service
 * Testing non-customs controls (veterinary, phytosanitary, etc.)
 */

const paraduaneroService = require('../../src/services/paraduaneroService');

// Mock dependencies
jest.mock('../../src/config/logger');
jest.mock('../../src/models', () => {
  function ParaduaneroControlMock(data) {
    Object.assign(this, data);
    this.save = jest.fn().mockResolvedValue(this);
    this.controlNumber = `CTRL-${Date.now()}`;
  }
  ParaduaneroControlMock.find = jest.fn();
  ParaduaneroControlMock.find = jest.fn();
  ParaduaneroControlMock.findById = jest.fn();
  ParaduaneroControlMock.countDocuments = jest.fn();
  ParaduaneroControlMock.aggregate = jest.fn();

  return {
    Expedition: {
      findById: jest.fn(),
      save: jest.fn()
    },
    ParaduaneroControl: ParaduaneroControlMock,
    Document: {}
  };
});

const { Expedition, ParaduaneroControl } = require('../../src/models');

describe('Paraduanero Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('analyzeExpedition', () => {
    test('should detect veterinary controls for live animals (Chapter 01)', async () => {
      const expedition = {
        expeditionId: 'EXP-001',
        goods: [{
          itemNumber: 1,
          description: 'Bovine animals',
          taricCode: '0102210000',
          originCountry: 'BR',
          quantity: 10,
          unit: 'NAR',
          grossWeight: 5000
        }]
      };

      const controls = await paraduaneroService.analyzeExpedition(expedition);

      expect(controls).toBeDefined();
      expect(controls.length).toBeGreaterThan(0);
      expect(controls[0]).toMatchObject({
        controlType: 'MAPA',
        subType: 'veterinary',
        inspectionRequired: true
      });
      expect(controls[0].documents).toContainEqual(
        expect.objectContaining({
          code: 'C640',
          name: expect.stringContaining('DSCE-A')
        })
      );
    });

    test('should detect phytosanitary controls for fresh fruits (Chapter 08)', async () => {
      const expedition = {
        expeditionId: 'EXP-002',
        goods: [{
          itemNumber: 1,
          description: 'Fresh oranges',
          taricCode: '0805100000',
          originCountry: 'BR',
          quantity: 1000,
          unit: 'KGM',
          grossWeight: 1000
        }]
      };

      const controls = await paraduaneroService.analyzeExpedition(expedition);

      expect(controls.length).toBeGreaterThan(0);
      const phytoControl = controls.find(c => c.subType === 'phytosanitary');
      expect(phytoControl).toBeDefined();
      expect(phytoControl.documents).toContainEqual(
        expect.objectContaining({
          code: 'N851',
          name: expect.stringContaining('Fitosanitario')
        })
      );
    });

    test('should detect CITES controls for protected species', async () => {
      const expedition = {
        expeditionId: 'EXP-003',
        goods: [{
          itemNumber: 1,
          description: 'Exotic birds',
          taricCode: '0106390000',
          originCountry: 'BR',
          quantity: 5,
          unit: 'NAR',
          grossWeight: 10
        }]
      };

      const controls = await paraduaneroService.analyzeExpedition(expedition);

      const citesControl = controls.find(c => c.subType && c.subType.includes('cites'));
      expect(citesControl).toBeDefined();
      expect(citesControl.priority).toBe('critical');
      expect(citesControl.documents).toContainEqual(
        expect.objectContaining({
          code: 'C400',
          name: expect.stringContaining('CITES')
        })
      );
    });

    test('should detect pharmaceutical controls (AEMPS)', async () => {
      const expedition = {
        expeditionId: 'EXP-004',
        goods: [{
          itemNumber: 1,
          description: 'Medicaments',
          taricCode: '3004200000',
          originCountry: 'CN',
          quantity: 100,
          unit: 'NAR',
          grossWeight: 50
        }]
      };

      const controls = await paraduaneroService.analyzeExpedition(expedition);

      const pharmaControl = controls.find(c => c.controlType === 'AEMPS');
      expect(pharmaControl).toBeDefined();
      expect(pharmaControl.subType).toBe('pharmaceuticals');
      expect(pharmaControl.inspectionRequired).toBe(true);
    });

    test('should detect textile controls (SOIVRE)', async () => {
      const expedition = {
        expeditionId: 'EXP-005',
        goods: [{
          itemNumber: 1,
          description: 'Cotton t-shirts',
          // TARIC real de la lista SOIVRE: el control ya no se decide por capitulo.
          taricCode: '6109100010',
          originCountry: 'BD',
          quantity: 500,
          unit: 'NAR',
          grossWeight: 100
        }]
      };

      const controls = await paraduaneroService.analyzeExpedition(expedition);

      const textileControl = controls.find(c => c.controlType === 'SOIVRE');
      expect(textileControl).toBeDefined();
      expect(textileControl.subType).toBe('textiles');
    });

    test('should not require controls for standard goods (Chapter 40)', async () => {
      const expedition = {
        expeditionId: 'EXP-006',
        goods: [{
          itemNumber: 1,
          description: 'Rubber tires',
          taricCode: '4011100000',
          originCountry: 'DE',
          quantity: 50,
          unit: 'NAR',
          grossWeight: 1000
        }]
      };

      const controls = await paraduaneroService.analyzeExpedition(expedition);

      // Chapter 40 (rubber) has no mandatory controls
      expect(controls.length).toBe(0);
    });

    test('should handle expedition with multiple goods requiring different controls', async () => {
      const expedition = {
        expeditionId: 'EXP-007',
        goods: [
          {
            itemNumber: 1,
            description: 'Fresh apples',
            taricCode: '0808100000',
            originCountry: 'CL',
            quantity: 500,
            unit: 'KGM',
            grossWeight: 500
          },
          {
            itemNumber: 2,
            description: 'Canned meat',
            taricCode: '1602500000',
            originCountry: 'AR',
            quantity: 200,
            unit: 'KGM',
            grossWeight: 220
          }
        ]
      };

      const controls = await paraduaneroService.analyzeExpedition(expedition);

      // La carne en conserva es de origen animal: control veterinario del MAPA.
      expect(controls.length).toBeGreaterThan(0);
      const controlTypes = controls.map(c => c.subType);
      expect(controlTypes).toContain('phytosanitary');
      expect(controlTypes).toContain('veterinary');
    });

    test('should increase priority for high-risk origin countries', async () => {
      const expedition = {
        expeditionId: 'EXP-008',
        goods: [{
          itemNumber: 1,
          description: 'Fresh meat',
          taricCode: '0201100000',
          originCountry: 'CN', // High risk country for veterinary
          quantity: 1000,
          unit: 'KGM',
          grossWeight: 1000
        }]
      };

      const controls = await paraduaneroService.analyzeExpedition(expedition);

      const vetControl = controls.find(c => c.subType === 'veterinary');
      expect(vetControl).toBeDefined();
      expect(vetControl.priority).toBe('high');
      expect(vetControl.notes).toContain('alto riesgo');
    });
  });

  describe('createControlsForExpedition', () => {
    test('should create controls for expedition with required checks', async () => {
      const mockExpedition = {
        _id: 'exp123',
        expeditionId: 'EXP-001',
        goods: [{
          itemNumber: 1,
          description: 'Fresh vegetables',
          taricCode: '0701000000',
          originCountry: 'MA',
          quantity: 500,
          unit: 'KGM',
          grossWeight: 500
        }],
        timeline: [],
        save: jest.fn().mockResolvedValue(true)
      };

      Expedition.findById.mockResolvedValue(mockExpedition);
      ParaduaneroControl.find.mockResolvedValue([]);

      const user = { _id: 'user123', name: 'Test User' };

      // Since the service creates controls internally, we just verify the expedition was found
      await expect(
        paraduaneroService.createControlsForExpedition('exp123', user)
      ).resolves.toBeDefined();

      expect(Expedition.findById).toHaveBeenCalledWith('exp123');
    });

    test('should not create duplicate controls', async () => {
      const mockExpedition = {
        _id: 'exp123',
        expeditionId: 'EXP-001',
        goods: [{
          taricCode: '0701000000',
          originCountry: 'MA'
        }],
        timeline: [],
        save: jest.fn()
      };

      const existingControl = {
        _id: 'ctrl123',
        controlType: 'MAPA',
        subType: 'phytosanitary',
        affectedGoods: [{ taricCode: '0701000000' }]
      };

      Expedition.findById.mockResolvedValue(mockExpedition);
      ParaduaneroControl.find.mockResolvedValue([existingControl]);

      const user = { _id: 'user123', name: 'Test User' };
      const controls = await paraduaneroService.createControlsForExpedition('exp123', user);

      // Should not create new control if one exists
      expect(controls.length).toBe(0);
    });

    test('should throw error if expedition not found', async () => {
      Expedition.findById.mockResolvedValue(null);

      const user = { _id: 'user123' };

      await expect(
        paraduaneroService.createControlsForExpedition('nonexistent', user)
      ).rejects.toThrow('Expediente no encontrado');
    });
  });

  describe('getStats', () => {
    test('should calculate statistics for controls', async () => {
      const mockStats = [
        {
          _id: 'MAPA',
          total: 10,
          pending: 3,
          inProgress: 4,
          approved: 2,
          rejected: 1
        },
        {
          _id: 'SANIDAD',
          total: 5,
          pending: 1,
          inProgress: 2,
          approved: 2,
          rejected: 0
        }
      ];

      ParaduaneroControl.aggregate.mockResolvedValue(mockStats);

      const stats = await paraduaneroService.getStats();

      expect(ParaduaneroControl.aggregate).toHaveBeenCalled();
      expect(stats).toEqual(mockStats);
    });

    test('should filter statistics by date range', async () => {
      const filters = {
        startDate: '2024-01-01',
        endDate: '2024-12-31',
        tenant: { tenantId: 'org-a' }
      };

      ParaduaneroControl.aggregate.mockResolvedValue([]);

      await paraduaneroService.getStats(filters);

      const aggregateCall = ParaduaneroControl.aggregate.mock.calls[0][0];
      expect(aggregateCall[0].$match.createdAt).toBeDefined();
      expect(aggregateCall[0].$match.tenantId).toBe('org-a');
    });
  });

  describe('TARIC Control Rules', () => {
    test('should apply correct controls for each chapter', async () => {
      const testCases = [
        { chapter: '01', expectedControl: 'MAPA', subType: 'veterinary' },
        { chapter: '07', expectedControl: 'MAPA', subType: 'phytosanitary' },
        { chapter: '30', expectedControl: 'AEMPS', subType: 'pharmaceuticals' }
      ];

      for (const testCase of testCases) {
        const expedition = {
          expeditionId: `EXP-${testCase.chapter}`,
          goods: [{
            itemNumber: 1,
            description: `Test item for chapter ${testCase.chapter}`,
            taricCode: `${testCase.chapter}00000000`,
            originCountry: 'XX',
            quantity: 1,
            unit: 'NAR',
            grossWeight: 1
          }]
        };

        const controls = await paraduaneroService.analyzeExpedition(expedition);

        if (testCase.expectedControl) {
          expect(controls.length).toBeGreaterThan(0);
          expect(controls[0].controlType).toBe(testCase.expectedControl);
          expect(controls[0].subType).toBe(testCase.subType);
        }
      }
    });
  });
  /**
   * UAT 10/Nov/2026: unos portatiles (8471 30) salian con «control SOIVRE» por
   * pertenecer al capitulo 84. Segun las listas oficiales no estan en la lista
   * SOIVRE de seguridad y si en la de RoHS/RAEE. El SOIVRE se decide ahora por
   * codigo TARIC contra esas listas.
   */
  describe('controles SOIVRE segun las listas oficiales por TARIC', () => {
    const analizar = (taricCode, originCountry = 'CN') => paraduaneroService.analyzeExpedition({
      expeditionId: 'EXP-LISTAS',
      goods: [{ itemNumber: 1, description: 'Mercancia', taricCode, originCountry, quantity: 1, unit: 'NAR', grossWeight: 1 }]
    });

    test('portatiles 8471 30: solo RoHS/RAEE, sin control de seguridad', async () => {
      const controls = await analizar('8471300000');

      expect(controls).toHaveLength(1);
      expect(controls[0]).toMatchObject({ controlType: 'SOIVRE', subType: 'rohs_raee', inspectionRequired: false });
      // La agente de aduanas (UAT 13/Nov/2026): en SOIVRE siempre se adjunta
      // factura comercial y documento de transporte, sea cual sea el grupo.
      expect(controls[0].documents.map(d => d.code)).toEqual(['ROHS', 'RAEE', 'N380', 'N785']);
      expect(controls[0].reason).toContain('RoHS y RAEE');
      expect(controls[0].notes).toContain('2026-04-20');
    });

    test('RoHS/RAEE no procede para los origenes que la medida excluye (TR, NO, IS, LI)', async () => {
      // Consulta TARIC de la AEAT para la 8471 30: «ROS — todos erga omnes.
      // Exclusiones: Turquia, Noruega, Islandia, Liechtenstein».
      for (const origen of ['TR', 'NO', 'IS', 'LI', 'tr']) {
        expect(await analizar('8471300000', origen)).toEqual([]);
      }
      expect((await analizar('8471300000', 'CN')).map(c => c.subType)).toEqual(['rohs_raee']);
      expect((await analizar('8471300000', undefined)).map(c => c.subType)).toEqual(['rohs_raee']);
    });

    test('en un expediente mixto solo cuenta la partida de origen no excluido', async () => {
      const controls = await paraduaneroService.analyzeExpedition({
        expeditionId: 'EXP-MIXTO',
        goods: [
          { itemNumber: 1, description: 'Portatiles de Turquia', taricCode: '8471300000', originCountry: 'TR' },
          { itemNumber: 2, description: 'Portatiles de China', taricCode: '8471300000', originCountry: 'CN' }
        ]
      });

      expect(controls).toHaveLength(1);
      expect(controls[0].affectedGoods.map(g => g.itemNumber)).toEqual([2]);
    });

    test('maquinaria del capitulo 84 que no esta en ninguna lista no lleva control', async () => {
      // 8408 10: motores diesel para barcos. Antes: «SOIVRE machinery» por ser del 84.
      expect(await analizar('8408101100')).toEqual([]);
    });

    test('un TARIC de la lista SOIVRE de juguetes lleva control de seguridad con inspeccion', async () => {
      const controls = await analizar('9503001000');
      const juguetes = controls.find(c => c.subType === 'toys');

      expect(juguetes).toMatchObject({ controlType: 'SOIVRE', inspectionRequired: true });
      expect(juguetes.documents.map(d => d.code)).toEqual(['DOC-CE', 'ENSAYO-EN71', 'N380', 'N785']);
      expect(juguetes.reason).toContain('grupo JUGUETES');
    });

    test('todo control SOIVRE exige siempre factura comercial y documento de transporte', async () => {
      // La agente de aduanas en UAT dijo literal: "En SOIVRE siempre se tiene
      // que adjuntar documentacion de factura y conocimiento de transporte".
      const textiles = (await analizar('6109100010')).find(c => c.subType === 'textiles');
      const rohsRaee = (await analizar('8471300000')).find(c => c.subType === 'rohs_raee');

      for (const control of [textiles, rohsRaee]) {
        const factura = control.documents.find(d => d.code === 'N380');
        const transporte = control.documents.find(d => d.code === 'N785');
        expect(factura).toMatchObject({ name: 'Factura Comercial', mandatory: true });
        expect(transporte).toMatchObject({ mandatory: true });
        expect(transporte.name).toContain('BL/AWB/CMR');
      }
    });

    test('no duplica factura ni transporte si el control ya los traia', () => {
      const conFacturaYTransporte = paraduaneroService._documentosSoivreConFacturaYTransporte(
        [
          { code: 'N380', name: 'Factura Comercial', mandatory: true },
          { code: 'C057', name: 'Declaracion CE conformidad', mandatory: true }
        ],
        undefined
      );

      expect(conFacturaYTransporte.map(d => d.code)).toEqual(['N380', 'C057', 'N785']);
    });

    test('el documento de transporte exigido depende del modo de transporte del expediente', async () => {
      const casos = [
        ['maritime', 'N705'],
        ['air', 'N740'],
        ['road', 'N730'],
        ['rail', 'N720'],
        [undefined, 'N785']
      ];

      for (const [transportMode, codigoEsperado] of casos) {
        const controls = await paraduaneroService.analyzeExpedition({
          expeditionId: 'EXP-TRANSPORTE',
          transportMode,
          goods: [{ itemNumber: 1, description: 'Juguetes', taricCode: '9503001000', originCountry: 'CN' }]
        });

        const juguetes = controls.find(c => c.subType === 'toys');
        const transporte = juguetes.documents.find(d => ['N705', 'N740', 'N730', 'N720', 'N785'].includes(d.code));
        expect(transporte.code).toBe(codigoEsperado);
      }
    });

    test('una subdivision de 10 digitos se reconoce por el prefijo de 8 de la lista', async () => {
      // La lista RoHS/RAEE recoge 8516 40 00 (planchas); el TARIC lleva 10 digitos.
      const controls = await analizar('8516400000');

      expect(controls.map(c => c.subType)).toEqual(['rohs_raee']);
    });

    test('una partida de la lista PUE COM: RoHS/RAEE solo si es un AEE y por PUE COM, documentos no obligatorios', async () => {
      const controls = await analizar('6301100000');
      const com = controls.find(c => c.subType === 'rohs_raee_com');

      expect(controls.find(c => c.subType === 'rohs_raee')).toBeUndefined();
      expect(com).toMatchObject({ controlType: 'SOIVRE', inspectionRequired: false });
      expect(com.reason).toContain('PUE COM');
      expect(com.reason).toContain('AEE');
      expect(com.documents.filter(d => ['ROHS', 'RAEE'].includes(d.code)))
        .toEqual([expect.objectContaining({ code: 'ROHS', mandatory: false }), expect.objectContaining({ code: 'RAEE', mandatory: false })]);
      expect(com.notes).toContain('2026-04-20');
    });

    test('un AEE de PUE ROHS y otro de PUE COM en la misma expedicion no se mezclan', async () => {
      const controls = await paraduaneroService.analyzeExpedition({
        expeditionId: 'EXP-ROHS-COM',
        goods: [
          { itemNumber: 1, description: 'Portatiles', taricCode: '8471300000', originCountry: 'CN' },
          { itemNumber: 2, description: 'Mantas electricas', taricCode: '6301100000', originCountry: 'CN' }
        ]
      });

      expect(controls.find(c => c.subType === 'rohs_raee').affectedGoods.map(g => g.itemNumber)).toEqual([1]);
      expect(controls.find(c => c.subType === 'rohs_raee_com').affectedGoods.map(g => g.itemNumber)).toEqual([2]);
    });

    test('varias partidas con el mismo control se agrupan en uno', async () => {
      const controls = await paraduaneroService.analyzeExpedition({
        expeditionId: 'EXP-GRUPO',
        goods: [
          { itemNumber: 1, description: 'Portatiles', taricCode: '8471300000', originCountry: 'CN' },
          { itemNumber: 2, description: 'Planchas', taricCode: '8516400000', originCountry: 'CN' }
        ]
      });

      expect(controls).toHaveLength(1);
      expect(controls[0].affectedGoods.map(g => g.itemNumber)).toEqual([1, 2]);
    });

    test('la nota que acota el control en la lista llega al agente', async () => {
      const { buscarRohsRaee } = require('../../src/services/paraduanero/listasOficiales');
      const rohsRaee = require('../../src/data/paraduanero/rohsRaee.json');
      const conNota = rohsRaee.entradas.find(e => e.pue === 'ROHS' && e.nota && (e.rohs || e.raee));

      const controls = await analizar(conNota.prefijo.padEnd(10, '0'));

      expect(buscarRohsRaee(conNota.prefijo.padEnd(10, '0'))).toBe(conNota);
      expect(controls.find(c => c.subType === 'rohs_raee').notes).toContain(conNota.nota);
    });
  });

  describe('listasOficiales', () => {
    const { buscarRohsRaee, buscarSoivreSeguridad, normalizarTaric } = require('../../src/services/paraduanero/listasOficiales');

    test('normaliza a 10 digitos y descarta lo que no es un TARIC', () => {
      expect(normalizarTaric('8471 30 00')).toBe('8471300000');
      expect(normalizarTaric('8471.30.00.00')).toBe('8471300000');
      expect(normalizarTaric('8471')).toBeNull();
      expect(normalizarTaric(undefined)).toBeNull();
      expect(normalizarTaric('84713000001')).toBeNull();
    });

    test('la 8471 30 no esta en la lista SOIVRE de seguridad y si en RoHS/RAEE', () => {
      expect(buscarSoivreSeguridad('8471300000')).toBeNull();
      expect(buscarRohsRaee('8471300000')).toMatchObject({ prefijo: '84713000', rohs: true, raee: true });
    });

    test('la lista RoHS/RAEE es la de SOIVRE de 20/04/2026, con su fuente', () => {
      const rohsRaee = require('../../src/data/paraduanero/rohsRaee.json');

      expect(rohsRaee).toMatchObject({
        version: '2026-04-20',
        vigenteDesde: '2026-05-18',
        documento: 'https://comerciomig2.serviciosmin.gob.es/WEBEstacice/ayuda/LISTA_TARIC_ROHS_RAEE_20_ABRIL_2026.xlsx'
      });
      expect(rohsRaee.sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    test('altas de 2025-2026 en PUE ROHS: bobinas 8504 50 00 00 y ventiladores 9019 20 10', () => {
      expect(buscarRohsRaee('8504500000')).toMatchObject({ prefijo: '8504500000', pue: 'ROHS', rohs: true, raee: true });
      expect(buscarRohsRaee('9019201000')).toMatchObject({ prefijo: '90192010', pue: 'ROHS' });
      expect(buscarRohsRaee('8501331000')).toMatchObject({ prefijo: '85013310', pue: 'ROHS' });
    });

    test('bajas: codigos desaparecidos del TARIC dejan de figurar', () => {
      // 8504 40 85 / 86 se desglosan en 8504 40 84 / 87; 8528 71 19 pasa a 8528 71 00.
      expect(buscarRohsRaee('8504408500')).toBeNull();
      expect(buscarRohsRaee('8528711900')).toBeNull();
      expect(buscarRohsRaee('8504408700')).toMatchObject({ prefijo: '85044087', pue: 'ROHS' });
      // La bicicleta con pedaleo asistido queda cubierta por la 8711 60 90 entera.
      expect(buscarRohsRaee('8711609010')).toMatchObject({ prefijo: '87116090', pue: 'ROHS' });
    });

    test('las partidas tachadas que pasan a PUE COM (18/05/2026) ya no son PUE ROHS', () => {
      expect(buscarRohsRaee('6301100000')).toMatchObject({ prefijo: '63011000', pue: 'COM' });
      expect(buscarRohsRaee('8516299100')).toMatchObject({ prefijo: '85162991', pue: 'COM' });
      // Drones: salen de PUE ROHS (27/01/2025) y solo quedan las subdivisiones de PUE COM.
      expect(buscarRohsRaee('8806920010')).toMatchObject({ prefijo: '8806920010', pue: 'COM' });
      expect(buscarRohsRaee('8806920090')).toBeNull();
    });

    test('la hoja PUE COM admite partidas de 4 digitos (calzado 6403)', () => {
      const entrada = buscarRohsRaee('6403991000');
      expect(entrada).toMatchObject({ prefijo: '6403', pue: 'COM', rohs: true, raee: true });
      expect(entrada.nota).toContain('exclusivamente para aquellos que sean AEEs');
    });

    test('un codigo fuera de las listas devuelve null en ambas', () => {
      expect(buscarSoivreSeguridad('4011100000')).toBeNull();
      expect(buscarRohsRaee('4011100000')).toBeNull();
    });

    test('las listas se cargan completas y sin prefijos duplicados', () => {
      const rohsRaee = require('../../src/data/paraduanero/rohsRaee.json');
      const soivre = require('../../src/data/paraduanero/soivreSeguridad.json');

      // LISTA_TARIC_ROHS_RAEE_20_ABRIL_2026.xlsx: 801 partidas de la hoja PUE ROHS
      // y 84 de la hoja PUE COM (sin las filas tachadas, que son bajas).
      expect(rohsRaee.entradas).toHaveLength(885);
      expect(new Set(rohsRaee.entradas.map(e => e.prefijo)).size).toBe(885);
      expect(rohsRaee.entradas.filter(e => e.pue === 'ROHS')).toHaveLength(801);
      expect(rohsRaee.entradas.filter(e => e.pue === 'COM')).toHaveLength(84);
      expect(soivre.entradas).toHaveLength(838);
      expect(soivre.entradas.every(e => /^\d{10}$/.test(e.taric) && e.grupo)).toBe(true);
    });
  });

  // Nombres de documento que ve el agente en pantalla: deben llevar las tildes
  // correctas. El codigo solo es el oficial del TARIC cuando existe.
  describe('tildes en los nombres de documento (texto de pantalla)', () => {
    test('quimicos (REACH, capitulo 28/29): "Declaracion" -> "Declaración"', async () => {
      const controls = await paraduaneroService.analyzeExpedition({
        expeditionId: 'EXP-TILDE-REACH',
        goods: [{ itemNumber: 1, description: 'Reactivo', taricCode: '2901100000', originCountry: 'DE', quantity: 1, unit: 'KGM', grossWeight: 1 }]
      });
      expect(controls[0].documents).toContainEqual(expect.objectContaining({ code: 'REACH', name: expect.stringContaining('Declaración REACH') }));
    });

    test('medicamentos (capitulo 30): "Autorizacion de importacion" -> "Autorización de importación"', async () => {
      const controls = await paraduaneroService.analyzeExpedition({
        expeditionId: 'EXP-TILDE-AEMPS',
        goods: [{ itemNumber: 1, description: 'Medicamento', taricCode: '3004900000', originCountry: 'CH', quantity: 1, unit: 'KGM', grossWeight: 1 }]
      });
      expect(controls[0].documents).toContainEqual(expect.objectContaining({ code: 'AUT-AEMPS', name: 'Autorización de importación AEMPS' }));
    });

    test('cosmeticos (capitulo 33): "Notificacion CPNP" -> "Notificación CPNP"', async () => {
      const controls = await paraduaneroService.analyzeExpedition({
        expeditionId: 'EXP-TILDE-CPNP',
        goods: [{ itemNumber: 1, description: 'Crema', taricCode: '3304990000', originCountry: 'FR', quantity: 1, unit: 'KGM', grossWeight: 1 }]
      });
      expect(controls[0].documents).toContainEqual(expect.objectContaining({ code: 'CPNP', name: 'Notificación CPNP' }));
    });

    // Guantes de proteccion (4203291000): grupo TEXTIL de la lista oficial SOIVRE.
    test('SOIVRE textil: "Composicion fibras" -> "Composición fibras"', async () => {
      const controls = await paraduaneroService.analyzeExpedition({
        expeditionId: 'EXP-TILDE-TEXTIL',
        goods: [{ itemNumber: 1, description: 'Guantes', taricCode: '4203291000', originCountry: 'CN', quantity: 1, unit: 'NAR', grossWeight: 1 }]
      });
      expect(controls[0].documents).toContainEqual(expect.objectContaining({ code: 'COMPOSICION', name: 'Composición fibras' }));
    });
  });
});
