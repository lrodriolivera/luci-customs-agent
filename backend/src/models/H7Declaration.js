/**
 * H7Declaration Model
 * Declaracion simplificada H7 para envios de bajo valor (e-commerce)
 *
 * Aplicable a:
 * - Envios B2C con valor <= 150 EUR
 * - Importaciones via plataformas e-commerce
 * - Envios postales y de mensajeria express
 *
 * Regimen: IOSS (Import One-Stop Shop) para IVA prepagado
 */
const mongoose = require('mongoose');
// Reglamento (UE) 2026/382: derecho fijo transitorio 3 EUR/articulo (ver config).
const { REG_2026_382, aplicaDerechoFijo2026 } = require('../config/reg2026382');

const { escapeRegex } = require('../utils/escapeRegex');
const { tasaGestionUnion } = require('../config/tasaGestionUnion');
const { codigoAdicionalH7, esVentaADistancia, limiteFranquiciaC08, validarPartidasH7ParaAeat } = require('../services/aeat/h7Identificadores');
// Esquema de articulo individual en el envio
const H7ItemSchema = new mongoose.Schema({
  // Descripcion del articulo
  description: {
    type: String,
    required: true,
    maxlength: 512
  },

  // Codigo TARIC (6-10 digitos)
  taricCode: {
    type: String,
    required: true,
    match: /^\d{6,10}$/
  },

  // Cantidad
  quantity: {
    type: Number,
    required: true,
    min: 1
  },

  // Unidad de medida
  unitOfMeasure: {
    type: String,
    default: 'PCE', // Pieces
    enum: ['PCE', 'KGM', 'MTR', 'LTR', 'M2', 'M3', 'PAR', 'SET']
  },

  // Valor unitario en EUR
  unitValue: {
    type: Number,
    required: true,
    min: 0
  },

  // Valor total del articulo
  totalValue: {
    type: Number,
    required: true,
    min: 0
  },

  // Peso neto en kg
  netWeight: {
    type: Number,
    required: true,
    min: 0
  },

  // Pais de origen (ISO 3166-1 alpha-2)
  countryOfOrigin: {
    type: String,
    required: true,
    match: /^[A-Z]{2}$/
  },

  // URL del producto (opcional, para verificacion)
  productUrl: String,

  // SKU o referencia del vendedor
  sellerSku: String,

  // Identificadores del producto que la AEAT exige por partida en el H7 con
  // F48/F49/F53 (guia H7 v3.23, R23 nota [4], R232, C321). No son obligatorios
  // al guardar (borradores, manifiestos): se exigen al presentar
  // (validateAeatSubmission / h7Identificadores.validarPartidasH7ParaAeat).
  // C127 - Identificador del producto comercial (p. ej. referencia/SKU del vendedor)
  commercialId: { type: String, trim: true, maxlength: 70 },
  // C128 - Identificador de producto no normalizado del fabricante
  manufacturerRef: { type: String, trim: true, maxlength: 70 },
  // C129 - Identificador normalizado del fabricante (EAN/GTIN). Opcional: si
  // falta se declara Y081 («no existe identificador normalizado»).
  gtin: { type: String, trim: true, match: /^(\d{8}|\d{12}|\d{13}|\d{14})?$/ }
});

