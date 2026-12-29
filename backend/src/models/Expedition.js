const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');

const AddressSchema = new mongoose.Schema({
  street: String,
  city: String,
  postalCode: String,
  province: String,
  country: { type: String, default: 'ES' }
}, { _id: false });

/**
 * Contenedor de la expedicion.
 *
 * En esquema aparte con `typeKey` cambiado porque el campo se llama `type`
 * (20GP, 40GP, 40HC...) y `type` es la clave reservada con la que Mongoose
 * declara el tipo de un path. Declarado en linea, Mongoose leia el elemento como
 * `String` y guardar un contenedor fallaba con `Cast to [string] failed`: el
 * tipo de contenedor viaja en el ENS y en el DUA, asi que no es un adorno.
 */
const ContenedorSchema = new mongoose.Schema({
  number: String,
  type: String, // 20GP, 40GP, 40HC, etc.
  sealNumber: String, // uno o varios precintos, separados por comas
  grossWeight: Number,
  goodsItems: [Number] // numeros de las partidas que lleva (AES con varios contenedores)
}, { _id: false, typeKey: '$type' });

const ContactSchema = new mongoose.Schema({
  name: String,
  email: String,
  phone: String
}, { _id: false });

const GoodsItemSchema = new mongoose.Schema({
  itemNumber: { type: Number, required: true },
  description: { type: String, required: true },
  descriptionEs: String,
  taricCode: { type: String, maxlength: 14 }, // 10 digits + 4 additional
  hsCode: { type: String, maxlength: 6 },
  originCountry: { type: String, length: 2 },
  quantity: { type: Number, required: true },
  unit: { type: String, default: 'KG' },
  grossWeight: Number, // kg
  netWeight: Number, // kg
  supplementaryUnits: Number,
  supplementaryUnitType: String,
  invoiceValue: { type: Number, required: true },
  currency: { type: String, default: 'EUR' },
  statisticalValue: Number,
  packages: {
    quantity: Number,
    type: { type: String }, // CTN, PLT, BX, etc.
    marks: String
  },
  // Duty calculation
  dutyRate: Number,
  dutyAmount: Number,
  vatRate: { type: Number, default: 21 },
  vatAmount: Number,
  specialTaxRate: Number,
  specialTaxAmount: Number,
  // Ultima vez que se aplicaron a la partida el arancel y el IVA del Arancel
  // Integrado de la AEAT ("Usar los datos de la AEAT"). Se borra si cambia
  // el TARIC o el origen, porque deja de corresponder.
  // Impuesto especial de la partida (epigrafe del Arancel Integrado de la
  // AEAT, clave, tipo y unidad fiscal de la AEAT y cantidad de la agente).
  impuestoEspecial: {
    medida: String,
    epigrafe: { type: String, match: /^0[A-Z0-9]{2}$/ },
    clave: { type: String, enum: ['0', 'S', 'E', 'B', 'N', 'D'] },
    descripcion: String,
    tipo: Number,
    unidad: String,
    unidadAeat: String,
    cantidad: Number,
    fechaConsulta: String,
    appliedBy: String
  },
  // Impuesto especial sobre envases de plastico no reutilizables (Ley 7/2022):
  // kilos de plastico no reutilizable de la partida. Va como tributo 1PL.
  impuestoPlastico: {
    // kg de plastico NO reciclado (tributo 1PL).
    kg: { type: Number, min: 0 },
    // Exencion del art. 75 (casilla 37.2): 1PL con cuota cero.
    exencion: { type: String, enum: ['1P1', '1P2', '1P3', '1P4', '1P5'] },
    // kg de plastico reciclado y numero del certificado (casilla 44, 1135).
    kgReciclado: { type: Number, min: 0 },
    certificadoReciclado: { type: String, trim: true, maxlength: 70 }
  },
  // Documentos de la casilla 44 de la partida (certificados, licencias,
  // declaraciones Y) que la agente añade segun el Arancel Integrado de la AEAT.
  documentosC44: [{
    _id: false,
    tipo: { type: String, match: /^[A-Z0-9]{4}$/ },
    referencia: { type: String, maxlength: 70 },
    medida: String
  }],
  // Contingente que pide la agente para la partida, o que confirma que declara fuera de el.
  contingente: {
    numeroOrden: { type: String, match: /^\d{6}$/ },
    medida: { type: String, match: /^\d{3}$/ },
    fueraDeContingente: Boolean
  },
  // Codigos adicionales TARIC (casilla 33) que elige la agente: fabricante del antidumping, arancel, control.
  codigosAdicionalesTaric: { type: [{ type: String, match: /^[A-Z0-9]{4}$/ }], default: undefined },
  // % del peso que es biodiesel: base del antidumping que se paga por tonelada de contenido.
  contenidoBiodiesel: { type: Number, min: 0, max: 100 },
  // Regimenes 42 y 63: IVA del cliente de esta partida (FR2) si no es el del expediente.
  ivaCliente: String,
  // Regimenes especiales y precedentes: referencia de la mercancia en la contabilidad
  // del regimen y declaracion anterior, si no es la del expediente.
  regimen: {
    referenciaMercancia: String, previoMrn: String, previoPartida: String,
    // Ventas a distancia (F48, F53): identificadores del producto y valor sin transporte, en euros.
    idComercial: String, refFabricante: String, gtin: String, valorIntrinseco: String
  },
  aeatTariff: {
    fechaConsulta: String,
    areaGeografica: String,
    medidaArancel: String,
    // Grupo de países de la medida («SPGL SPG - Régimen general»); vacío si es del país.
    grupoMedida: String,
    // Código para el que la AEAT pide unidad suplementaria (medida 109).
    codigoConUnidadSuplementaria: String,
    dutyRate: Number,
    vatRate: Number,
    appliedAt: Date,
    appliedBy: String
  }
}, { _id: true });

const DocumentSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: [
      'commercial_invoice',
      'proforma_invoice',
      'packing_list',
      'bill_of_lading',
      'air_waybill',
      'cmr',
      // Documento de acompañamiento de transito (T1/T2, NCTS).
      'transit_document',
      'certificate_origin',
      'eur1',
      'eur_med',
      'atr',
      'form_a',
      'sanitary_certificate',
      'phytosanitary_certificate',
      'veterinary_certificate',
      'fumigation_certificate',
      'insurance_certificate',
      'dispatch_authorization',
      'import_license',
      'export_license',
      'ce_certificate',
      'quality_certificate',
      'technical_sheet',
      // Justificante de pago del modelo 031 (pago previo al levante).
      'customs_payment_receipt',
      'plastic_recycled_certificate',
      'other'
    ],
    required: true
  },
  fileName: { type: String, required: true },
  originalName: String,
  filePath: String,
  fileSize: Number,
  mimeType: String,
  uploadedAt: { type: Date, default: Date.now },
  // Fecha del propio documento (p. ej. la de la autorizacion de despacho), no la de subida.
  documentDate: Date,
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  status: {
    type: String,
    enum: ['pending', 'validating', 'validated', 'rejected', 'needs_revision'],
    default: 'pending'
  },
  validationNotes: String,
  validatedAt: Date,
  validatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  extractedData: mongoose.Schema.Types.Mixed, // OCR/AI extracted data
  aiConfidence: Number // 0-100
}, { _id: true });

const ChecklistItemSchema = new mongoose.Schema({
  documentType: { type: String, required: true },
  documentName: String,
  required: { type: Boolean, default: true },
  conditional: Boolean,
  condition: String,
  received: { type: Boolean, default: false },
  validated: { type: Boolean, default: false },
  documentId: { type: mongoose.Schema.Types.ObjectId },
  notes: String
}, { _id: true });

const TimelineEventSchema = new mongoose.Schema({
  action: { type: String, required: true },
  description: String,
  performedBy: String,
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  timestamp: { type: Date, default: Date.now },
  metadata: mongoose.Schema.Types.Mixed
}, { _id: true });

const DeclarationSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'I1', 'I2', 'AES', 'TRANSIT']
  },
  declarationType: String, // A, B, C, D, E, F, X, Y, Z, U, V
  mrn: String, // Movement Reference Number
  lrn: String, // Local Reference Number
  regime: String, // regimen solicitado (D.E. 1/10): 40, 42, 44, 51, 53, etc.
  // Regimen precedente (D.E. 1/10, 2 cifras: 00, 51, 53, 71, 78...). Sin el, 00:
  // los expedientes anteriores siguen como 40 + 00. Catalogo en config/regimenesH1.
  previousRegime: { type: String, match: /^\d{2}$/ },
  additionalProcedure: String, // regimen adicional (D.E. 1/11), 3 caracteres; '000' = ninguno
  preference: String, // 100, 200, 300, 400
  customsOffice: String,
  // Forma de pago del H1 de este expediente (A pago previo al levante, R pago
  // aplazado con garantia). Sin ella, la de Ajustes de la agencia.
  paymentMethod: { type: String, enum: ['A', 'R'] },
  guaranteeGRN: String,
  // AES: aduana de salida declarada (CUSTOMS OFFICE OF EXIT, obligatoria) y
  // ubicacion de las mercancias (codigo de 10 caracteres de la AEAT o «ES00» +
  // esos 10). Sin declararlos, el subdocumento estricto los descartaba.
  officeOfExit: String,
  goodsLocation: String,
  // AES: transporte hasta la aduana de salida (salida indirecta), paises del
  // itinerario con sus escalas, transportista y expedidor (por su EORI).
  aes: {
    inlandTransportMode: String,
    inlandVehicleId: String,
    inlandVehicleNationality: String,
    routingCountries: { type: [String], default: undefined },
    carrierEori: String,
    consignorEori: String,
    // Regimen adicional de los productos con impuestos especiales (121-128).
    regimenIiee: String,
    // Exportador particular, sin EORI (clave I1033), y su naturaleza de la transaccion.
    exportadorParticular: Boolean,
    naturalezaTransaccion: String,
    // Autorizacion de despacho por operacion (documento 1005): OCRE u OSRE.
    autorizacionDespacho: String
  },
  // Provincia de destino del H1 si no es la del código postal del importador.
  regionOfDestination: String,
  // Lo que pide cada regimen ademas de los datos de un despacho 40.00.
  datosRegimen: {
    // 42 y 63 (entrega exenta de IVA): FR1 o FR3, FR2 y Estado miembro de destino.
    ivaImportador: String,
    ivaRepresentanteFiscal: String,
    ivaCliente: String,
    paisDestino: String,
    regionDestino: String,
    // Regimenes especiales (44, 46, 48, 51, 53): autorizacion, control y supervision.
    autorizacionModo: String,
    autorizacionNumero: String,
    tipoDestinoFinal: String,
    ultimacionModo: String,
    ultimacionNumero: String,
    unidadRegimen: String,
    aduanaSupervision: String,
    garantiaGRN: String,
    ioss: String,
    // Regimen precedente: declaracion que incluyo la mercancia en el.
    previoClase: String,
    previoMrn: String,
    previoFechaFin: String,
    // Deposito aduanero en España (ver services/aeat/depositoH2.js).
    depositoTitular: String,
    depositoUbicacion: String,
    // Acuerdo de Gibraltar (ver services/aeat/gibraltarH1.js).
    ubicacionGibraltar: String,
    fechaEntradaGibraltar: String,
    motivoGibraltar: String,
    depositoTipo: String,
    documentoGibraltar: String,
    mrnGibraltar: String
  },
  declarationDate: Date,
  acceptanceDate: Date,
  submittedAt: Date,
  status: {
    type: String,
    enum: ['draft', 'pending', 'submitted', 'accepted', 'rejected', 'amendment_required', 'correction_required', 'amendment_pending', 'submission_error']
  },
  customsCountry: { type: String },
  customsSystem: { type: String }, // 'AEAT', 'DMS', 'DECO'
  channel: {
    // 'yellow' es el canal propio del H7 (bajo valor): IVA pendiente de pago.
    // submitH7 lo asignaba pero el enum no lo admitia -> ValidationError -> 500.
    type: String,
    enum: ['green', 'yellow', 'orange', 'red']
  },
  levanteDate: Date,
  // Sello temporal de asignacion de canal. channelService lo escribe al procesar
  // la respuesta de AEAT, pero el subdocumento estricto (_id:false) lo descartaba
  // por no estar declarado -> se perdia la traza de cuando se asigno el circuito.
  channelAssignedAt: Date,
  xmlContent: String, // Generated XML for AEAT
  responseXml: String,
  errors: [String],
  // Campos que el controller escribe tras generar/enviar la declaracion y que
  // el subdocumento estricto (_id:false) descartaba silenciosamente:
  //  - h7Data/vatCalculation: salida del generador H7. Sin persistirlos,
  //    getH7Stats leia siempre withIOSS=0/totalValue=0 (estadisticas basura) y
  //    submitH7 nunca veia IVA pendiente -> asignaba canal verde a toda H7 sin
  //    IOSS, despachando sin exigir el pago del IVA.
  //  - h1Data: bloque de datos H1 de generateH1Direct.
  //  - levanteNumber: numero de levante H7; se perdia al guardar.
  //  - aeatResponse: respuesta completa de AEAT (codigo, CSV, canal).
  //  - cancelledAt: sello de anulacion.
  h7Data: mongoose.Schema.Types.Mixed,
  vatCalculation: mongoose.Schema.Types.Mixed,
  h1Data: mongoose.Schema.Types.Mixed,
  // Envio del H1 por el servicio CAU (CC415AV1): identificador del mensaje, LRN
  // y XML tal como salieron, guardados ANTES de enviar. Si la respuesta no
  // llega, se reenvia el mismo mensaje: la AEAT lo reconoce por su identificador
  // y no registra la declaracion dos veces.
  cauEnvio: mongoose.Schema.Types.Mixed,
  // Predeclaracion del H1 CAU (tipo D): modo de activacion («Aduanas» u
  // «Operador»), numero de registro y fechas de alta y activacion. Sin
  // declararlo, el subdocumento estricto lo descartaba y la tarjeta no ofrecia
  // «Activar» (13/11/2026).
  predeclaracion: mongoose.Schema.Types.Mixed,
  aeatResponse: mongoose.Schema.Types.Mixed,
  levanteNumber: String,
  cancelledAt: Date,
  // AES: avisos de la bandeja de entrada de la AEAT (services/aesBandejaProceso.js).
  //  - exitConfirmedAt: salida efectiva de la UE (aviso ComunicaResulSalida, SA).
  //  - aesSalida: estado AES del último aviso y lo que trae cada uno (levantes,
  //    resultado de la salida, disconformidad, invalidación, controles).
  //  - aesAvisos: avisos aplicados (por su Id, para no aplicarlos dos veces).
  exitConfirmedAt: Date,
  // NIF al que la AEAT manda los avisos de este AES, fijado al presentarlo.
  aesDestinatario: String,
  aesSalida: mongoose.Schema.Types.Mixed,
  aesAvisos: [new mongoose.Schema({
    id: String,
    clave: String,
    tipo: String,
    texto: String,
    estadoAES: String,
    fecha: String,
    recibidoEn: Date
  }, { _id: false })]
}, { _id: false, suppressReservedKeysWarning: true });

