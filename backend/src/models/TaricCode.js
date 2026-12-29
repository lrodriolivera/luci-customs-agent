const mongoose = require('mongoose');

const { escapeRegex } = require('../utils/escapeRegex');
const { partidasDelProducto } = require('../services/taric/vocabularioComercial');
/**
 * Restriccion arancelaria por pais de origen.
 *
 * En esquema aparte con `typeKey` cambiado porque el campo se llama `type`
 * (prohibition, quota, antidumping) y `type` es la clave reservada con la que
 * Mongoose declara el tipo de un path. Declarado en linea, Mongoose leia el
 * elemento como `String` y guardar una restriccion fallaba con
 * `Cast to [string] failed`: de este campo depende avisar de un antidumping,
 * que es una diferencia de miles de euros en la liquidacion.
 */
const RestriccionOrigenSchema = new mongoose.Schema({
  country: String,
  type: String, // prohibition, quota, antidumping
  description: String
}, { _id: false, typeKey: '$type' });

/**
 * Modelo para almacenar codigos TARIC y sus detalles
 * Se puede poblar desde la API de la Comision Europea o archivos locales
 */
const TaricCodeSchema = new mongoose.Schema({
  // Codigo completo (hasta 14 digitos)
  code: {
    type: String,
    required: true,
    unique: true,
    index: true
  },

  // Desglose del codigo
  breakdown: {
    chapter: String,      // 2 digitos (ej: 84)
    heading: String,      // 4 digitos (ej: 8471)
    subheading: String,   // 6 digitos HS (ej: 847130)
    cnCode: String,       // 8 digitos NC (ej: 84713000)
    taricCode: String,    // 10 digitos TARIC (ej: 8471300000)
    additionalCode: String // 4 digitos adicionales si aplica
  },

  // Descripcion en varios idiomas
  description: {
    es: { type: String, required: true },
    en: String
  },

  // Descripcion legal completa (incluye notas de seccion/capitulo)
  legalDescription: String,

  // Jerarquia
  parent: {
    type: String,
    index: true
  },

  level: {
    type: Number, // 2, 4, 6, 8, 10, 14
    required: true
  },

  // Aranceles
  duties: {
    thirdCountry: {
      type: Number, // Porcentaje
      default: 0
    },
    specific: {
      amount: Number,
      unit: String // EUR/100kg, EUR/hl, etc.
    },
    /**
     * Como se combinan `thirdCountry` y `specific` cuando estan los dos:
     * 'suma' = se suman («10,2 % + 93,1 EUR/100 kg»). Sin valor, el dato viene
     * de la carga antigua y no esta contrastado.
     */
    combinacion: { type: String, enum: ['suma'] },
    // Importe minimo y maximo del derecho ad valorem («18,4 % MIN 22 EUR/100 kg MAX 24 EUR/100 kg»).
    minimo: { amount: Number, unit: String },
    maximo: { amount: Number, unit: String },
    /**
     * Derecho que depende del codigo adicional TARIC (2500 «sustancias
     * farmaceuticas» 0 % / 2501 «Las demas» 5,5 %). Con variantes no hay un
     * tipo unico: `thirdCountry` va a null y el calculo elige la variante por
     * el codigo adicional de la partida.
     */
    variantes: {
      type: [new mongoose.Schema({
        codigoAdicional: String,
        descripcion: String,  // descripcion oficial del codigo adicional
        texto: String,        // celda «Duty» oficial
        thirdCountry: Number,
        specific: { amount: Number, unit: String },
        combinacion: { type: String, enum: ['suma'] },
        minimo: { amount: Number, unit: String },
        maximo: { amount: Number, unit: String }
      }, { _id: false })],
      default: undefined
    },
    /**
     * Derecho oficial como suma de sumandos con minimo y maximo, cuando no cabe
     * en los campos de arriba («6,2 % + 27,1 EUR/100 kg MAX 17,9 %»). Cada
     * sumando es un porcentaje (`adValorem`) o un importe por unidad.
     */
    formula: {
      texto: String,
      sumandos: { type: [{ _id: false, adValorem: Number, amount: Number, unit: String }], default: undefined },
      minimo: { type: [{ _id: false, adValorem: Number, amount: Number, unit: String }], default: undefined },
      maximo: { type: [{ _id: false, adValorem: Number, amount: Number, unit: String }], default: undefined }
    },
    mixed: {
      adValorem: Number,
      specific: {
        amount: Number,
        unit: String
      }
    },

    /**
     * Procedencia del arancel, para poder distinguir un tipo traido del TARIC
     * oficial de uno heredado de una carga sin contrastar. 426 codigos del
     * catalogo tenian `thirdCountry: 50` sin ninguna trazabilidad: era el
     * arancel punitivo del Reg. (UE) 2024/1392 contra Rusia y Bielorrusia
     * guardado como si fuera el derecho general. Sin este campo no habia forma
     * de saber que valores estaban verificados.
     */
    origen: {
      fuente: String,        // 'taric_oficial' | 'ia' | 'carga_inicial'
      consultadoEl: Date,
      // Texto literal del que se extrajo el tipo, para poder auditarlo contra
      // la fuente sin repetir la consulta.
      evidencia: String,
      // Como se obtuvo: 'fila_de_medida' | 'condiciones_de_medida'
      metodo: String,
      // Rotulo de la medida de TARIC de la que sale el tipo.
      rotulo: String,
      /**
       * `true` cuando el tipo procede de la medida "Derecho no preferencial en
       * regimen de destino final": NO es el derecho general, solo se aplica con
       * la autorizacion EUS (certificado N990). Son los codigos NC acabados en
       * 1000 de los capitulos de aceites. Sin este aviso el tipo se leeria como
       * el arancel de cualquier importacion, que es la misma confusion que puso
       * el 50% de la sancion a Rusia en `thirdCountry`.
       */
      soloDestinoFinal: Boolean,
      // Forma del derecho oficial ('variantes_codigo_adicional', 'compuesto',
      // 'elemento_agricola', 'grado_alcoholico'…) y, si no se puede liquidar,
      // el texto oficial y el dato que falta (formasDerecho.js).
      forma: String,
      textoOficial: String,
      faltan: { type: [String], default: undefined }
    },

    /**
     * Derecho adicional aplicable solo a mercancia originaria o exportada desde
     * Rusia o Bielorrusia (Reg. (UE) 2024/1392). En TARIC es la rama de la
     * medida condicionada al certificado Y155; NO es el arancel general y no
     * debe usarse para liquidar una importacion de otro origen.
     */
    sancionRusiaBielorrusia: {
      adValorem: Number,
      certificado: String    // Y155
    }
  },

  // IVA
  vat: {
    standard: { type: Number, default: 21 },
    reduced: Number,
    superReduced: Number,
    applicable: { type: Number, default: 21 }
  },

  // Impuestos especiales
  specialTaxes: [{
    type: { type: String }, // hidrocarburos, alcohol, tabaco, etc.
    rate: Number,
    unit: String
  }],

  // Unidades suplementarias requeridas.
  // OJO: `type` es palabra reservada de Mongoose. Declarado como `type: String`
  // (SchemaType), Mongoose colapsaba TODO el subobjeto a un SchemaString y, ademas,
  // la clave `required: {...}` (truthy) lo marcaba como requerido. Efecto real:
  // guardar `supplementaryUnit: { required, type, description }` -que es lo que
  // escribe taricService- reventaba con "Cast to string failed" y el campo NO se
  // persistia. AEAT exige supplementaryUnits para varios codigos (error 2149,
  // p.ej. 8471*), asi que el catalogo perdia ese dato. Fix: envolver `type` en
  // { type: String } para que sea un campo del subdocumento, no el SchemaType.
  supplementaryUnit: {
    required: { type: Boolean, default: false },
    type: { type: String }, // p/st (piezas), pa (pares), l (litros), etc.
    description: String
  },

  // Medidas y restricciones
  measures: [{
    type: { type: String }, // import_license, quota, surveillance, etc.
    code: String,
    description: String,
    startDate: Date,
    endDate: Date,
    footnote: String
  }],

  // Certificados/documentos requeridos
  requiredDocuments: [{
    code: String, // C400, N851, etc.
    description: String,
    authority: String, // SOIVRE, Sanidad, etc.
    conditions: String
  }],

  // Restricciones por origen
  originRestrictions: [RestriccionOrigenSchema],

  // Preferencias arancelarias disponibles
  preferences: [{
    agreement: String, // SPG, EUR-MED, etc.
    countries: [String],
    dutyRate: Number,
    certificateRequired: String // EUR.1, Form A, etc.
  }],

  // Notas importantes
  notes: [String],

  // Palabras clave para busqueda
  keywords: [String],

  // Ejemplos de productos
  examples: [String],

  // Metadatos
  isLeaf: { type: Boolean, default: false }, // Es codigo final (no tiene hijos)
  isActive: { type: Boolean, default: true },
  validFrom: Date,
  validTo: Date,
  /**
   * Codigo dado de alta desde una publicacion diaria del TARIC, antes de que
   * lo traiga la extraccion mensual. La sincronizacion mensual no lo da de
   * baja mientras su fichero sea anterior a `enVigorDesde`.
   */
  altaDiaria: {
    publicacion: String,
    enVigorDesde: Date,
    aplicadaEl: Date
  },
  lastUpdated: { type: Date, default: Date.now }

}, {
  timestamps: true
});