// Esquema principal H7
const H7DeclarationSchema = new mongoose.Schema({
  // Multi-tenancy
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', index: true },

  // Referencia unica
  reference: {
    type: String,
    unique: true,
    sparse: true
  },

  // Country and customs system
  country: { type: String, enum: ['ES', 'NL'], default: 'ES' },
  customsOffice: { type: String },
  destinationCountry: { type: String, default: 'ES' },
  customsSystem: { type: String, enum: ['AEAT', 'DECO'], default: 'AEAT' },

  // === DOCUMENTO PREVIO G4 (obligatorio aereos desde 9/Mar/2026) ===
  // Ref: AEAT ADU-F-37/26, ADU-F-42/26 - Cierre DSDT aereas
  documentoPrevio: {
    tipo: { type: String, enum: ['N337', '5025', ''], default: '' },  // N337=G4 deposito temporal, 5025=PreH7 desde G3
    referencia: { type: String, default: '' },                         // MRN del G4 o referencia G3
    descripcion: { type: String, default: '' },                        // Descripcion libre
  },

  // === IOSS: autorizacion esporadica (documento 1014) ===
  // Para declarar el IOSS de una plataforma el declarante necesita autorizacion
  // global de la AEAT (relacion H7DEIO) o esporadica (1014). El 1014 solo se envia
  // en representacion indirecta; en directa la AEAT no lo admite (guia H7 v3.23).
  iossAuthorizationRef: { type: String, trim: true, maxlength: 70 },

  // Numero de la factura comercial (documento de soporte N380 del mensaje).
  invoiceRef: { type: String, trim: true, maxlength: 70 },
  // Referencia de la autorizacion de despacho del declarante (documento 1018, IOSS).
  mandatoRef: { type: String, trim: true, maxlength: 70 },

  // === GARANTIA ===
  garantiaGRN: { type: String, default: '' },  // Jose Antonio: 26ESAGL2800000054

  // NL correction workflow
  correctionRequired: { type: Boolean, default: false },
  correctionDeadline: { type: Date },
  correctionHistory: [{
    errorCode: String,
    errorDescription: String,
    submittedAt: Date,
    resolvedAt: Date
  }],

  // Expediente asociado (opcional)
  expedition: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Expedition'
  },

  // Usuario que crea la declaracion
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  // === DATOS DEL ENVIO ===

  // Tipo de operacion
  operationType: {
    type: String,
    enum: ['B2C', 'C2C', 'B2B_LOW_VALUE'],
    default: 'B2C'
  },

  // Numero de tracking/AWB
  trackingNumber: {
    type: String,
    required: true,
    index: true
  },

  // Transportista
  carrier: {
    code: {
      type: String,
      required: true,
      enum: ['CORREOS', 'DHL', 'UPS', 'FEDEX', 'TNT', 'GLS', 'SEUR', 'MRW', 'AMAZON', 'OTHER']
    },
    name: String,
    eori: String
  },

  // === DATOS IOSS/IVA ===

  // Numero IOSS (Import One-Stop Shop)
  iossNumber: {
    type: String,
    match: /^IM\d{10}$/,  // Formato: IM + 10 digitos
    sparse: true
  },

  // Si tiene IOSS, el IVA ya esta pagado
  vatPrepaid: {
    type: Boolean,
    default: false
  },

  // Reglamento (UE) 2026/382: se aplico el derecho fijo transitorio de 3 EUR/articulo
  aplicarDerechoFijo2026: {
    type: Boolean,
    default: false
  },

  // Plataforma e-commerce (si aplica IOSS)
  ecommercePlatform: {
    type: String,
    enum: ['AMAZON', 'EBAY', 'ALIEXPRESS', 'WISH', 'SHEIN', 'TEMU', 'OTHER', null]
  },

  // === REMITENTE (Vendedor) ===

  sender: {
    name: {
      type: String,
      required: true
    },
    address: {
      street: String,
      city: String,
      postalCode: String,
      country: {
        type: String,
        required: true,
        match: /^[A-Z]{2}$/
      }
    },
    eori: String,
    vatNumber: String,
    email: String,
    phone: String
  },

  // === DESTINATARIO (Comprador) ===

  recipient: {
    name: {
      type: String,
      required: true
    },
    // NIF/NIE del destinatario (opcional - particulares sin NIF = ImportadorParticular 'P')
    taxId: {
      type: String,
      default: ''
    },
    address: {
      street: {
        type: String,
        required: true
      },
      city: {
        type: String,
        required: true
      },
      postalCode: {
        type: String,
        required: true
      },
      province: String,
      country: {
        type: String,
        default: 'ES',
        match: /^[A-Z]{2}$/
      }
    },
    email: String,
    phone: String
  },

  // === ARTICULOS ===

  items: {
    type: [H7ItemSchema],
    required: true,
    validate: {
      validator: function(items) {
        return items && items.length > 0 && items.length <= 99;
      },
      message: 'Debe tener entre 1 y 99 articulos'
    }
  },

  // === VALORES TOTALES ===

  totals: {
    // Valor intrinseco de la mercancia (sin transporte ni seguro)
    intrinsicValue: {
      type: Number,
      required: true,
      max: 150  // Limite H7
    },

    // Gastos de transporte
    shippingCost: {
      type: Number,
      default: 0
    },

    // Seguro
    insuranceCost: {
      type: Number,
      default: 0
    },

    // Valor en aduana (CIF)
    customsValue: {
      type: Number,
      required: true
    },

    // Moneda original
    originalCurrency: {
      type: String,
      default: 'EUR',
      match: /^[A-Z]{3}$/
    },

    // Tipo de cambio aplicado
    exchangeRate: {
      type: Number,
      default: 1
    },

    // Peso bruto total en kg
    grossWeight: {
      type: Number,
      required: true,
      min: 0.001
    },

    // Peso neto total en kg
    netWeight: {
      type: Number,
      required: true,
      min: 0.001
    },

    // Numero de bultos
    packages: {
      type: Number,
      default: 1,
      min: 1
    }
  },

  // === LIQUIDACION ===

  duties: {
    // Arancel (0% para la mayoria de envios B2C bajo 150 EUR)
    tariff: {
      rate: { type: Number, default: 0 },
      amount: { type: Number, default: 0 },
      // true: no se ha podido calcular; false: calculado con el catalogo TARIC
      pending: Boolean
    },

    // IVA
    vat: {
      rate: { type: Number, default: 21 },  // 21% en Espana
      amount: { type: Number, default: 0 },
      prepaid: { type: Boolean, default: false }  // Si ya pagado via IOSS
    },

    // Tasa de gestion de la Union (F00): 2 EUR por articulo en ventas a distancia
    unionHandlingFee: { type: Number, default: 0 },

    // Gestion que cobra el transportista (estimada)
    handlingFee: {
      type: Number,
      default: 0
    },

    // Total a pagar. Tras la aceptacion del H7 es lo que liquida la AEAT
    // (aeatTotal) mas la tasa de gestion; antes, el calculo estimado de LUCI.
    totalDue: {
      type: Number,
      default: 0
    },

    // Tributos que liquida la AEAT en la respuesta del alta (AltaH7V1Sal):
    // A00 derecho fijo, F00 tasa de la Union UHF, B00 IVA... sin lista cerrada.
    aeatTaxes: {
      type: [{
        _id: false,
        taxType: String,
        amount: Number,
        base: { type: Number, default: null }
      }],
      default: undefined
    },
    aeatTotal: Number
  },

  // === ESTADO Y PROCESO ===

  status: {
    type: String,
    enum: [
      'draft',           // Borrador
      'validating',      // Validando datos
      'pending',         // Pendiente de envio
      'submitted',       // Enviada a aduanas
      'accepted',        // Aceptada (levante automatico)
      'held',            // Retenida para revision
      'rejected',        // Rechazada
      'released',        // Levante concedido
      'delivered',       // Entregada al destinatario
      'returned',        // Devuelta a origen
      'cancelled'        // Cancelada
    ],
    default: 'draft'
  },

  // MRN asignado por AEAT
  mrn: {
    type: String,
    sparse: true,
    // MRN AEAT: AA + ES + resto alfanumerico (18 chars). El H7 real llega como
    // 26ESH7A000067964R6 (el tipo 'H7' va tras ES, no al final): la regex anterior
    // (\d{14}H7$) lo rechazaba. Se valida el prefijo de pais y la longitud.
    match: /^\d{2}ES[A-Z0-9]{14}$/
  },

  // Fecha de presentacion
  submittedAt: Date,

  // Fecha de levante
  releasedAt: Date,

  // Canal/circuito asignado por AEAT
  channel: {
    type: String,
    enum: ['green', 'yellow', 'orange', 'red']
  },

  // true solo si la respuesta la genero una simulacion (AEAT_SIMULATE=true, nunca
  // en produccion): ni el MRN ni el canal son de la aduana. La pantalla lo rotula.
  simulado: { type: Boolean, default: false },

  // Respuesta de AEAT
  aeatResponse: {
    code: String,
    message: String,
    timestamp: Date,
    csv: String,
    channel: String,
    errors: [{
      field: String,
      code: String,
      message: String
    }]
  },

  // === VALIDACIONES ===

  validations: {
    // Validacion de IOSS
    iossValid: {
      checked: { type: Boolean, default: false },
      valid: Boolean,
      checkedAt: Date
    },

    // Validacion de valor (anti-fraude)
    valueCheck: {
      checked: { type: Boolean, default: false },
      flagged: Boolean,
      reason: String,
      checkedAt: Date
    },

    // Validacion de clasificacion
    classificationCheck: {
      checked: { type: Boolean, default: false },
      flagged: Boolean,
      reason: String,
      checkedAt: Date
    }
  },

  // === LOTE (para procesamiento masivo) ===

  batch: {
    id: String,
    sequence: Number,
    totalInBatch: Number
  },

  // === DOCUMENTOS ADJUNTOS ===

  documents: [{
    type: {
      type: String,
      enum: ['INVOICE', 'PACKING_LIST', 'TRACKING_PROOF', 'PAYMENT_PROOF', 'OTHER']
    },
    name: String,
    url: String,
    uploadedAt: { type: Date, default: Date.now }
  }],

  // Notas internas
  notes: [{
    text: String,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdAt: { type: Date, default: Date.now }
  }],

  // Historial de cambios de estado
  statusHistory: [{
    status: String,
    timestamp: { type: Date, default: Date.now },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reason: String
  }]

}, {
  timestamps: true,
  suppressReservedKeysWarning: true
});

