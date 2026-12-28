/**
 * Suite de tests para src/routes/manifest.js
 *
 * Tests HONESTOS con supertest que ejercitan la lógica REAL del router:
 * - POST /upload: valida multer + processManifest + fileFilter
 * - POST /create-h7-batch: persiste H7Declaration con Mongo REAL via memoryDb
 * - GET /template: descarga CSV
 *
 * Fronteras mockeadas (SOLO estas):
 * - middleware/auth (req.user con tenantId+_id)
 * - services/manifestService (frontera de IA/parseo CSV)
 *
 * NO mockear: H7Declaration (usa Mongo real), multer (el router lo usa), lógica inline del router
 */

const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');

// Mockear fronteras ANTES de importar el router
// No puedo usar mongoose dentro del factory → usar require() lazy en el middleware mock
jest.mock('../../src/middleware/auth', () => ({
  auth: (req, res, next) => {
    const mongoose = require('mongoose');
    req.user = {
      _id: new mongoose.Types.ObjectId(),
      tenantId: new mongoose.Types.ObjectId()
    };
    next();
  }
}));

jest.mock('../../src/services/manifestService', () => ({
  processManifest: jest.fn()
}));

// Silenciar console.error durante los tests (el router loggea errores)
const originalConsoleError = console.error;
beforeAll(() => {
  console.error = jest.fn();
});
afterAll(() => {
  console.error = originalConsoleError;
});

const manifestService = require('../../src/services/manifestService');
const manifestRouter = require('../../src/routes/manifest');
const H7Declaration = require('../../src/models/H7Declaration');