const CalculationsSchema = new mongoose.Schema({
  invoiceTotal: Number,
  invoiceCurrency: { type: String, default: 'EUR' },
  exchangeRate: { type: Number, default: 1 },
  invoiceTotalEur: Number,
  freightCost: Number,
  insuranceCost: Number,
  otherCosts: Number,
  customsValue: Number, // CIF value in EUR
  totalDuties: Number,
  totalVat: Number,
  totalSpecialTaxes: Number,
  totalTaxes: Number,
  // Importe total a pagar (valor en aduana + tributos). calculationController lo
  // calcula pero no lo persistia porque el schema no lo declaraba: el portal
  // cliente (getPendingPayments) lo leia y siempre valia undefined -> nunca se
  // mostraba un pago pendiente aunque hubiera aranceles/IVA calculados.
  totalToPay: Number,
  guaranteeRequired: Number,
  calculatedAt: Date,
  calculatedBy: String, // 'manual' or 'ai'
  // Estado de cobro. paymentService.updateExpeditionAfterPayment escribe estos
  // tres campos al confirmar un pago; sin declararlos, el subdocumento estricto
  // (_id: false) los descartaba y la expedicion nunca quedaba marcada como pagada.
  paid: Boolean,
  paidAt: Date,
  paymentId: String
}, { _id: false });