// Indices
H7DeclarationSchema.index({ trackingNumber: 1 });
H7DeclarationSchema.index({ mrn: 1 });
H7DeclarationSchema.index({ status: 1, createdAt: -1 });
H7DeclarationSchema.index({ 'recipient.taxId': 1 });
H7DeclarationSchema.index({ iossNumber: 1 });
H7DeclarationSchema.index({ 'batch.id': 1 });
H7DeclarationSchema.index({ createdBy: 1, createdAt: -1 });

// Generar referencia automatica
H7DeclarationSchema.pre('save', async function(next) {
  if (!this.reference) {
    const year = new Date().getFullYear();
    // La referencia se basa en el MÁXIMO sufijo existente + 1, no en countDocuments:
    // usar el conteo colisiona (E11000) cuando el nº de documentos no coincide con
    // el número más alto (p. ej. tras borrados intermedios o huecos del seeder).
    const prefijo = `H7-${year}-`;
    const ultima = await this.constructor
      .findOne({ reference: new RegExp(`^${escapeRegex(prefijo)}`) })
      .sort({ reference: -1 })
      .select('reference')
      .lean();
    let siguiente = 1;
    if (ultima?.reference) {
      const n = parseInt(ultima.reference.slice(prefijo.length), 10);
      if (Number.isFinite(n)) siguiente = n + 1;
    }
    this.reference = `${prefijo}${String(siguiente).padStart(6, '0')}`;
  }

  // Calcular valor en aduana si no existe
  if (!this.totals.customsValue) {
    this.totals.customsValue = this.totals.intrinsicValue +
      (this.totals.shippingCost || 0) +
      (this.totals.insuranceCost || 0);
  }

  // Registrar cambio de estado
  // Si el servicio ya anoto este cambio (con usuario y motivo), no se duplica.
  const ultimo = this.statusHistory[this.statusHistory.length - 1];
  if (this.isModified('status') && ultimo?.status !== this.status) {
    this.statusHistory.push({
      status: this.status,
      timestamp: new Date()
    });
  }

  next();
});