// Indexes para busqueda
// Indice de texto en ESPAÑOL (raices y palabras vacias del español: «de», «para»,
// plurales). Con el idioma por defecto (ingles), «zapatos de cuero» encajaba con
// 9.595 de 22.478 codigos. Medido el 17/11/2026 sobre las 50 descripciones con
// referencia de para-validar-patricia.csv: subpartida correcta entre los 5
// primeros 20 -> 25, entre los 20 primeros 26 -> 30. `idiomaIndice` evita que un
// campo `language` de un documento cambie el idioma. Migracion:
// scripts/migrarIndiceTaricEspanol.js (sustituye el indice existente).
const OPCIONES_INDICE_TEXTO = Object.freeze({ default_language: 'spanish', language_override: 'idiomaIndice' });
TaricCodeSchema.index({ 'description.es': 'text', 'keywords': 'text', 'examples': 'text' }, { ...OPCIONES_INDICE_TEXTO });
TaricCodeSchema.index({ 'breakdown.chapter': 1 });
TaricCodeSchema.index({ level: 1, isActive: 1 });

// Metodos
TaricCodeSchema.methods.getFullPath = async function() {
  const codes = [this];
  let current = this;

  while (current.parent) {
    current = await this.model('TaricCode').findOne({ code: current.parent });
    if (current) codes.unshift(current);
    else break;
  }

  return codes;
};

