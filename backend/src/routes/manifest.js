const express = require('express');
const router = express.Router();
const multer = require('multer');
const manifestService = require('../services/manifestService');
const { normalizarGtin } = require('../services/aeat/h7Identificadores');
const h7Service = require('../services/h7Service');
const { auth } = require('../middleware/auth');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB max
  fileFilter: (req, file, cb) => {
    const allowed = ['.csv', '.txt', '.tsv'];
    const ext = file.originalname.toLowerCase().slice(file.originalname.lastIndexOf('.'));
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Solo se aceptan archivos CSV/TXT/TSV'));
  }
});

const TRANSPORTISTAS = ['CORREOS', 'DHL', 'UPS', 'FEDEX', 'TNT', 'GLS', 'SEUR', 'MRW', 'AMAZON', 'OTHER'];

/**
 * Datos de alta de una H7 a partir de una linea del manifiesto. No se inventa
 * nada: lo que falta queda vacio (o hace fallar la validacion del modelo). El
 * documento previo (G4) solo se guarda si el manifiesto lo trae: antes se
 * generaba una referencia «G4-…» que no existe en la aduana.
 */
function datosH7DelManifiesto(decl, user) {
  const codigo = TRANSPORTISTAS.includes(decl.carrier?.code) ? decl.carrier.code : 'OTHER';
  const items = (decl.items || []).map(item => ({
    description: item.description,
    // Hasta 10 cifras: recortar a 6 dejaba el H7 sin el codigo NC de 8 que exige la AEAT.
    taricCode: String(item.taricCode || '').replace(/\D/g, '').padEnd(6, '0').substring(0, 10),
    commercialId: item.commercialId || undefined,
    manufacturerRef: item.manufacturerRef || undefined,
    gtin: normalizarGtin(item.gtin),
    quantity: parseInt(item.quantity) || 1,
    unitValue: parseFloat(item.unitValue) || 0,
    totalValue: parseFloat(item.totalValue) || parseFloat(item.unitValue) || 0,
    netWeight: parseFloat(item.netWeight) || parseFloat(decl.totals?.grossWeight) || undefined,
    countryOfOrigin: item.countryOfOrigin
  }));
  const previo = String(decl.documentoPrevioRef || '').trim();
  return {
    reference: `H7-MAN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
    trackingNumber: decl.trackingNumber,
    carrier: { code: codigo, name: decl.carrier?.name || codigo },
    iossNumber: decl.iossNumber || undefined,
    invoiceRef: String(decl.invoiceRef || '').trim() || undefined,
    documentoPrevio: previo ? { tipo: 'N337', referencia: previo } : undefined,
    garantiaGRN: decl.garantiaGRN || '',
    sender: { name: decl.sender?.name, address: { ...decl.sender?.address } },
    recipient: { name: decl.recipient?.name, taxId: decl.recipient?.taxId || '', email: decl.recipient?.email || undefined, phone: decl.recipient?.phone || undefined, address: { ...decl.recipient?.address } },
    items,
    totals: {
      shippingCost: decl.totals?.shippingCost || 0,
      grossWeight: parseFloat(decl.totals?.grossWeight) || undefined,
      packages: decl.totals?.packages || 1
    },
    tenantId: user?.tenantId
  };
}

router.use(auth);

/**
 * @openapi
 * /api/manifest/upload:
 *   post:
 *     tags: [h7]
 *     summary: Subir CSV de manifiesto (e-commerce) y clasificar con IA
 *     requestBody:
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               manifest: { type: string, format: binary }
 *               delimiter: { type: string }
 *               carrier: { type: string }
 *               iossNumber: { type: string }
 *     responses:
 *       200:
 *         description: Resultados de clasificación IA por fila
 *
 * /api/manifest/create-h7-batch:
 *   post:
 *     tags: [h7]
 *     summary: Crear declaraciones H7 en batch a partir de resultados clasificados
 *
 * /api/manifest/template:
 *   get:
 *     tags: [h7]
 *     summary: Descargar plantilla CSV de manifiesto
 */
// POST /api/manifest/upload - Upload and process manifest
router.post('/upload', upload.single('manifest'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'Archivo de manifiesto requerido' });
    }

    const options = {
      delimiter: req.body.delimiter || ',',
      carrier: req.body.carrier || 'OTHER',
      iossNumber: req.body.iossNumber || ''
    };

    const result = await manifestService.processManifest(req.file.buffer, options);

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    console.error('Manifest upload error:', error);
    res.status(500).json({ success: false, error: error.message || 'Error procesando manifiesto' });
  }
});

// POST /api/manifest/create-h7-batch - Create H7 declarations from processed manifest
router.post('/create-h7-batch', async (req, res) => {
  try {
    const { h7Declarations } = req.body;

    if (!h7Declarations || !Array.isArray(h7Declarations) || h7Declarations.length === 0) {
      return res.status(400).json({ success: false, error: 'No hay declaraciones H7 para crear' });
    }

    const results = [];
    for (const decl of h7Declarations) {
      try {
        // Mismo camino que el alta individual: comprueba que el envio puede ir por
        // H7 y calcula arancel (derecho fijo del Reg. 2026/382) e IVA. Guardar el
        // modelo directamente dejaba las H7 del manifiesto con 0,00 EUR (UAT 233d79).
        const creada = await h7Service.createDeclaration(datosH7DelManifiesto(decl, req.user), req.user?._id);
        results.push(creada.success
          ? { tracking: decl.trackingNumber, success: true, id: creada.data._id, reference: creada.data.reference }
          : { tracking: decl.trackingNumber, success: false, error: (creada.errors || []).map(e => e.message).join('; ') });
      } catch (error) {
        results.push({ tracking: decl?.trackingNumber, success: false, error: error.message });
      }
    }

    res.json({
      success: true,
      data: {
        total: h7Declarations.length,
        created: results.filter(r => r.success).length,
        failed: results.filter(r => !r.success).length,
        results
      }
    });
  } catch (error) {
    console.error('Batch H7 creation error:', error);
    res.status(500).json({ success: false, error: 'Error creando declaraciones H7' });
  }
});

// GET /api/manifest/template - Download CSV template
router.get('/template', (req, res) => {
  // sku (C127) y ref_fabricante (C128) son obligatorios para presentar el H7; ean (C129) es opcional.
  const template = 'tracking,sender_name,sender_country,sender_city,recipient_name,recipient_id,recipient_address,recipient_city,recipient_postal,recipient_email,recipient_phone,description,quantity,value,weight,sku,ref_fabricante,ean,factura,documento_previo\n';
  const example = 'AWB-001,Shenzhen Electronics Ltd,CN,Shenzhen,Juan Garcia,12345678A,Calle Mayor 10,Madrid,28001,,,Funda movil silicona,2,15.99,0.3,SZ-CASE-001,FM-SIL-22,6901234567892,INV-1001,\n';
  const example2 = 'AWB-002,Tokyo Fashion Co,JP,Tokyo,Maria Lopez,,Av Diagonal 100,Barcelona,08001,maria@example.com,,Camiseta algodon estampada,1,29.99,0.2,TF-TEE-778,TK-2026-T1,,INV-2002,\n';

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="plantilla_manifiesto_h7.csv"');
  res.send(template + example + example2);
});

module.exports = router;