const ExpeditionSchema = new mongoose.Schema({
  // Unique identifier
  expeditionId: {
    type: String,
    unique: true,
    default: function() {
      const year = new Date().getFullYear();
      return `EXP-${year}-${uuidv4().substring(0, 8).toUpperCase()}`;
    }
  },

  // Multi-tenancy
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Tenant',
    index: true
  },

  // Country for customs routing
  country: {
    type: String,
    enum: ['ES', 'NL', 'BE', 'DE', 'FR', 'PT', 'IT'],
    default: 'ES'
  },

  // NL-specific fields
  iossNumber: { type: String },
  nlCustomsOffice: { type: String },
  cvbReleaseId: { type: String },
  cvbStatus: { type: String, enum: ['pending', 'released', 'rejected', null] },

  // Garantia aduanera vinculada al expediente. La escribe guaranteeService
  // (linkToExpedition / releaseFromExpedition) y la lee la generacion del H1
  // (h1Generator) y el mapeo UCC. Sin declararla, el $set de esos campos se
  // descartaba silenciosamente (schema estricto) y el H1 nunca reflejaba la
  // garantia realmente vinculada.
  guarantee: {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'Guarantee' },
    amount: { type: Number },
    status: { type: String, enum: ['active', 'released', null] }
  },

  // Operation type
  operationType: {
    type: String,
    enum: ['import', 'export', 'transit'],
    required: true
  },

  // Transport mode
  transportMode: {
    type: String,
    enum: ['maritime', 'air', 'road', 'rail', 'postal', 'multimodal'],
    required: true
  },

  // Status workflow
  status: {
    type: String,
    enum: [
      'draft',
      'pending_documents',
      'documents_received',
      'validating_documents',
      'documents_incomplete',
      'documents_validated',
      'classification_pending',
      'classification_done',
      'ready_for_declaration',
      'declaration_draft',
      'declaration_submitted',
      'green_channel',
      'yellow_channel', // canal H7 (bajo valor) con IVA pendiente
      'orange_channel',
      'red_channel',
      'levante',
      'completed',
      'cancelled',
      'on_hold'
    ],
    default: 'draft'
  },

  // Priority
  priority: {
    type: String,
    enum: ['low', 'normal', 'high', 'urgent'],
    default: 'normal'
  },

  // Client (importer/exporter who contracts the service)
  client: {
    companyName: { type: String, required: true },
    tradeName: String,
    nif: { type: String, required: true },
    eori: String,
    // El EORI no lo escribio nadie: LUCI lo formo con «ES» y el NIF.
    eoriDeducido: Boolean,
    // Persona fisica que importa para si: el H1 lo declara con I1033 = S.
    esParticular: Boolean,
    address: AddressSchema,
    contact: ContactSchema,
    isRecurrent: { type: Boolean, default: false }
  },

  // Exporter (seller - for imports)
  exporter: {
    companyName: String,
    address: String,
    city: String,
    // La AEAT exige el codigo postal del exportador en el H1 cuando va con
    // nombre y direccion (salvo paises sin codigo postal).
    postalCode: String,
    country: String,
    vatNumber: String
  },

  // Importer (buyer - for imports)
  importer: {
    companyName: String,
    nif: String,
    eori: String,
    address: AddressSchema,
    isDeclarant: { type: Boolean, default: false }
  },

  // Consignee (recipient)
  consignee: {
    companyName: String,
    nif: String,
    eori: String,
    address: AddressSchema
  },

  // Representative (customs agent)
  // Numero de la factura comercial: se declara en el H1 (documento N380).
  invoiceNumber: String,
  representative: {
    companyName: String,
    nif: String,
    eori: String,
    representationType: { type: String, enum: ['direct', 'indirect'] },
    // Autorizacion de despacho con la que actua el representante (H1 CAU):
    // global registrada en la AEAT, o por operacion con registro electronico
    // (OCRE) o sin el (OSRE). Sin valor se declara OSRE.
    dispatchAuthorizationScope: { type: String, enum: ['global', 'OCRE', 'OSRE'] },
    authorizationNumber: String
  },

  // Goods/Merchandise
  goods: [GoodsItemSchema],

  // Total goods summary
  goodsSummary: {
    totalItems: { type: Number, default: 0 },
    totalPackages: { type: Number, default: 0 },
    totalGrossWeight: { type: Number, default: 0 },
    totalNetWeight: { type: Number, default: 0 },
    totalValue: { type: Number, default: 0 }
  },

  // Transport details
  transport: {
    carrier: String,
    carrierCountry: String,
    vehicleId: String, // License plate, flight number, vessel name
    vehicleNationality: String,
    borderTransportMode: String,
    inlandTransportMode: String,
    documentType: String, // BL, AWB, CMR
    documentNumber: String,
    departureDate: Date,
    arrivalDate: Date,
    departurePort: String,
    arrivalPort: String,
    entryCustomsOffice: String,
    loadingPlace: String,
    unloadingPlace: String,
    containers: [ContenedorSchema],
    // Maritimo: contenedor completo (FCL) o grupaje (LCL). Sin valor no se
    // aplica la regla del grupaje.
    loadType: { type: String, enum: ['FCL', 'LCL'] },
    // Declaracion sumaria de deposito temporal en la que se apoya el H1. En un
    // grupaje tiene que ser la de la desconsolidacion: sus bultos y kilos se
    // contrastan con los del expediente (services/forms/grupajeLcl.js).
    summaryDeclaration: {
      number: String,
      item: String,
      packages: Number,
      grossWeight: Number,
      // Ultima consulta de esta partida en la AEAT (servicio DSDTCons).
      aeat: {
        consultedAt: Date,
        verified: Boolean,
        environment: String,
        clave: String,
        mrn: String,
        activated: Boolean,
        itemStatus: String,
        itemStatusText: String,
        isMaster: Boolean,
        packages: Number,
        grossWeight: Number,
        packagesBalance: Number,
        grossWeightBalance: Number,
        billOfLading: String,
        location: String,
        error: String
      }
    }
  },

  // Trade terms
  incoterm: {
    code: String, // EXW, FOB, CIF, DAP, DDP, etc.
    place: String
  },

  // Cambio aplicado (unidades de la divisa por 1 EUR) cuando la factura va en
  // una divisa que el BCE no cotiza: el H1 se declara en euros con el
  // contravalor y el documento 1017 (Resolucion del DUA, casilla 22).
  appliedExchangeRate: {
    currency: { type: String, uppercase: true, trim: true },
    rate: { type: Number, min: 0 }
  },

  // Flete y seguro hasta la entrada en la UE, cada uno en su divisa. Se suman
  // al valor en aduana cuando el incoterm no los incluye (EXW/FCA/FAS/FOB el
  // flete y el seguro; CFR/CPT el seguro). `amount` vacio = no informado; 0 es
  // un dato («no hubo»).
  costs: {
    freight: { amount: { type: Number, min: 0 }, currency: { type: String, uppercase: true, trim: true } },
    insurance: { amount: { type: Number, min: 0 }, currency: { type: String, uppercase: true, trim: true } },
    // Transporte desde la entrada en la UE hasta el lugar de entrega que SI va
    // en el precio (incoterms D, y C con destino interior): se deduce con el
    // codigo BA (art. 72.a del CAU). Con DAP/DPU/DDP es obligatorio para el H1.
    freightAfterEntry: { amount: { type: Number, min: 0 }, currency: { type: String, uppercase: true, trim: true } },
    // Otros ajustes del valor en aduana (CL265: AB comisiones, AI canones, BF
    // comisiones de compra…), cada uno en su divisa. Ver services/forms/ajustesDelValor.js.
    // Gastos que se suman a la base del IVA pero no al valor en aduana (art.
    // 83.Dos LIVA): THC, tasa T3, otros hasta el primer destino. Codigo CA.
    vatAdditions: [{
      _id: false,
      concept: { type: String, enum: ['THC', 'T3', 'OTHER'] },
      amount: { type: Number, min: 0 },
      currency: { type: String, uppercase: true, trim: true }
    }],
    otherAdjustments: [{
      _id: false,
      code: { type: String, uppercase: true, trim: true },
      amount: { type: Number, min: 0 },
      currency: { type: String, uppercase: true, trim: true }
    }]
  },

  // Documents
  documents: [DocumentSchema],

  // Document checklist
  documentChecklist: [ChecklistItemSchema],

  // Declaration (H1/AES)
  declaration: DeclarationSchema,

  // Financial calculations
  calculations: CalculationsSchema,

  // Client portal
  clientPortal: {
    token: {
      type: String,
      default: () => uuidv4()
    },
    accessUrl: String,
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
    expiresAt: Date,
    viewCount: { type: Number, default: 0 },
    lastViewedAt: Date
  },

  // Communications
  communications: [{
    type: { type: String, enum: ['email', 'portal', 'system'] },
    subject: String,
    content: String,
    sentAt: Date,
    sentTo: String,
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  }],

  // Timeline/Audit trail
  timeline: [TimelineEventSchema],

  // AI Analysis
  aiAnalysis: {
    classificationSuggestions: [{
      itemIndex: Number,
      suggestedTaricCode: String,
      confidence: Number,
      reasoning: String
    }],
    riskFlags: [{
      type: { type: String }, // `type` es clave reservada: sin envolver, Mongoose
      // colapsaba cada elemento a un SchemaString ([String]) y guardar los flags
      // como objetos {type,severity,description} (lo que hace aiAnalyzeRisk al
      // detectar criticalIssues) reventaba con CastError -> HTTP 500.
      severity: String, // low, medium, high
      description: String
    }],
    recommendations: [String],
    documentValidation: mongoose.Schema.Types.Mixed,
    // channelPrediction/declarationAnalysis: los escriben aiPredictChannel y
    // aiFullDeclarationAnalysis. Sin declararlos, el objeto estricto los
    // descartaba y getAiDeclarationAnalysis devolvia siempre hasAnalysis=false
    // aunque el analisis IA ya se hubiera ejecutado (y facturado a Bedrock).
    channelPrediction: mongoose.Schema.Types.Mixed,
    declarationAnalysis: mongoose.Schema.Types.Mixed,
    // Mismo patron para los analisis IA del expedienteController: sin declarar
    // estos campos, el objeto estricto los descartaba al guardar y getAiAnalysis
    // nunca podia recuperar el resultado (facturado a Bedrock) -> el analisis se
    // perdia tras responder al cliente una sola vez.
    documentSuggestions: mongoose.Schema.Types.Mixed,
    riskAnalysis: mongoose.Schema.Types.Mixed,
    inconsistencies: mongoose.Schema.Types.Mixed,
    fullAnalysis: mongoose.Schema.Types.Mixed,
    lastAnalysisAt: Date
  },

  // Notes
  internalNotes: String,
  clientNotes: String,

  // Assignment
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

  // Reference numbers
  clientReference: String,
  supplierReference: String,

  // Dates
  estimatedArrival: Date,
  actualArrival: Date,
  completedAt: Date

}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
  suppressReservedKeysWarning: true
});

