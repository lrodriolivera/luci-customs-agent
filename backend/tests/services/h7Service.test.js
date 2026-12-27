/**
 * Tests for H7 Service
 * Testing e-commerce declarations for low-value shipments
 */

// Mock logger before importing
jest.mock('../../src/config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

// Mock models
jest.mock('../../src/models', () => ({
  H7Declaration: jest.fn(),
  Expedition: {
    findById: jest.fn()
  }
}));

// El arancel del catalogo se prueba en arancelH7.db.test.js
jest.mock('../../src/services/arancelH7', () => ({ conArancelDelCatalogo: async (calculado) => calculado }));

// Mock aeatSubmitService
jest.mock('../../src/services/aeat/aeatSubmitService', () => ({
  submitH7: jest.fn().mockResolvedValue({
    success: true,
    mrn: '26ES12345678901234H7',
    channel: 'green',
    code: '0',
    estado: 'Aceptada',
    csv: 'CSV123TEST'
  })
}));

// Mock Tenant model (required inline in submitToAEAT)
jest.mock('../../src/models/Tenant', () => ({
  findById: jest.fn().mockResolvedValue({ customsConfig: { country: 'ES' } })
}));

// Mock CustomsServiceFactory (required inline in submitToAEAT)
jest.mock('../../src/services/customs', () => ({
  CustomsServiceFactory: {
    getServiceForTenant: jest.fn().mockReturnValue({
      submitDeclaration: jest.fn().mockResolvedValue({
        success: true,
        mrn: '26NL12345678901234H7',
        channel: 'green',
        code: '0'
      })
    })
  }
}));

const h7Service = require('../../src/services/h7Service');
const { H7Declaration, Expedition } = require('../../src/models');

describe('H7 Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('checkH7Eligibility', () => {
    test('should accept valid B2C shipment under 150 EUR', () => {
      const data = {
        operationType: 'B2C',
        items: [
          {
            description: 'T-shirt',
            taricCode: '6109100000',
            quantity: 2,
            totalValue: 30
          }
        ],
        sender: {
          address: { country: 'CN' }
        }
      };

      const result = h7Service.checkH7Eligibility(data);

      expect(result.eligible).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.calculatedValue).toBe(30);
    });

    test('should reject shipment exceeding 150 EUR', () => {
      const data = {
        items: [{
          totalValue: 200
        }]
      };

      const result = h7Service.checkH7Eligibility(data);

      expect(result.eligible).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: 'VALUE_EXCEEDED'
        })
      );
      expect(result.suggestion).toContain('H1');
    });

    test('should reject B2B shipment over 22 EUR', () => {
      const data = {
        operationType: 'B2B_LOW_VALUE',
        items: [{
          totalValue: 50
        }]
      };

      const result = h7Service.checkH7Eligibility(data);

      expect(result.eligible).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: 'B2B_LIMIT_EXCEEDED'
        })
      );
    });

    test('should reject tobacco products', () => {
      const data = {
        items: [{
          description: 'Cigarettes',
          taricCode: '2402200000',
          totalValue: 50
        }],
        sender: { address: { country: 'CN' } }
      };

      const result = h7Service.checkH7Eligibility(data);

      expect(result.eligible).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: 'RESTRICTED_GOODS'
        })
      );
    });

    test('should reject alcohol products', () => {
      const data = {
        items: [{
          description: 'Wine',
          taricCode: '2204210000',
          totalValue: 30
        }],
        sender: { address: { country: 'FR' } }
      };

      const result = h7Service.checkH7Eligibility(data);

      expect(result.eligible).toBe(false);
      const restrictedError = result.errors.find(e => e.code === 'RESTRICTED_GOODS');
      expect(restrictedError).toBeDefined();
      expect(restrictedError.message).toContain('Vino');
    });

    test('should reject weapons', () => {
      const data = {
        items: [{
          description: 'Firearm parts',
          taricCode: '9302000000',
          totalValue: 100
        }],
        sender: { address: { country: 'US' } }
      };

      const result = h7Service.checkH7Eligibility(data);

      expect(result.eligible).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: 'RESTRICTED_GOODS'
        })
      );
    });

    test('should reject shipments from sanctioned countries', () => {
      const data = {
        items: [{
          totalValue: 50
        }],
        sender: {
          address: { country: 'KP' } // North Korea
        }
      };

      const result = h7Service.checkH7Eligibility(data);

      expect(result.eligible).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: 'SANCTIONED_COUNTRY'
        })
      );
    });

    test('should accept pharmaceuticals below value threshold if not restricted', () => {
      const data = {
        items: [{
          description: 'Vitamins',
          taricCode: '2106909200', // Dietary supplements, not medicines
          totalValue: 25
        }],
        sender: { address: { country: 'US' } }
      };

      const result = h7Service.checkH7Eligibility(data);

      // Should be eligible (not a restricted pharma code)
      expect(result.eligible).toBe(true);
    });
  });

  describe('calculateValues', () => {
    test('should calculate intrinsic value from items', () => {
      const data = {
        items: [
          { quantity: 2, unitValue: 15, totalValue: 30, netWeight: 0.5 },
          { quantity: 1, unitValue: 25, totalValue: 25, netWeight: 0.3 }
        ],
        totals: {
          shippingCost: 5,
          insuranceCost: 2
        },
        carrier: { code: 'DHL' }
      };

      const result = h7Service.calculateValues(data);

      expect(result.totals.intrinsicValue).toBe(55); // 30 + 25
      expect(result.totals.customsValue).toBe(62); // 55 + 5 + 2
      expect(result.totals.netWeight).toBe(0.8); // 0.5 + 0.3
    });

    test('should apply standard VAT rate (21%) by default', () => {
      const data = {
        items: [{
          taricCode: '9999000000', // Generic code
          totalValue: 100,
          netWeight: 1
        }],
        carrier: { code: 'DHL' }
      };

      const result = h7Service.calculateValues(data);

      expect(result.duties.vat.rate).toBe(21);
    });

    test('should apply reduced VAT rate (10%) for food', () => {
      const data = {
        items: [{
          taricCode: '0201100000', // Meat
          totalValue: 50,
          netWeight: 1
        }],
        carrier: { code: 'CORREOS' }
      };

      const result = h7Service.calculateValues(data);

      expect(result.duties.vat.rate).toBe(10);
    });

    test('should apply super-reduced VAT rate (4%) for basic foods', () => {
      const data = {
        items: [{
          taricCode: '0401200000', // Milk
          totalValue: 20,
          netWeight: 1
        }],
        carrier: { code: 'OTHER' }
      };

      const result = h7Service.calculateValues(data);

      expect(result.duties.vat.rate).toBe(4);
    });

    test('should apply correct handling fees by carrier', () => {
      // Test CORREOS
      const correosData = {
        items: [{ totalValue: 50, netWeight: 1 }],
        carrier: { code: 'CORREOS' },
        totals: {}
      };
      const correosResult = h7Service.calculateValues(correosData);
      expect(correosResult.duties.handlingFee).toBe(3.00);

      // Test DHL
      const dhlData = {
        items: [{ totalValue: 50, netWeight: 1 }],
        carrier: { code: 'DHL' },
        totals: {}
      };
      const dhlResult = h7Service.calculateValues(dhlData);
      expect(dhlResult.duties.handlingFee).toBe(0);

      // Test GLS
      const glsData = {
        items: [{ totalValue: 50, netWeight: 1 }],
        carrier: { code: 'GLS' },
        totals: {}
      };
      const glsResult = h7Service.calculateValues(glsData);
      expect(glsResult.duties.handlingFee).toBe(2.50);

      // Test default/UNKNOWN
      const unknownData = {
        items: [{ totalValue: 50, netWeight: 1 }],
        carrier: { code: 'UNKNOWN' },
        totals: {}
      };
      const unknownResult = h7Service.calculateValues(unknownData);
      expect(unknownResult.duties.handlingFee).toBe(2.00);
    });

    test('should detect VAT prepayment via IOSS', () => {
      const data = {
        items: [{ totalValue: 50, netWeight: 1 }],
        iossNumber: 'IM2760000001', // Valid IOSS format
        carrier: { code: 'DHL' }
      };

      const result = h7Service.calculateValues(data);

      expect(result.vatPrepaid).toBe(true);
      expect(result.duties.vat.prepaid).toBe(true);
    });

    test('should not mark VAT as prepaid if IOSS invalid', () => {
      const data = {
        items: [{ totalValue: 50, netWeight: 1 }],
        iossNumber: 'INVALID123',
        carrier: { code: 'DHL' }
      };

      const result = h7Service.calculateValues(data);

      expect(result.vatPrepaid).toBe(false);
      expect(result.duties.vat.prepaid).toBe(false);
    });
  });

  describe('validateIOSS', () => {
    test('should accept valid IOSS format', async () => {
      const result = await h7Service.validateIOSS('IM2760000001');

      expect(result.valid).toBe(true);
    });

    test('should reject invalid IOSS format', async () => {
      const result = await h7Service.validateIOSS('INVALID');

      expect(result.valid).toBe(false);
      expect(result.error).toContain('Formato invalido');
    });

    test('should recognize known IOSS platforms', async () => {
      const result = await h7Service.validateIOSS('IM2760000001'); // Amazon

      expect(result.valid).toBe(true);
      expect(result.platform).toContain('Amazon');
      expect(result.country).toBe('LU');
    });

    test('should accept unknown IOSS numbers with valid format', async () => {
      const result = await h7Service.validateIOSS('IM9999999999');

      expect(result.valid).toBe(true);
      expect(result.source).toBe('format_validation');
      expect(result.warning).toBeDefined();
    });

    test('should reject empty IOSS number', async () => {
      const result = await h7Service.validateIOSS('');

      expect(result.valid).toBe(false);
      expect(result.error).toContain('no proporcionado');
    });
  });

  describe('createDeclaration', () => {
    test('should create valid H7 declaration', async () => {
      const data = {
        trackingNumber: 'TEST123456',
        operationType: 'B2C',
        carrier: { code: 'DHL', name: 'DHL Express' },
        sender: {
          name: 'China Seller',
          address: { country: 'CN' }
        },
        recipient: {
          name: 'Spanish Customer',
          taxId: '12345678Z',
          address: {
            street: 'Calle Test 1',
            city: 'Madrid',
            postalCode: '28001',
            country: 'ES'
          }
        },
        items: [{
          description: 'Phone case',
          taricCode: '3926909790',
          quantity: 1,
          unitValue: 10,
          totalValue: 10,
          netWeight: 0.1,
          countryOfOrigin: 'CN'
        }],
        totals: {
          intrinsicValue: 10,
          grossWeight: 0.15,
          packages: 1
        }
      };

      const mockDeclaration = {
        reference: 'H7-2024-001',
        status: 'draft',
        calculateDuties: jest.fn(),
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        save: jest.fn().mockResolvedValue(true)
      };

      // Mock H7Declaration constructor
      H7Declaration.mockImplementation(() => mockDeclaration);

      const result = await h7Service.createDeclaration(data, 'user123');

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      expect(mockDeclaration.calculateDuties).toHaveBeenCalled();
    });

    test('should reject ineligible declaration', async () => {
      const data = {
        items: [{
          totalValue: 200 // Exceeds limit
        }]
      };

      const result = await h7Service.createDeclaration(data, 'user123');

      expect(result.success).toBe(false);
      expect(result.errors).toBeDefined();
    });

    test('should propagate unexpected errors from save operation', async () => {
      const data = {
        trackingNumber: 'TEST-ERROR',
        operationType: 'B2C',
        items: [{ totalValue: 50, netWeight: 0.5 }],
        sender: { address: { country: 'CN' } },
        carrier: { code: 'DHL' }
      };

      const mockDeclaration = {
        calculateDuties: jest.fn(),
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        save: jest.fn().mockRejectedValue(new Error('Database connection failed'))
      };

      H7Declaration.mockImplementation(() => mockDeclaration);

      await expect(
        h7Service.createDeclaration(data, 'user123')
      ).rejects.toThrow('Database connection failed');
    });
  });

  describe('submitToAEAT', () => {
    const aeatSubmitService = require('../../src/services/aeat/aeatSubmitService');
    const Tenant = require('../../src/models/Tenant');

    // Mock H7Declaration.findById and restore aeatSubmitService/Tenant mocks
    // (resetMocks: true in jest.config clears implementations between tests)
    beforeEach(() => {
      H7Declaration.findById = jest.fn();
      aeatSubmitService.submitH7.mockResolvedValue({
        success: true,
        mrn: '26ES12345678901234H7',
        channel: 'green',
        code: '0',
        estado: 'Aceptada',
        csv: 'CSV123TEST'
      });
      Tenant.findById.mockResolvedValue({ customsConfig: { country: 'ES' } });
    });

    test('should submit valid H7 declaration', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        _id: 'h7-123',
        reference: 'H7-2024-001',
        status: 'draft',
        totals: { customsValue: 50 },
        vatPrepaid: false,
        duties: { totalDue: 10.50 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      const result = await h7Service.submitToAEAT('h7-123', 'user123');

      expect(result.success).toBe(true);
      expect(result.data.mrn).toBeDefined();
      expect(mockDeclaration.status).toBe('released'); // Auto-release for low value
      expect(mockDeclaration.save).toHaveBeenCalled();
    });

    test('should auto-release low-value shipments', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        status: 'draft',
        totals: { customsValue: 15 }, // Below 22 EUR
        vatPrepaid: false,
        duties: { totalDue: 3.15 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      await h7Service.submitToAEAT('h7-123', 'user123');

      expect(mockDeclaration.status).toBe('released');
    });

    test('should auto-release IOSS prepaid shipments', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        status: 'draft',
        totals: { customsValue: 100 },
        vatPrepaid: true, // VAT already paid via IOSS
        duties: { totalDue: 0 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      await h7Service.submitToAEAT('h7-123', 'user123');

      expect(mockDeclaration.status).toBe('released');
    });

    test('guarda la liquidacion de la AEAT (A00, F00, B00) y el total a pagar incluye la tasa UHF', async () => {
      aeatSubmitService.submitH7.mockResolvedValue({
        success: true, mrn: '26ESH7A000072339R8', channel: 'green', code: 'A', estado: 'Aceptada', csv: 'CSV1',
        liquidacion: {
          moneda: 'EUR',
          tributos: [{ tipo: 'B00', importe: 3.57, base: 17 }, { tipo: 'A00', importe: 3, base: 1 }, { tipo: 'F00', importe: 2, base: null }],
          total: 8.57
        }
      });
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        status: 'draft', totals: { customsValue: 14 }, vatPrepaid: false,
        duties: { totalDue: 6.57, handlingFee: 0.5 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(), statusHistory: [], save: jest.fn().mockResolvedValue(true)
      };
      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      const result = await h7Service.submitToAEAT('h7-123', 'user123');

      expect(result.success).toBe(true);
      expect(mockDeclaration.duties.aeatTaxes).toEqual([
        { taxType: 'B00', amount: 3.57, base: 17 }, { taxType: 'A00', amount: 3, base: 1 }, { taxType: 'F00', amount: 2, base: null }
      ]);
      expect(mockDeclaration.duties.aeatTotal).toBe(8.57);
      expect(mockDeclaration.duties.totalDue).toBe(9.07); // 8.57 AEAT + 0.50 tasa de gestion
      expect(result.data.dutiesPayable).toBe(9.07);
    });

    test('sin liquidacion en la respuesta conserva el calculo de LUCI', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        status: 'draft', totals: { customsValue: 14 }, vatPrepaid: false, duties: { totalDue: 6.57 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(), statusHistory: [], save: jest.fn().mockResolvedValue(true)
      };
      H7Declaration.findById.mockResolvedValue(mockDeclaration);
      await h7Service.submitToAEAT('h7-123', 'user123');
      expect(mockDeclaration.duties.totalDue).toBe(6.57);
      expect(mockDeclaration.duties.aeatTaxes).toBeUndefined();
    });

    test('no envia a la AEAT si una partida no cumple sus reglas y dice cual y que falta', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        status: 'draft',
        totals: { customsValue: 20 },
        vatPrepaid: false,
        duties: { totalDue: 4 },
        items: [
          { description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' },
          { description: 'Funda', taricCode: '392690', commercialId: '', manufacturerRef: 'REF-2' }
        ],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn()
      };
      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      const result = await h7Service.submitToAEAT('h7-123', 'user123');

      expect(result.success).toBe(false);
      expect(result.errors.map(e => e.code)).toEqual(['H7_NC_8_CIFRAS', 'H7_FALTA_C127']);
      expect(result.errors.every(e => /^Partida 2:/.test(e.message))).toBe(true);
      expect(result.error).toMatch(/Partida 2/);
      expect(aeatSubmitService.submitH7).not.toHaveBeenCalled();
      expect(mockDeclaration.save).not.toHaveBeenCalled();
    });

    test('should not submit already submitted declaration', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        status: 'submitted'
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      await expect(
        h7Service.submitToAEAT('h7-123', 'user123')
      ).rejects.toThrow('No se puede enviar declaracion en estado submitted');
    });
  });

  describe('detectValueFraud', () => {
    beforeEach(() => {
      H7Declaration.countDocuments = jest.fn();
    });

    test('should flag suspiciously low values', async () => {
      const declaration = {
        items: [{
          description: 'Smartphone',
          taricCode: '8517120000',
          unitValue: 5, // Way too low
          netWeight: 0.2
        }],
        sender: { name: 'Test Seller' },
        recipient: { taxId: '12345678Z' }
      };

      H7Declaration.countDocuments.mockResolvedValue(0);

      const result = await h7Service.detectValueFraud(declaration);

      expect(result.flagged).toBe(true);
      expect(result.flags).toContainEqual(
        expect.objectContaining({
          type: 'LOW_VALUE',
          severity: 'medium'
        })
      );
    });

    test('should flag frequent sender near limit', async () => {
      const declaration = {
        items: [{ unitValue: 145 }],
        sender: { name: 'Frequent Seller' },
        recipient: { taxId: '12345678Z' }
      };

      // Mock 6 recent shipments near limit
      H7Declaration.countDocuments
        .mockResolvedValueOnce(6) // Sender history
        .mockResolvedValueOnce(0); // Recipient history

      const result = await h7Service.detectValueFraud(declaration);

      expect(result.flagged).toBe(true);
      expect(result.flags).toContainEqual(
        expect.objectContaining({
          type: 'FREQUENT_SENDER',
          severity: 'high'
        })
      );
    });

    test('should flag splitting (multiple shipments to same recipient)', async () => {
      const declaration = {
        items: [{ unitValue: 100 }],
        sender: { name: 'Test Seller' },
        recipient: { taxId: '12345678Z' }
      };

      H7Declaration.countDocuments
        .mockResolvedValueOnce(0) // Sender history
        .mockResolvedValueOnce(3); // Recipient has 3 shipments in 24h

      const result = await h7Service.detectValueFraud(declaration);

      expect(result.flagged).toBe(true);
      expect(result.flags).toContainEqual(
        expect.objectContaining({
          type: 'SPLITTING',
          severity: 'high'
        })
      );
    });

    test('should calculate risk score based on flags', async () => {
      const declaration = {
        items: [{ unitValue: 1, taricCode: '8517120000' }],
        sender: { name: 'Test' },
        recipient: { taxId: '12345678Z' }
      };

      H7Declaration.countDocuments.mockResolvedValue(0);

      const result = await h7Service.detectValueFraud(declaration);

      expect(result.riskScore).toBeGreaterThan(0);
      expect(result.riskScore).toBeLessThanOrEqual(100);
    });
  });

  describe('processBatch', () => {
    test('should process multiple declarations successfully', async () => {
      const declarations = [
        {
          trackingNumber: 'TRACK001',
          operationType: 'B2C',
          items: [{ totalValue: 50, netWeight: 0.5 }],
          sender: { address: { country: 'CN' } },
          carrier: { code: 'DHL' }
        },
        {
          trackingNumber: 'TRACK002',
          operationType: 'B2C',
          items: [{ totalValue: 30, netWeight: 0.3 }],
          sender: { address: { country: 'CN' } },
          carrier: { code: 'UPS' }
        }
      ];

      // Mock successful creation with proper reference for each
      let callCount = 0;
      H7Declaration.mockImplementation(() => {
        callCount++;
        return {
          reference: `H7-BATCH-00${callCount}`,
          calculateDuties: jest.fn(),
          items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
          validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
          save: jest.fn().mockResolvedValue(true)
        };
      });

      const result = await h7Service.processBatch(declarations, 'user123');

      expect(result).toMatchObject({
        batchId: expect.stringContaining('BATCH-'),
        total: 2,
        successful: 2,
        failed: 0
      });
      expect(result.declarations).toHaveLength(2);
      expect(result.declarations[0].status).toBe('created');
      expect(result.declarations[0].reference).toBe('H7-BATCH-001');
      expect(result.declarations[1].status).toBe('created');
      expect(result.declarations[1].reference).toBe('H7-BATCH-002');
    });

    test('should handle mix of successful and failed declarations', async () => {
      const declarations = [
        {
          trackingNumber: 'GOOD',
          items: [{ totalValue: 50, netWeight: 0.5 }],
          sender: { address: { country: 'CN' } },
          carrier: { code: 'DHL' }
        },
        {
          trackingNumber: 'BAD',
          items: [{ totalValue: 200, netWeight: 0.5 }], // Exceeds limit
          sender: { address: { country: 'CN' } },
          carrier: { code: 'DHL' }
        }
      ];

      // First declaration succeeds, second fails due to value limit
      H7Declaration.mockImplementation(() => ({
        reference: 'H7-BATCH-001',
        calculateDuties: jest.fn(),
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        save: jest.fn().mockResolvedValue(true)
      }));

      const result = await h7Service.processBatch(declarations, 'user123');

      expect(result.total).toBe(2);
      expect(result.successful).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.declarations[0].status).toBe('created');
      expect(result.declarations[1].status).toBe('failed');
    });

    test('should handle unexpected errors during batch processing', async () => {
      const declarations = [
        {
          trackingNumber: 'TRACK-OK',
          items: [{ totalValue: 50, netWeight: 0.5 }],
          sender: { address: { country: 'CN' } },
          carrier: { code: 'DHL' }
        },
        {
          trackingNumber: 'TRACK-ERROR',
          items: [{ totalValue: 30, netWeight: 0.3 }],
          sender: { address: { country: 'CN' } },
          carrier: { code: 'UPS' }
        }
      ];

      // First succeeds, second throws unexpected error
      let callCount = 0;
      H7Declaration.mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return {
            reference: 'H7-BATCH-OK',
            calculateDuties: jest.fn(),
            items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
            validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
            save: jest.fn().mockResolvedValue(true)
          };
        } else {
          return {
            calculateDuties: jest.fn(),
            items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
            validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
            save: jest.fn().mockRejectedValue(new Error('Unexpected database error'))
          };
        }
      });

      const result = await h7Service.processBatch(declarations, 'user123');

      expect(result.total).toBe(2);
      expect(result.successful).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.declarations[0].status).toBe('created');
      expect(result.declarations[1].status).toBe('error');
      expect(result.declarations[1].error).toContain('Unexpected database error');
    });
  });

  describe('parseCSVBatch', () => {
    test('should parse CSV data into H7 declarations', () => {
      const csvData = `tracking,carrier,sender_name,recipient_name,recipient_nif,description,taric,valor,peso
TRACK001,DHL,China Shop,Juan Perez,12345678Z,Phone case,3926909790,15,0.2
TRACK002,UPS,China Shop,Maria Lopez,87654321X,T-shirt,6109100000,25,0.3`;

      const declarations = h7Service.parseCSVBatch(csvData);

      expect(declarations).toHaveLength(2);
      expect(declarations[0].trackingNumber).toBe('TRACK001');
      expect(declarations[0].carrier.code).toBe('DHL');
      expect(declarations[0].items[0].totalValue).toBe(15);
      expect(declarations[1].trackingNumber).toBe('TRACK002');
    });

    test('lee los identificadores del producto (sku, ref_fabricante, ean)', () => {
      const csvData = `tracking,description,taric,valor,sku,ref_fabricante,ean
TRACK001,Libro,4901990000,12,SKU-1,EDT-77,9788420412146`;
      const [d] = h7Service.parseCSVBatch(csvData);
      expect(d.items[0]).toMatchObject({ commercialId: 'SKU-1', manufacturerRef: 'EDT-77', gtin: '9788420412146' });
    });

    test('descarta un EAN inválido en lugar de romper el alta', () => {
      const [d] = h7Service.parseCSVBatch(`tracking,taric,valor,sku,ref_fabricante,ean
T1,4901990000,12,S,R,12AB`);
      expect(d.items[0].gtin).toBeUndefined();
    });

    test('should handle CSV with missing optional fields', () => {
      const csvData = `tracking,valor
TRACK001,50
TRACK002,30`;

      const declarations = h7Service.parseCSVBatch(csvData);

      expect(declarations).toHaveLength(2);
      expect(declarations[0].trackingNumber).toBe('TRACK001');
      expect(declarations[0].items[0].totalValue).toBe(50);
    });

    test('should throw error for empty CSV', () => {
      expect(() => {
        h7Service.parseCSVBatch('');
      }).toThrow('CSV vacio o sin datos');
    });
  });

  describe('createFromExpedition', () => {
    test('should convert expedition to H7 declaration', async () => {
      const mockExpedition = {
        _id: 'exp123',
        reference: 'EXP-001',
        goods: [{
          description: 'Electronics',
          taricCode: '8517120000',
          quantity: 1,
          value: 80,
          weight: 0.5
        }],
        origin: { country: 'CN' },
        importer: {
          name: 'Spanish Customer',
          taxId: '12345678Z',
          address: 'Calle Test 1'
        },
        transport: { carrier: 'DHL' },
        totals: {
          grossWeight: 0.6,
          netWeight: 0.5,
          packages: 1
        }
      };

      Expedition.findById.mockResolvedValue(mockExpedition);

      const mockH7 = {
        calculateDuties: jest.fn(),
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.mockImplementation(() => mockH7);

      const result = await h7Service.createFromExpedition('exp123', 'user123');

      expect(Expedition.findById).toHaveBeenCalledWith('exp123');
      expect(result.success).toBe(true);
    });

    test('should reject expedition exceeding value limit', async () => {
      const mockExpedition = {
        goods: [{ value: 200 }]
      };

      Expedition.findById.mockResolvedValue(mockExpedition);

      const result = await h7Service.createFromExpedition('exp123', 'user123');

      expect(result.success).toBe(false);
      expect(result.error).toContain('excede limite H7');
    });

    test('should enforce tenant isolation when loading expedition', async () => {
      const User = require('../../src/models/User');

      const mockExpedition = {
        _id: 'exp123',
        tenantId: 'tenant-A',
        goods: [{ value: 50 }]
      };

      const mockUser = {
        tenantId: 'tenant-B' // Different tenant
      };

      Expedition.findById.mockResolvedValue(mockExpedition);
      User.findById = jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(mockUser)
        })
      });

      await expect(
        h7Service.createFromExpedition('exp123', 'user123')
      ).rejects.toThrow('Expediente no encontrado');
    });

    test('should allow expedition access when tenants match', async () => {
      const User = require('../../src/models/User');

      const mockExpedition = {
        _id: 'exp123',
        tenantId: 'tenant-A',
        reference: 'EXP-001',
        goods: [{ value: 50, description: 'Test', weight: 0.5 }],
        origin: { country: 'CN' },
        importer: { name: 'Test', taxId: '12345678Z' },
        transport: { carrier: 'DHL' },
        totals: { grossWeight: 0.6, netWeight: 0.5, packages: 1 }
      };

      const mockUser = {
        tenantId: 'tenant-A' // Same tenant
      };

      Expedition.findById.mockResolvedValue(mockExpedition);
      User.findById = jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(mockUser)
        })
      });

      const mockH7 = {
        calculateDuties: jest.fn(),
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        save: jest.fn().mockResolvedValue(true)
      };
      H7Declaration.mockImplementation(() => mockH7);

      const result = await h7Service.createFromExpedition('exp123', 'user123');
      expect(result.success).toBe(true);
    });

    test('should throw error when expedition does not exist', async () => {
      Expedition.findById.mockResolvedValue(null);

      await expect(
        h7Service.createFromExpedition('non-existent', 'user123')
      ).rejects.toThrow('Expediente no encontrado');
    });

    test('should allow expedition without tenantId (legacy)', async () => {
      const User = require('../../src/models/User');

      const mockExpedition = {
        _id: 'exp-legacy',
        // No tenantId (legacy expedition)
        reference: 'EXP-LEGACY',
        goods: [{ value: 50, description: 'Test', weight: 0.5 }],
        origin: { country: 'CN' },
        importer: { name: 'Test', taxId: '12345678Z' },
        transport: { carrier: 'DHL' },
        totals: { grossWeight: 0.6, netWeight: 0.5, packages: 1 }
      };

      Expedition.findById.mockResolvedValue(mockExpedition);

      const mockH7 = {
        calculateDuties: jest.fn(),
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        save: jest.fn().mockResolvedValue(true)
      };
      H7Declaration.mockImplementation(() => mockH7);

      const result = await h7Service.createFromExpedition('exp-legacy', 'user123');
      expect(result.success).toBe(true);
    });
  });

  describe('_loadOwnedH7 (via submitToAEAT)', () => {
    const aeatSubmitService = require('../../src/services/aeat/aeatSubmitService');
    const Tenant = require('../../src/models/Tenant');

    beforeEach(() => {
      H7Declaration.findById = jest.fn();
      aeatSubmitService.submitH7.mockResolvedValue({
        success: true,
        mrn: '26ES12345678901234H7',
        channel: 'green',
        code: '0',
        estado: 'Aceptada',
        csv: 'CSV123TEST'
      });
      Tenant.findById.mockResolvedValue({ customsConfig: { country: 'ES' } });
    });

    test('should enforce ownership check - reject declaration from different user', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        _id: 'h7-123',
        createdBy: 'user-A',
        status: 'draft'
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      await expect(
        h7Service.submitToAEAT('h7-123', 'user-B') // Different user
      ).rejects.toThrow('Declaracion no encontrada');
    });

    test('should allow access when user matches createdBy', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        _id: 'h7-123',
        reference: 'H7-2024-001',
        createdBy: 'user-A',
        status: 'draft',
        totals: { customsValue: 50 },
        vatPrepaid: false,
        duties: { totalDue: 10.50 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      const result = await h7Service.submitToAEAT('h7-123', 'user-A');
      expect(result.success).toBe(true);
    });

    test('should allow access when no userId provided (jobs)', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        _id: 'h7-123',
        reference: 'H7-2024-001',
        createdBy: 'user-A',
        status: 'draft',
        totals: { customsValue: 50 },
        vatPrepaid: false,
        duties: { totalDue: 10.50 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      const result = await h7Service.submitToAEAT('h7-123'); // No userId
      expect(result.success).toBe(true);
    });

    test('should allow access when declaration has no createdBy (legacy)', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        _id: 'h7-123',
        reference: 'H7-2024-001',
        // createdBy undefined (legacy document)
        status: 'draft',
        totals: { customsValue: 50 },
        vatPrepaid: false,
        duties: { totalDue: 10.50 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      const result = await h7Service.submitToAEAT('h7-123', 'any-user');
      expect(result.success).toBe(true);
    });

    test('should throw error when H7 declaration does not exist', async () => {
      H7Declaration.findById.mockResolvedValue(null);

      await expect(
        h7Service.submitToAEAT('non-existent', 'user123')
      ).rejects.toThrow('Declaracion no encontrada');
    });
  });

  describe('Additional edge cases', () => {
    test('checkH7Eligibility - should calculate value from totals.intrinsicValue when no items', () => {
      const data = {
        totals: { intrinsicValue: 80 },
        sender: { address: { country: 'CN' } }
      };

      const result = h7Service.checkH7Eligibility(data);

      expect(result.eligible).toBe(true);
      expect(result.calculatedValue).toBe(80);
    });

    test('calculateValues - should apply NL reduced VAT (9%)', () => {
      const data = {
        country: 'NL',
        items: [{
          taricCode: '0201100000', // Meat - reduced VAT in NL
          totalValue: 50,
          netWeight: 1
        }],
        carrier: { code: 'DHL' }
      };

      const result = h7Service.calculateValues(data);

      expect(result.duties.vat.rate).toBe(9);
    });

    test('calculateValues - should use standard VAT for NL when code not in reduced list', () => {
      const data = {
        country: 'NL',
        items: [{
          taricCode: '9999000000', // Generic - standard VAT
          totalValue: 50,
          netWeight: 1
        }],
        carrier: { code: 'DHL' }
      };

      const result = h7Service.calculateValues(data);

      expect(result.duties.vat.rate).toBe(21); // NL standard
    });

    test('createDeclaration - should reject when model validation fails', async () => {
      const data = {
        trackingNumber: 'TEST123',
        operationType: 'B2C',
        items: [{ totalValue: 50, netWeight: 0.5 }],
        sender: { address: { country: 'CN' } },
        carrier: { code: 'DHL' }
      };

      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        calculateDuties: jest.fn(),
        validateH7Eligibility: jest.fn().mockReturnValue({
          eligible: false,
          errors: [{ code: 'VALIDATION_ERROR', message: 'Missing required field' }]
        }),
        save: jest.fn()
      };

      H7Declaration.mockImplementation(() => mockDeclaration);

      const result = await h7Service.createDeclaration(data, 'user123');

      expect(result.success).toBe(false);
      expect(result.errors).toBeDefined();
      expect(mockDeclaration.save).not.toHaveBeenCalled();
    });

    test('submitToAEAT - should return errors when validation fails', async () => {
      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        _id: 'h7-123',
        status: 'draft',
        validateH7Eligibility: jest.fn().mockReturnValue({
          eligible: false,
          errors: [{ code: 'VALUE_EXCEEDED', message: 'Value too high' }]
        }),
        calculateDuties: jest.fn(),
        save: jest.fn()
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      const result = await h7Service.submitToAEAT('h7-123', 'user123');

      expect(result.success).toBe(false);
      expect(result.errors).toBeDefined();
      expect(mockDeclaration.save).not.toHaveBeenCalled();
    });

    test('submitToAEAT - un rechazo por NIF (1040) en PRE queda rechazado, sin MRN inventado', async () => {
      const aeatSubmitService = require('../../src/services/aeat/aeatSubmitService');
      const Tenant = require('../../src/models/Tenant');

      // Simulate AEAT PRE NIF validation error
      aeatSubmitService.submitH7.mockResolvedValue({
        success: false,
        error: 'Error 1040: NIF incorrecto',
        code: '1040'
      });

      const originalEnv = process.env.AEAT_ENVIRONMENT;
      process.env.AEAT_ENVIRONMENT = 'test'; // PRE mode

      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        _id: 'h7-123',
        reference: 'H7-2024-001',
        status: 'draft',
        totals: { customsValue: 50 },
        vatPrepaid: false,
        duties: { totalDue: 10.50 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);
      Tenant.findById.mockResolvedValue({ customsConfig: { country: 'ES' } });

      const result = await h7Service.submitToAEAT('h7-123', 'user123');

      expect(result.success).toBe(false);
      expect(result.error).toContain('1040');
      expect(mockDeclaration.mrn).toBeUndefined();
      expect(mockDeclaration.channel).toBeUndefined();
      expect(mockDeclaration.status).toBe('rejected');

      process.env.AEAT_ENVIRONMENT = originalEnv; // Restore
    });

    test('submitToAEAT - un rechazo por NIF (301) en PRE queda rechazado, sin MRN inventado', async () => {
      const aeatSubmitService = require('../../src/services/aeat/aeatSubmitService');
      const Tenant = require('../../src/models/Tenant');

      aeatSubmitService.submitH7.mockResolvedValue({
        success: false,
        error: 'Error 301: identificación incorrecta',
        code: '301'
      });

      const originalEnv = process.env.AEAT_ENVIRONMENT;
      process.env.AEAT_ENVIRONMENT = 'test';

      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        reference: 'H7-2024-002',
        status: 'draft',
        totals: { customsValue: 50 },
        vatPrepaid: false,
        duties: { totalDue: 10.50 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);
      Tenant.findById.mockResolvedValue({ customsConfig: { country: 'ES' } });

      const result = await h7Service.submitToAEAT('h7-123', 'user123');

      expect(result.success).toBe(false);
      expect(mockDeclaration.mrn).toBeUndefined();
      expect(mockDeclaration.status).toBe('rejected');
      expect(mockDeclaration.save).toHaveBeenCalled();

      process.env.AEAT_ENVIRONMENT = originalEnv;
    });

    test('submitToAEAT - PRE mode but non-NIF error should fail', async () => {
      const aeatSubmitService = require('../../src/services/aeat/aeatSubmitService');
      const Tenant = require('../../src/models/Tenant');

      aeatSubmitService.submitH7.mockResolvedValue({
        success: false,
        error: 'Error 4404: Valor incorrecto',
        code: '4404'
      });

      const originalEnv = process.env.AEAT_ENVIRONMENT;
      process.env.AEAT_ENVIRONMENT = 'test';

      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        status: 'draft',
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn()
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);
      Tenant.findById.mockResolvedValue({ customsConfig: { country: 'ES' } });

      const result = await h7Service.submitToAEAT('h7-123', 'user123');

      expect(result.success).toBe(false);
      expect(result.error).toContain('4404');
      // El rechazo se persiste (estado rechazada, motivo de la AEAT) para que se vea en pantalla.
      expect(mockDeclaration.status).toBe('rejected');
      expect(mockDeclaration.aeatResponse.message).toContain('4404');
      expect(mockDeclaration.mrn).toBeUndefined();

      process.env.AEAT_ENVIRONMENT = originalEnv;
    });

    test('mapCarrier - should return OTHER when carrierName is null/undefined', () => {
      const result1 = h7Service.mapCarrier(null);
      const result2 = h7Service.mapCarrier(undefined);
      const result3 = h7Service.mapCarrier('');

      expect(result1).toBe('OTHER');
      expect(result2).toBe('OTHER');
      expect(result3).toBe('OTHER');
    });

    test('mapCarrier - should map all known carriers case-insensitive', () => {
      expect(h7Service.mapCarrier('correos')).toBe('CORREOS');
      expect(h7Service.mapCarrier('dhl express')).toBe('DHL');
      expect(h7Service.mapCarrier('UPS Ground')).toBe('UPS');
      expect(h7Service.mapCarrier('fedex international')).toBe('FEDEX');
      expect(h7Service.mapCarrier('tnt overnight')).toBe('TNT');
      expect(h7Service.mapCarrier('gls spain')).toBe('GLS');
      expect(h7Service.mapCarrier('seur 24h')).toBe('SEUR');
      expect(h7Service.mapCarrier('mrw urgente')).toBe('MRW');
      expect(h7Service.mapCarrier('amazon logistics')).toBe('AMAZON');
      expect(h7Service.mapCarrier('unknown carrier')).toBe('OTHER');
    });

    test('no existe un generador de MRN: el MRN solo lo da la AEAT', () => {
      expect(h7Service.generateMRN).toBeUndefined();
    });

    test('getStats - should delegate to H7Declaration model', async () => {
      H7Declaration.getStats = jest.fn().mockResolvedValue({
        total: 100,
        submitted: 80,
        released: 70
      });

      const filters = { startDate: '2024-01-01', endDate: '2024-12-31' };
      const stats = await h7Service.getStats(filters);

      expect(H7Declaration.getStats).toHaveBeenCalledWith(filters);
      expect(stats.total).toBe(100);
    });

    test('submitToAEAT - should use CustomsServiceFactory for non-ES tenant', async () => {
      const { CustomsServiceFactory } = require('../../src/services/customs');
      const Tenant = require('../../src/models/Tenant');

      const mockTenant = {
        _id: 'tenant-NL',
        customsConfig: { country: 'NL' }
      };

      const mockCustomsService = {
        submitDeclaration: jest.fn().mockResolvedValue({
          success: true,
          mrn: '26NL98765432109876H7',
          channel: 'green',
          code: '0'
        })
      };

      Tenant.findById.mockResolvedValue(mockTenant);
      CustomsServiceFactory.getServiceForTenant.mockReturnValue(mockCustomsService);

      const mockDeclaration = {
        sender: { address: { country: 'CN', city: 'Shenzhen' } },
        recipient: { name: 'Ana', taxId: '12345678Z' },
        _id: 'h7-nl-001',
        reference: 'H7-NL-2024-001',
        tenantId: 'tenant-NL',
        status: 'draft',
        totals: { customsValue: 50 },
        vatPrepaid: false,
        duties: { totalDue: 10.50 },
        items: [{ description: 'Libro', taricCode: '4901990000', commercialId: 'SKU-1', manufacturerRef: 'REF-1' }],
        validateH7Eligibility: jest.fn().mockReturnValue({ eligible: true }),
        calculateDuties: jest.fn(),
        statusHistory: [],
        save: jest.fn().mockResolvedValue(true)
      };

      H7Declaration.findById.mockResolvedValue(mockDeclaration);

      const result = await h7Service.submitToAEAT('h7-nl-001', 'user-nl');

      expect(CustomsServiceFactory.getServiceForTenant).toHaveBeenCalledWith(mockTenant);
      expect(mockCustomsService.submitDeclaration).toHaveBeenCalledWith(mockDeclaration, 'H7');
      expect(result.success).toBe(true);
      expect(result.data.mrn).toBe('26NL98765432109876H7');
    });
  });
});