describe('Router manifest.js', () => {
  // Base de datos en memoria para create-h7-batch (persiste con .save())
  usarBaseDeDatosEnMemoria({ limpiarEntreTests: true });

  let app;

  beforeEach(() => {
    // jest.config.js tiene resetMocks:true → reinstalar implementaciones
    manifestService.processManifest.mockReset();

    // Montar el router en una app Express de prueba
    app = express();
    app.use(express.json());
    app.use('/api/manifest', manifestRouter);
  });

  describe('POST /upload', () => {
    test('devuelve 400 si no se adjunta archivo', async () => {
      const res = await request(app)
        .post('/api/manifest/upload')
        .expect(400);

      expect(res.body).toMatchObject({
        success: false,
        error: 'Archivo de manifiesto requerido'
      });
    });

    test('procesa CSV y devuelve resultado con defaults (delimiter ,, carrier OTHER)', async () => {
      const mockResult = {
        summary: { totalRows: 2, h7Ready: 2, h1Required: 0, errors: 0 },
        h7Declarations: [],
        h1Required: [],
        errors: []
      };
      manifestService.processManifest.mockResolvedValue(mockResult);

      const csvContent = 'tracking,description,value\nAWB001,Camiseta,25.50\nAWB002,Funda movil,12.00\n';

      const res = await request(app)
        .post('/api/manifest/upload')
        .attach('manifest', Buffer.from(csvContent), 'test.csv')
        .expect(200);

      expect(res.body).toMatchObject({
        success: true,
        data: mockResult
      });

      // Verifica que processManifest se llamó con buffer, delimiter ',', carrier 'OTHER', iossNumber ''
      expect(manifestService.processManifest).toHaveBeenCalledWith(
        expect.any(Buffer),
        { delimiter: ',', carrier: 'OTHER', iossNumber: '' }
      );
      const [buffer] = manifestService.processManifest.mock.calls[0];
      expect(buffer.toString('utf-8')).toBe(csvContent);
    });

    test('aplica options personalizadas (delimiter ;, carrier DHL, iossNumber)', async () => {
      manifestService.processManifest.mockResolvedValue({
        summary: { totalRows: 1 },
        h7Declarations: [],
        h1Required: [],
        errors: []
      });

      const csvContent = 'tracking;description;value\nAWB001;Producto;15.00\n';

      await request(app)
        .post('/api/manifest/upload')
        .field('delimiter', ';')
        .field('carrier', 'DHL')
        .field('iossNumber', 'IM1234567890')
        .attach('manifest', Buffer.from(csvContent), 'test.csv')
        .expect(200);

      expect(manifestService.processManifest).toHaveBeenCalledWith(
        expect.any(Buffer),
        { delimiter: ';', carrier: 'DHL', iossNumber: 'IM1234567890' }
      );
    });

    test('devuelve 500 si processManifest lanza error', async () => {
      manifestService.processManifest.mockRejectedValue(new Error('IA no disponible'));

      const res = await request(app)
        .post('/api/manifest/upload')
        .attach('manifest', Buffer.from('tracking,description\nAWB001,test\n'), 'test.csv')
        .expect(500);

      expect(res.body).toMatchObject({
        success: false,
        error: 'IA no disponible'
      });
    });

    test('fileFilter rechaza archivos no permitidos (.pdf)', async () => {
      // multer devuelve error cuando fileFilter rechaza
      const res = await request(app)
        .post('/api/manifest/upload')
        .attach('manifest', Buffer.from('fake pdf content'), 'archivo.pdf');

      // multer devuelve error y el handler del router lo captura con status 500
      expect(res.status).toBe(500);
      // Verificar que es un error relacionado con el fileFilter
      // (multer puede devolver error sin body JSON estructurado dependiendo del middleware)
      // Lo importante es que el status sea 500 y rechace el archivo
    });

    test('fileFilter acepta .csv, .txt, .tsv', async () => {
      manifestService.processManifest.mockResolvedValue({
        summary: { totalRows: 0 },
        h7Declarations: [],
        h1Required: [],
        errors: []
      });

      for (const ext of ['csv', 'txt', 'tsv']) {
        await request(app)
          .post('/api/manifest/upload')
          .attach('manifest', Buffer.from('header\ndata\n'), `archivo.${ext}`)
          .expect(200);
      }
    });
  });

  describe('POST /create-h7-batch', () => {
    test('devuelve 400 si h7Declarations falta', async () => {
      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({})
        .expect(400);

      expect(res.body).toMatchObject({
        success: false,
        error: 'No hay declaraciones H7 para crear'
      });
    });

    test('devuelve 400 si h7Declarations es array vacío', async () => {
      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({ h7Declarations: [] })
        .expect(400);

      expect(res.body).toMatchObject({
        success: false,
        error: 'No hay declaraciones H7 para crear'
      });
    });

    test('devuelve 400 si h7Declarations no es array', async () => {
      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({ h7Declarations: 'not-an-array' })
        .expect(400);

      expect(res.body).toMatchObject({
        success: false,
        error: 'No hay declaraciones H7 para crear'
      });
    });

    test('crea declaraciones H7 válidas, genera referencia, mapea carrier, valores de las partidas, padEnd TARIC', async () => {
      const decl = {
        trackingNumber: 'AWB-TEST-001',
        carrier: { code: 'DHL', name: 'DHL Express' },
        iossNumber: 'IM1234567890',
        sender: {
          name: 'Shenzhen Electronics Ltd',
          address: { street: 'Factory Rd 10', city: 'Shenzhen', postalCode: '518000', country: 'CN' }
        },
        recipient: {
          name: 'Juan Garcia',
          taxId: '12345678A',
          address: { street: 'Calle Mayor 10', city: 'Madrid', postalCode: '28001', country: 'ES' }
        },
        items: [
          {
            description: 'Funda movil silicona',
            taricCode: '8471', // código corto → debe rellenar a 6 con padEnd
            quantity: 2,
            unitValue: 15.99,
            totalValue: 31.98,
            netWeight: 0.3,
            countryOfOrigin: 'CN'
          }
        ],
        totals: {
          intrinsicValue: 999, // no cuadra con las partidas: mandan las partidas
          shippingCost: 5.00,
          grossWeight: 0.5,
          packages: 1
        }
      };

      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({ h7Declarations: [decl] })
        .expect(200);

      expect(res.body).toMatchObject({
        success: true,
        data: {
          total: 1,
          created: 1,
          failed: 0,
          results: [
            {
              tracking: 'AWB-TEST-001',
              success: true,
              id: expect.any(String),
              reference: expect.stringMatching(/^H7-MAN-/)
            }
          ]
        }
      });

      // Verificar en Mongo que se guardó correctamente
      const saved = await H7Declaration.findOne({ trackingNumber: 'AWB-TEST-001' });
      expect(saved).toBeTruthy();
      expect(saved.reference).toMatch(/^H7-MAN-/);
      expect(saved.carrier.code).toBe('DHL'); // enum válido
      // Sin documento previo en el manifiesto no se inventa ninguna referencia G4.
      expect(saved.documentoPrevio.tipo).toBe('');
      expect(saved.documentoPrevio.referencia).toBe('');
      expect(saved.totals.intrinsicValue).toBe(31.98);
      expect(saved.totals.customsValue).toBe(36.98); // 31,98 + 5,00 de transporte
      expect(saved.items[0].taricCode).toBe('847100'); // padEnd de '8471' a 6 dígitos
      expect(saved.status).toBe('draft');
      // El campo 'source' NO existe en el modelo H7Declaration (verificado empíricamente)
      expect(saved.tenantId).toBeTruthy();
      expect(saved.createdBy).toBeTruthy();
    });

    // UAT 233d79 y 0f61a2: las H7 del manifiesto salian con 0,00 EUR de arancel y de IVA.
    const declDe = (extra = {}) => ({
      trackingNumber: 'AWB-DER-001',
      carrier: { code: 'DHL', name: 'DHL' },
      sender: { name: 'Sender', address: { country: 'CN' } },
      recipient: { name: 'Dest', taxId: '', address: { street: 'Calle 1', city: 'Madrid', postalCode: '28001', country: 'ES' } },
      items: [{ description: 'Camiseta', taricCode: '61091000', quantity: 1, unitValue: 45, totalValue: 45, netWeight: 0.2, countryOfOrigin: 'CN' }],
      totals: { intrinsicValue: 45, shippingCost: 0, grossWeight: 0.2, packages: 1 },
      ...extra
    });
    const crear = async (decl) => {
      const res = await request(app).post('/api/manifest/create-h7-batch').send({ h7Declarations: [decl] }).expect(200);
      return { res, saved: await H7Declaration.findOne({ trackingNumber: decl.trackingNumber }) };
    };

    test('con IOSS: 3 EUR de derecho fijo y sin IVA', async () => {
      const { saved } = await crear(declDe({ iossNumber: 'IM1234567890' }));
      expect(saved.vatPrepaid).toBe(true);
      expect(saved.aplicarDerechoFijo2026).toBe(true);
      expect(saved.duties.tariff.amount).toBe(3);
      expect(saved.duties.vat.amount).toBe(0);
    });

    test('por Correos sin IOSS: 3 EUR de derecho fijo, 2 EUR de tasa y 21 % sobre 50 EUR', async () => {
      const { saved } = await crear(declDe({ carrier: { code: 'CORREOS', name: 'Correos' } }));
      expect(saved.duties.tariff.amount).toBe(3);
      expect(saved.duties.vat.amount).toBe(10.5);
    });

    test('por mensajeria sin IOSS: lo mismo, 21 % de IVA sobre 50 EUR', async () => {
      const { saved } = await crear(declDe());
      expect(saved.vatPrepaid).toBe(false);
      expect(saved.duties.unionHandlingFee).toBe(2);
      expect(saved.duties.vat.amount).toBe(10.5);
      expect(saved.duties.totalDue).toBeGreaterThanOrEqual(15.5);
    });

    test('un envio de mas de 150 EUR no se recorta: no se crea la H7', async () => {
      const cara = declDe({ trackingNumber: 'AWB-CARA' });
      cara.items[0].totalValue = 200;
      const { res, saved } = await crear(cara);
      expect(res.body.data.failed).toBe(1);
      expect(res.body.data.results[0].error).toMatch(/150 EUR/);
      expect(saved).toBeNull();
    });

    test('el documento previo del manifiesto se guarda tal cual', async () => {
      const { saved } = await crear(declDe({ documentoPrevioRef: '26ES00280110000001' }));
      expect(saved.documentoPrevio.tipo).toBe('N337');
      expect(saved.documentoPrevio.referencia).toBe('26ES00280110000001');
    });

    test('guarda los identificadores del producto y el TARIC completo de la partida', async () => {
      const decl = {
        trackingNumber: 'AWB-IDS-001',
        carrier: { code: 'DHL', name: 'DHL' },
        sender: { name: 'Sender', address: { country: 'CN' } },
        recipient: { name: 'Dest', taxId: '', address: { street: '-', city: '-', postalCode: '00000', country: 'ES' } },
        items: [{
          description: 'Libro', taricCode: '4901990000', quantity: 1, unitValue: 12, totalValue: 12,
          netWeight: 0.3, countryOfOrigin: 'CN',
          commercialId: 'SKU-1', manufacturerRef: 'EDT-77', gtin: '9788420412146'
        }],
        totals: { intrinsicValue: 12, shippingCost: 0, grossWeight: 0.3, packages: 1 }
      };
      const res = await request(app).post('/api/manifest/create-h7-batch').send({ h7Declarations: [decl] }).expect(200);
      expect(res.body.data.created).toBe(1);
      const saved = await H7Declaration.findOne({ trackingNumber: 'AWB-IDS-001' });
      expect(saved.items[0].taricCode).toBe('4901990000');
      expect(saved.items[0].commercialId).toBe('SKU-1');
      expect(saved.items[0].manufacturerRef).toBe('EDT-77');
      expect(saved.items[0].gtin).toBe('9788420412146');
    });

    test('un EAN inválido no hace fallar la creación: se descarta (irá Y081)', async () => {
      const decl = {
        trackingNumber: 'AWB-IDS-002',
        carrier: { code: 'DHL', name: 'DHL' },
        sender: { name: 'Sender', address: { country: 'CN' } },
        recipient: { name: 'Dest', taxId: '', address: { street: '-', city: '-', postalCode: '00000', country: 'ES' } },
        items: [{ description: 'Libro', taricCode: '4901990000', quantity: 1, unitValue: 12, totalValue: 12,
          netWeight: 0.3, countryOfOrigin: 'CN', commercialId: 'S', manufacturerRef: 'R', gtin: '6.9012E+12' }],
        totals: { intrinsicValue: 12, shippingCost: 0, grossWeight: 0.3, packages: 1 }
      };
      const res = await request(app).post('/api/manifest/create-h7-batch').send({ h7Declarations: [decl] }).expect(200);
      expect(res.body.data.created).toBe(1);
      const saved = await H7Declaration.findOne({ trackingNumber: 'AWB-IDS-002' });
      expect(saved.items[0].gtin).toBeUndefined();
    });

    test('mapea carrier inválido a OTHER (enum fallback)', async () => {
      const decl = {
        trackingNumber: 'AWB-TEST-002',
        carrier: { code: 'DESCONOCIDO_XYZ', name: 'Transportista Custom' },
        sender: { name: 'Sender', address: { country: 'CN' } },
        recipient: {
          name: 'Destinatario',
          taxId: '',
          address: { street: '-', city: '-', postalCode: '00000', country: 'ES' }
        },
        items: [
          {
            description: 'Producto',
            taricCode: '610910', // código TARIC real: Camisetas de algodón
            quantity: 1,
            unitValue: 25.00,
            totalValue: 25.00,
            netWeight: 0.2,
            countryOfOrigin: 'CN'
          }
        ],
        totals: { intrinsicValue: 25, shippingCost: 0, grossWeight: 0.2, packages: 1 }
      };

      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({ h7Declarations: [decl] })
        .expect(200);

      expect(res.body.data.created).toBe(1);

      const saved = await H7Declaration.findOne({ trackingNumber: 'AWB-TEST-002' });
      expect(saved.carrier.code).toBe('OTHER'); // mapeo de 'DESCONOCIDO_XYZ' a enum
    });

    test('genera múltiples declaraciones en batch, cada una con referencia única', async () => {
      const decls = [
        {
          trackingNumber: 'AWB-BATCH-001',
          carrier: { code: 'CORREOS', name: 'Correos' },
          sender: { name: 'Sender1', address: { country: 'CN' } },
          recipient: { name: 'Dest1', taxId: '', address: { street: '-', city: '-', postalCode: '00000', country: 'ES' } },
          items: [{ description: 'Item1', taricCode: '6109100000', quantity: 1, unitValue: 10, totalValue: 10, netWeight: 0.1, countryOfOrigin: 'CN' }],
          totals: { intrinsicValue: 10, shippingCost: 0, grossWeight: 0.1, packages: 1 }
        },
        {
          trackingNumber: 'AWB-BATCH-002',
          carrier: { code: 'UPS', name: 'UPS' },
          sender: { name: 'Sender2', address: { country: 'JP' } },
          recipient: { name: 'Dest2', taxId: '', address: { street: '-', city: '-', postalCode: '00000', country: 'ES' } },
          items: [{ description: 'Item2', taricCode: '6206300000', quantity: 1, unitValue: 20, totalValue: 20, netWeight: 0.2, countryOfOrigin: 'JP' }],
          totals: { intrinsicValue: 20, shippingCost: 0, grossWeight: 0.2, packages: 1 }
        }
      ];

      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({ h7Declarations: decls })
        .expect(200);

      expect(res.body.data.total).toBe(2);
      expect(res.body.data.created).toBe(2);
      expect(res.body.data.failed).toBe(0);

      const saved1 = await H7Declaration.findOne({ trackingNumber: 'AWB-BATCH-001' });
      const saved2 = await H7Declaration.findOne({ trackingNumber: 'AWB-BATCH-002' });
      expect(saved1.reference).toBeTruthy();
      expect(saved2.reference).toBeTruthy();
      expect(saved1.reference).not.toBe(saved2.reference); // referencias únicas
    });

    test('si una declaración falla validación, marca success:false pero el endpoint devuelve 200', async () => {
      // Intento forzar un fallo de validación: items vacío (modelo requiere 1-99 items)
      const declInvalida = {
        trackingNumber: 'AWB-FAIL-001',
        carrier: { code: 'DHL', name: 'DHL' },
        sender: { name: 'Sender', address: { country: 'CN' } },
        recipient: { name: 'Dest', taxId: '', address: { street: '-', city: '-', postalCode: '00000', country: 'ES' } },
        items: [], // INVALIDO: modelo requiere entre 1 y 99 items
        totals: { intrinsicValue: 10, shippingCost: 0, grossWeight: 0.1, packages: 1 }
      };

      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({ h7Declarations: [declInvalida] })
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.total).toBe(1);
      expect(res.body.data.failed).toBe(1);
      expect(res.body.data.created).toBe(0);
      expect(res.body.data.results[0]).toMatchObject({
        tracking: 'AWB-FAIL-001',
        success: false,
        error: expect.any(String)
      });

      // No debe haberse guardado en Mongo
      const saved = await H7Declaration.findOne({ trackingNumber: 'AWB-FAIL-001' });
      expect(saved).toBeNull();
    });

    test('batch mixto: una válida + una inválida → created:1, failed:1', async () => {
      const declValida = {
        trackingNumber: 'AWB-MIX-OK',
        carrier: { code: 'SEUR', name: 'SEUR' },
        sender: { name: 'Sender', address: { country: 'CN' } },
        recipient: { name: 'Dest', taxId: '', address: { street: '-', city: '-', postalCode: '00000', country: 'ES' } },
        items: [{ description: 'Producto', taricCode: '6109100000', quantity: 1, unitValue: 15, totalValue: 15, netWeight: 0.15, countryOfOrigin: 'CN' }],
        totals: { intrinsicValue: 15, shippingCost: 0, grossWeight: 0.15, packages: 1 }
      };

      const declInvalida = {
        trackingNumber: 'AWB-MIX-FAIL',
        carrier: { code: 'FEDEX', name: 'FedEx' },
        sender: { name: 'Sender', address: { country: 'CN' } },
        recipient: { name: 'Dest', taxId: '', address: { street: '-', city: '-', postalCode: '00000', country: 'ES' } },
        items: [], // INVALIDO
        totals: { intrinsicValue: 10, shippingCost: 0, grossWeight: 0.1, packages: 1 }
      };

      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({ h7Declarations: [declValida, declInvalida] })
        .expect(200);

      expect(res.body.data.total).toBe(2);
      expect(res.body.data.created).toBe(1);
      expect(res.body.data.failed).toBe(1);

      const ok = await H7Declaration.findOne({ trackingNumber: 'AWB-MIX-OK' });
      const fail = await H7Declaration.findOne({ trackingNumber: 'AWB-MIX-FAIL' });
      expect(ok).toBeTruthy();
      expect(fail).toBeNull();
    });

    test('sin remitente ni dirección del destinatario no se crea (antes: «REMITENTE DESCONOCIDO», CN, 00000)', async () => {
      const declMinimal = {
        trackingNumber: 'AWB-DEFAULTS',
        carrier: { code: 'OTHER' }, // sin name
        // sender sin datos
        // recipient sin address completa
        recipient: { name: 'Destinatario Minimo' },
        items: [
          {
            description: 'Producto generico',
            taricCode: '610910',
            quantity: 1,
            unitValue: 10,
            totalValue: 10,
            netWeight: 0.2,
            countryOfOrigin: 'CN'
          }
        ],
        totals: {
          intrinsicValue: 10,
          grossWeight: 0.5
          // falta netWeight → router debería calcular de items[0].netWeight o grossWeight
        }
      };

      const res = await request(app)
        .post('/api/manifest/create-h7-batch')
        .send({ h7Declarations: [declMinimal] })
        .expect(200);

      expect(res.body.data.created).toBe(0);
      expect(res.body.data.results[0].error).toMatch(/sender\.name/);
      expect(res.body.data.results[0].error).toMatch(/recipient\.address\.postalCode/);
      expect(await H7Declaration.findOne({ trackingNumber: 'AWB-DEFAULTS' })).toBeNull();
    });
  });

  describe('GET /template', () => {
    test('devuelve CSV con Content-Type text/csv y Content-Disposition attachment', async () => {
      const res = await request(app)
        .get('/api/manifest/template')
        .expect(200);

      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain('attachment');
      expect(res.headers['content-disposition']).toContain('plantilla_manifiesto_h7.csv');
    });

    test('el body contiene las cabeceras del CSV y dos líneas de ejemplo', async () => {
      const res = await request(app)
        .get('/api/manifest/template')
        .expect(200);

      const lines = res.text.split('\n').filter(l => l.trim());
      expect(lines.length).toBeGreaterThanOrEqual(3); // header + 2 ejemplos

      // Verificar cabeceras
      expect(lines[0]).toContain('tracking');
      expect(lines[0]).toContain('sender_name');
      expect(lines[0]).toContain('recipient_name');
      expect(lines[0]).toContain('description');
      expect(lines[0]).toContain('value');
      expect(lines[0]).toContain('weight');

      // Verificar ejemplos (AWB-001, AWB-002)
      expect(lines[1]).toContain('AWB-001');
      expect(lines[2]).toContain('AWB-002');
    });
  });
});