// Indexes
ExpeditionSchema.index({ expeditionId: 1 });
ExpeditionSchema.index({ 'client.nif': 1 });
ExpeditionSchema.index({ 'client.companyName': 'text' });
ExpeditionSchema.index({ status: 1, createdAt: -1 });
ExpeditionSchema.index({ operationType: 1 });
ExpeditionSchema.index({ 'clientPortal.token': 1 });
ExpeditionSchema.index({ assignedTo: 1, status: 1 });
ExpeditionSchema.index({ createdAt: -1 });

// Virtual for portal URL
ExpeditionSchema.virtual('portalUrl').get(function() {
  const baseUrl = process.env.FRONTEND_URL || 'http://localhost:3001';
  return `${baseUrl}/portal/${this.clientPortal.token}`;
});

// Virtual for document completion percentage
ExpeditionSchema.virtual('documentCompletion').get(function() {
  if (!this.documentChecklist || this.documentChecklist.length === 0) return 0;
  const required = this.documentChecklist.filter(d => d.required);
  if (required.length === 0) return 100;
  const received = required.filter(d => d.received).length;
  return Math.round((received / required.length) * 100);
});

// Pre-save middleware
ExpeditionSchema.pre('save', function(next) {
  // Update goods summary
  if (this.goods && this.goods.length > 0) {
    this.goodsSummary = {
      totalItems: this.goods.length,
      totalPackages: this.goods.reduce((sum, g) => sum + (g.packages?.quantity || 0), 0),
      totalGrossWeight: this.goods.reduce((sum, g) => sum + (g.grossWeight || 0), 0),
      totalNetWeight: this.goods.reduce((sum, g) => sum + (g.netWeight || 0), 0),
      totalValue: this.goods.reduce((sum, g) => sum + (g.invoiceValue || 0), 0)
    };
  }
  next();
});