TaricCodeSchema.methods.getChildren = function() {
  const nextLevel = this.level + 2;
  // `code` guarda el codigo YA relleno con ceros a 10 digitos (el capitulo 84
  // se guarda como "8400000000"), asi que usarlo entero como prefijo no
  // coincidia nunca con los hijos reales. El prefijo significativo es solo
  // la parte que de verdad identifica este nivel: los primeros `level`
  // caracteres, sin el relleno.
  const prefix = this.code.slice(0, this.level);
  return this.model('TaricCode').find({
    code: new RegExp(`^${escapeRegex(prefix)}`),
    level: nextLevel,
    isActive: true
  }).sort({ code: 1 });
};

// Statics
// En $text de MongoDB "..." es una frase obligatoria y -termino excluye: en una
// descripcion comercial (pantalla 14", modelo "ProBook X14") vaciaban la
// busqueda y la IA clasificaba sin candidatos (medido el 17/Nov/2026: 4 de 60
// descripciones de prueba sin ningun resultado). Se buscan como palabras sueltas.
const terminosDeBusqueda = (query) => String(query || '')
  .replace(/["“”«»]/g, ' ')
  .replace(/(^|\s)-+/g, '$1')
  .trim();

const DECLARABLE = Object.freeze({ isActive: true, isLeaf: true });

/** Codigos de unas partidas: primero los que comparten mas palabras con la descripcion. */
async function buscarEnPartidas(modelo, partidas, terminos, limite) {
  const code = { $in: partidas.map(partida => new RegExp(`^${escapeRegex(partida)}`)) };
  const conTexto = await buscarPorTexto(modelo, terminos, limite, { code });
  if (conTexto.length >= limite) return conTexto;
  const resto = await modelo.find({ ...DECLARABLE, code, _id: { $nin: conTexto.map(c => c._id) } })
    .sort({ code: 1 })
    .limit(limite - conTexto.length)
    .lean();
  return [...conTexto, ...resto];
}

const buscarPorTexto = (modelo, terminos, limite, filtro = {}) => modelo.find(
  { ...DECLARABLE, ...filtro, $text: { $search: terminos } },
  { score: { $meta: 'textScore' } }
)
  .sort({ score: { $meta: 'textScore' } })
  .limit(limite)
  .lean();

/**
 * Busqueda por texto. Si la descripcion empieza por un producto conocido («zapatos de
 * cuero»), la mitad de los resultados son de sus partidas y van delante; el resto, los de
 * siempre, por si el producto real es otro.
 */
TaricCodeSchema.statics.search = async function(query, limit = 20) {
  const terminos = terminosDeBusqueda(query);
  if (!terminos) return [];

  const partidas = partidasDelProducto(terminos);
  const [delProducto, porTexto] = await Promise.all([
    partidas.length ? buscarEnPartidas(this, partidas, terminos, Math.ceil(limit / 2)) : [],
    buscarPorTexto(this, terminos, limit)
  ]);
  const vistos = new Set(delProducto.map(c => c.code));
  return [...delProducto, ...porTexto.filter(c => !vistos.has(c.code))].slice(0, limit);
};

TaricCodeSchema.statics.findByChapter = function(chapter) {
  return this.find({
    'breakdown.chapter': chapter,
    isActive: true
  }).sort({ code: 1 });
};

TaricCodeSchema.statics.getChapters = function() {
  return this.find({
    level: 2,
    isActive: true
  }).sort({ code: 1 }).select('code description');
};

TaricCodeSchema.statics.OPCIONES_INDICE_TEXTO = OPCIONES_INDICE_TEXTO;

module.exports = mongoose.model('TaricCode', TaricCodeSchema);