// Metodos de instancia
H7DeclarationSchema.methods.calculateDuties = function(fecha = new Date()) {
  const customsValue = this.totals.customsValue;

  // Arancel. Reglamento (UE) 2026/382: la franquicia de 150 EUR queda suprimida.
  // Durante el periodo transitorio (1/Jul/2026 -> 1/Jul/2028) se aplica un derecho
  // fijo de 3 EUR/articulo a las ventas a distancia (<= 150 EUR).
  let tariffAmount;
  if (aplicaDerechoFijo2026(this, fecha)) {
    const numArticulos = Array.isArray(this.items) && this.items.length > 0 ? this.items.length : 1;
    tariffAmount = REG_2026_382.derechoFijoPorArticulo * numArticulos;
    this.aplicarDerechoFijo2026 = true;
    this.duties.tariff.rate = 0; // no es porcentual, es cuota fija
    this.duties.tariff.pending = undefined;
  } else if (!esVentaADistancia(this)) {
    // Entre particulares (C08): franquicia de arancel e IVA hasta el limite.
    tariffAmount = 0;
    this.aplicarDerechoFijo2026 = false;
    this.duties.tariff.rate = 0;
    this.duties.tariff.pending = false;
  } else {
    // Fuera del supuesto del derecho fijo: arancel porcentual segun la tasa del envio
    // (0 por defecto; puede venir informada por clasificacion TARIC).
    const tariffRate = this.duties.tariff.rate || 0;
    // Ya calculado con el catalogo (puede ser por peso o con varios tipos): se respeta.
    tariffAmount = this.duties.tariff.pending === false ? this.duties.tariff.amount : customsValue * (tariffRate / 100);
    this.aplicarDerechoFijo2026 = false;
  }

  const unionHandlingFee = tasaGestionUnion(this, fecha);

  // IVA: 21% en Espana (si no prepagado via IOSS). Base = valor en aduana + arancel + tasa de la Union.
  // El antiguo minimis de 22 EUR (exencion de IVA por importe) fue derogado en 2021.
  let vatAmount = 0;
  if (!this.vatPrepaid && !this.duties.vat.prepaid && esVentaADistancia(this)) {
    const vatBase = customsValue + tariffAmount + unionHandlingFee;
    vatAmount = vatBase * (this.duties.vat.rate / 100);
  }

  // Gestion del transportista (Correos cobra ~3 EUR, couriers varia)
  const handlingFee = this.duties.handlingFee || 0;

  this.duties.tariff.amount = Math.round(tariffAmount * 100) / 100;
  this.duties.unionHandlingFee = unionHandlingFee;
  this.duties.vat.amount = Math.round(vatAmount * 100) / 100;
  this.duties.totalDue = Math.round((tariffAmount + unionHandlingFee + vatAmount + handlingFee) * 100) / 100;

  return this.duties;
};