// Methods
ExpeditionSchema.methods.addTimelineEvent = function(action, description, userId, metadata = {}) {
  this.timeline.push({
    action,
    description,
    userId,
    performedBy: userId ? 'user' : 'system',
    metadata
  });
  return this.save();
};

ExpeditionSchema.methods.updateStatus = function(newStatus, userId) {
  const oldStatus = this.status;
  this.status = newStatus;
  return this.addTimelineEvent(
    'status_change',
    `Estado cambiado de ${oldStatus} a ${newStatus}`,
    userId,
    { oldStatus, newStatus }
  );
};

ExpeditionSchema.methods.generateDocumentChecklist = function() {
  const checklists = require('../utils/documentChecklists');
  const checklist = checklists.getChecklist(this.operationType, this.transportMode, this.goods);
  this.documentChecklist = checklist;
  return this.save();
};

// Statics
ExpeditionSchema.statics.findByPortalToken = function(token) {
  return this.findOne({ 'clientPortal.token': token, 'clientPortal.isActive': true });
};

ExpeditionSchema.statics.findByClient = function(nif) {
  return this.find({ 'client.nif': nif }).sort({ createdAt: -1 });
};

ExpeditionSchema.statics.getStats = async function(userId = null, tenantId = null) {
  // Sin tenantId, un admin agregaba las expediciones de TODOS los clientes:
  // el match vacio no acota nada.
  const match = {};
  if (userId) match.assignedTo = userId;
  if (tenantId) match.tenantId = tenantId;

  const stats = await this.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 }
      }
    }
  ]);

  return stats.reduce((acc, s) => {
    acc[s._id] = s.count;
    return acc;
  }, {});
};

require('../utils/softDelete')(ExpeditionSchema);

module.exports = mongoose.model('Expedition', ExpeditionSchema);