// Validar que el envio cumple requisitos H7
H7DeclarationSchema.methods.validateH7Eligibility = function() {
  const errors = [];

  // Valor intrinseco <= 150 EUR
  if (this.totals.intrinsicValue > 150) {
    errors.push({
      field: 'totals.intrinsicValue',
      code: 'H7_VALUE_EXCEEDED',
      message: `Valor intrinseco ${this.totals.intrinsicValue} EUR excede limite H7 de 150 EUR`
    });
  }

  // Debe ser B2C o C2C
  if (this.operationType === 'B2B_LOW_VALUE' && this.totals.intrinsicValue > 22) {
    errors.push({
      field: 'operationType',
      code: 'H7_B2B_LIMIT',
      message: 'Envios B2B solo pueden usar H7 si valor <= 22 EUR'
    });
  }

  // Entre particulares el H7 va con la franquicia C08, que tiene su propio limite.
  if (!esVentaADistancia(this) && this.totals.intrinsicValue > limiteFranquiciaC08(this)) {
    errors.push({
      field: 'totals.intrinsicValue',
      code: 'H7_C2C_LIMIT',
      message: `Un envío entre particulares solo puede ir en un H7 hasta ${limiteFranquiciaC08(this)} EUR (franquicia C08). Por encima, preséntalo con un H1`
    });
  }

  // Productos prohibidos/restringidos no pueden usar H7
  const restrictedCodes = ['2402', '2403', '2208', '3004'];  // Tabaco, alcohol, medicamentos
  for (const item of this.items) {
    const prefix4 = item.taricCode.substring(0, 4);
    if (restrictedCodes.includes(prefix4)) {
      errors.push({
        field: 'items.taricCode',
        code: 'H7_RESTRICTED_GOODS',
        message: `Codigo ${item.taricCode} corresponde a mercancia restringida que no puede usar H7`
      });
    }
  }

  // Validar IOSS si presente
  if (this.iossNumber && !/^IM\d{10}$/.test(this.iossNumber)) {
    errors.push({
      field: 'iossNumber',
      code: 'INVALID_IOSS',
      message: 'Formato IOSS invalido. Debe ser IM + 10 digitos'
    });
  }

  return {
    eligible: errors.length === 0,
    errors
  };
};

// Reglas de la AEAT para las partidas antes de presentar el H7: codigo NC de 8
// cifras e identificadores C127/C128 (y C129 o Y081). Mensajes por partida.
H7DeclarationSchema.methods.validateAeatSubmission = function() {
  const errors = validarPartidasH7ParaAeat(this.items, codigoAdicionalH7(this));
  return { valid: errors.length === 0, errors };
};

// Metodos estaticos
H7DeclarationSchema.statics.getStats = async function(filters = {}) {
  const match = {};

  if (filters.startDate || filters.endDate) {
    match.createdAt = {};
    if (filters.startDate) match.createdAt.$gte = new Date(filters.startDate);
    if (filters.endDate) match.createdAt.$lte = new Date(filters.endDate);
  }

  if (filters.carrier) match['carrier.code'] = filters.carrier;
  if (filters.createdBy) match.createdBy = new mongoose.Types.ObjectId(filters.createdBy);
  // aggregate() NO castea el tenantId: hay que forzar el ObjectId o el $match
  // no encaja y devuelve 0 (mismo problema que ya se documento en analytics).
  // Un tenantId nulo (usuario sin tenant) tambien acota: a los H7 sin tenant.
  if ('tenantId' in filters) {
    match.tenantId = filters.tenantId ? new mongoose.Types.ObjectId(String(filters.tenantId)) : null;
  }

  const stats = await this.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalValue: { $sum: '$totals.customsValue' },
        totalDuties: { $sum: '$duties.totalDue' }
      }
    }
  ]);

  const byCarrier = await this.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$carrier.code',
        count: { $sum: 1 },
        totalValue: { $sum: '$totals.customsValue' }
      }
    },
    { $sort: { count: -1 } }
  ]);

  return {
    byStatus: stats,
    byCarrier,
    totals: {
      declarations: stats.reduce((acc, s) => acc + s.count, 0),
      value: stats.reduce((acc, s) => acc + s.totalValue, 0),
      duties: stats.reduce((acc, s) => acc + s.totalDuties, 0)
    }
  };
};

require('../utils/softDelete')(H7DeclarationSchema);

const H7DeclarationModel = mongoose.model('H7Declaration', H7DeclarationSchema);

// Utilidades del Reglamento (UE) 2026/382 tambien accesibles via el modelo.
H7DeclarationModel.REG_2026_382 = REG_2026_382;
H7DeclarationModel.aplicaDerechoFijo2026 = aplicaDerechoFijo2026;

module.exports = H7DeclarationModel;
