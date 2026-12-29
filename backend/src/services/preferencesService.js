/**
 * Preferential Tariffs Service
 * Gestión de preferencias arancelarias: EUR.1, declaraciones de origen (REX), ATR, acumulación origen
 *
 * STRIX AI - LUCI Customs Agent
 */

const logger = require('../config/logger');
const { consultarArancelIntegrado } = require('./aeat/arancelIntegrado');
const { tiposAeat, esPreferenciaDirecta } = require('./aeat/contrasteArancel');
const { paisesDelGrupoSpg } = require('./taric/gruposSpg');
const { ACUERDOS_UE } = require('./preferencias/acuerdosUe');

// Avisos cuando no hay tipos de la AEAT para calcular el ahorro, segun el motivo.
const MENSAJES_AEAT = {
  consulta: (r) => `No se pudo consultar el Arancel Integrado de la AEAT para ${r.taricCode} (${r.error}). No se calcula el ahorro; inténtelo más tarde.`,
  codigo: (r) => `El código ${r.taricCode} no existe en el Arancel Integrado de la AEAT: revise el código TARIC.`,
  sin_porcentaje: (r) => `La AEAT no da para ${r.taricCode} un derecho en porcentaje (derechos específicos, por precio de entrada…): LUCI no calcula el ahorro.`,
  preferencia_sin_porcentaje: (r) => `La AEAT recoge preferencia para ${r.taricCode} (medida ${r.medidas.join(', ')}), pero sin un porcentaje fijo: depende del precio de entrada, del peso o de un contingente. LUCI no calcula el ahorro; compruébala en el TARIC.`
};

/** Importe en euros redondeado a centimos. */
const redondear = (n) => Math.round(n * 100) / 100;

// Prueba de origen comun a SPG, SPG+ y EBA (fuentes en la entrada 'GSP').
const SPG_PROOF = 'Comunicación sobre el origen extendida por un exportador registrado (REX); cualquier exportador si el envío no supera 6.000 EUR. El Form A ya no se acepta';
const SPG_ORIGEN = 'Reglamento de Ejecución (UE) 2015/2447, arts. 78, 79 y 92 y anexo 22-07';
// El Reglamento (UE) 2026/1395 se aplica del 1-1-2027 al 31-12-2036 (Access2Markets, 11-8-2026).
const NUEVO_SPG_DESDE = '2027-01-01';
const baseLegalSpg = () => `${new Date().toISOString().slice(0, 10) >= NUEVO_SPG_DESDE
  ? 'Reglamento (UE) 2026/1395'
  : 'Reglamento (UE) 978/2012 (DOUE L 303 de 31-10-2012)'}; ${SPG_ORIGEN}`;
// Aplicacion provisional del acuerdo con Indonesia: AEAT, novedad del 23-12-2026.
const INDONESIA_DESDE = '2027-01-01';
const SPG_PROOF_VALIDITY = '12 meses desde su extensión';

// Por encima de este valor del envio, estos regimenes solo admiten la declaracion de
// un exportador acreditado: registrado (REX) en el SPG, autorizado en Corea.
const UMBRAL_EXPORTADOR_EUR = 6000;
const MESES_VALIDEZ_POR_DEFECTO = 10;

// Base de datos de acuerdos preferenciales (simplificada para demo)
const PREFERENTIAL_AGREEMENTS = {
  ...ACUERDOS_UE,

  // Acuerdos de Libre Comercio (FTA)
  'EU-UK': {
    name: 'EU-UK Trade and Cooperation Agreement',
    type: 'FTA',
    countries: ['GB'],
    // ACC UE-RU (DOUE L 149 de 30-4-2021), art. 54.2: la solicitud se basa en a) una
    // comunicacion sobre el origen del exportador o b) el conocimiento del importador.
    // Art. 56 y anexo 7: texto en factura u otro documento con el numero de referencia
    // del exportador; validez 12 meses (hasta 24 si lo fija la Parte importadora).
    // Comision, «Compendium on rules of origin Q&A» (taxation-customs.ec.europa.eu,
    // 03/2021): el exportador britanico pone su EORI GB; el RU no usa REX. No hay EUR.1.
    certificate: 'Comunicación sobre el origen del exportador en factura u otro documento (exportador británico: su número EORI GB) o conocimiento del importador',
    proofKind: 'exporter_declaration',
    legalBasis: 'Acuerdo de Comercio y Cooperación UE-Reino Unido (DOUE L 149 de 30-4-2021), arts. 54 y 56 y anexo 7',
    proofValidity: '12 meses desde su extensión (hasta 24 si lo fija la Parte importadora)',
    originRules: {
      general: 'Product-specific rules',
      tolerance: 0.10, // 10% tolerance
      cumulation: ['EU', 'GB'],
      regionalValueContent: 0.45 // 45% RVC minimum
    },
    effectiveDate: '2021-01-01',
    documentRequired: true
  },

  'CETA': {
    name: 'EU-Canada Comprehensive Economic and Trade Agreement',
    type: 'FTA',
    countries: ['CA'],
    // AEAT, Acuerdos_UE.pdf (Canada): "texto de la declaracion de origen en
    // Anexo 2 del Protocolo". El CETA no tiene EUR.1.
    certificate: 'Declaración de origen del exportador (Anexo 2 del Protocolo de origen)',
    proofKind: 'exporter_declaration',
    legalBasis: 'Decisión (UE) 2017/37 (DOUE L 11 de 14-1-2017), Protocolo sobre normas de origen',
    // Access2Markets (CETA), consultado el 26/12/2026.
    proofValidity: '12 meses desde su extensión',
    originRules: {
      general: 'Product-specific rules (Annex 5)',
      tolerance: 0.10,
      cumulation: ['EU', 'CA'],
      regionalValueContent: 0.50
    },
    effectiveDate: '2017-09-21',
    documentRequired: true
  },

  'JEFTA': {
    name: 'EU-Japan Economic Partnership Agreement',
    type: 'FTA',
    countries: ['JP'],
    // AEAT, Acuerdos_UE.pdf (Japon): "declaracion de origen REX (Anexo 3D)" y
    // NI GA 05/2019 sobre el conocimiento del importador. El AAE UE-Japon no usa
    // EUR.1 (UAT 16/Nov/2026).
    certificate: 'Declaración de origen (statement on origin, Anexo 3-D) o conocimiento del importador',
    proofKind: 'exporter_declaration',
    legalBasis: 'Decisión (UE) 2018/1907 (DOUE L 330 de 27-12-2018), capítulo 3 y Anexo 3-D',
    // Access2Markets (UE-Japon), consultado el 26/12/2026: la comunicacion vale 12 meses.
    // El exportador japones se identifica con su Japan Corporate Number, sin umbral.
    proofValidity: '12 meses desde su extensión',
    originRules: {
      general: 'Product-specific rules (Annex 3-B)',
      tolerance: 0.10,
      cumulation: ['EU', 'JP'],
      regionalValueContent: 0.45
    },
    effectiveDate: '2019-02-01',
    documentRequired: true
  },

  'EU-MEXICO': {
    // El acuerdo modernizado no esta en vigor: la AEAT solo recoge la Decision 2/2000.
    name: 'EU-Mexico Free Trade Agreement (Decision 2/2000)',
    type: 'FTA',
    countries: ['MX'],
    // Access2Markets (UE-Mexico) y AEAT (Acuerdos_UE.pdf, Mexico): Decision 2/2000, anexo III, titulo V: EUR.1 o
    // declaracion en factura (exportador autorizado, o cualquiera hasta 6.000 EUR);
    // la prueba vale 10 meses. No existe «Statement on Origin» en este acuerdo.
    certificate: 'Certificado EUR.1 o declaración en factura (exportador autorizado, o cualquier exportador si el envío no supera 6.000 EUR)',
    proofKind: 'certificate',
    legalBasis: 'Decisión 2/2000 del Consejo Conjunto CE-México, anexo III, título V (DO L 245 de 29-9-2000, según Acuerdos_UE.pdf de la AEAT), modificada por la Decisión 1/2020 (DOUE L 259 de 10-8-2020)',
    proofValidity: '10 meses desde su expedición',
    originRules: {
      general: 'Product-specific rules',
      tolerance: 0.10,
      cumulation: ['EU', 'MX'],
      regionalValueContent: 0.40
    },
    effectiveDate: '2000-07-01',
    documentRequired: true
  },

  'EU-KENYA': {
    // Access2Markets: aplicacion bilateral desde el 1-7-2024. EUR.1 o declaracion de
    // origen en factura (exportador autorizado, o cualquiera hasta 6.000 EUR).
    name: 'EU-Kenya Economic Partnership Agreement',
    type: 'FTA',
    countries: ['KE'],
    certificate: 'Certificado EUR.1 o declaración de origen en factura (exportador autorizado, o cualquier exportador si el envío no supera 6.000 EUR)',
    proofKind: 'certificate',
    legalBasis: 'Acuerdo de Asociación Económica UE-Kenia, aplicado desde el 1-7-2024 (Decisión (UE) 2024/1647)',
    originRules: {
      general: 'Product-specific rules'
    },
    effectiveDate: '2024-07-01',
    documentRequired: true
  },

  'EU-INDONESIA': {
    // DO L 2026/2586 de 23-12-2026, arts. 3.16 a 3.18 y 3.31, y guia de la Comision sobre
    // sus reglas de origen. Sustituye al SPG el mismo dia en que Indonesia sale de el.
    name: 'EU-Indonesia Comprehensive Economic Partnership Agreement',
    type: 'FTA',
    get countries() { return new Date().toISOString().slice(0, 10) >= INDONESIA_DESDE ? ['ID'] : []; },
    certificate: 'Comunicación sobre el origen de un exportador registrado en Indonesia (código U083; U085 si usa un contingente de origen)',
    proofKind: 'exporter_declaration',
    exporterNote: 'La comunicación sobre el origen tiene que haberse hecho para este acuerdo, a partir del 1-1-2027: la del SPG no vale. La mercancía que ese día estuviera en tránsito o bajo control aduanero también puede acogerse, si se solicita en los 12 meses siguientes (art. 3.31). El conocimiento del importador no se admite hasta el 23-12-2027.',
    legalBasis: 'Acuerdo de Asociación Económica Global UE-Indonesia (DOUE L 2026/2586), aplicado provisionalmente desde el 1-1-2027',
    originRules: {
      general: 'Product-specific rules'
    },
    effectiveDate: INDONESIA_DESDE,
    documentRequired: true
  },

  'EU-KOREA': {
    name: 'EU-South Korea Free Trade Agreement',
    type: 'FTA',
    countries: ['KR'],
    // Protocolo de origen del ALC UE-Corea (DOUE L 127 de 14-5-2011, p. 1344), arts.
    // 15-17: la unica prueba es la declaracion de origen del exportador en factura;
    // por encima de 6.000 EUR solo puede extenderla un exportador autorizado. El
    // Protocolo no preve EUR.1. Art. 18: validez de 12 meses.
    certificate: 'Declaración de origen del exportador en factura u otro documento comercial (exportador autorizado si el envío supera 6.000 EUR)',
    proofKind: 'exporter_declaration',
    exporterThreshold: { eur: UMBRAL_EXPORTADOR_EUR, accreditation: 'authorized' },
    legalBasis: 'ALC UE-Corea (DOUE L 127 de 14-5-2011), Protocolo relativo a la definición de «productos originarios», arts. 15-18',
    proofValidity: '12 meses desde su expedición',
    originRules: {
      general: 'Product-specific rules (Annex II)',
      tolerance: 0.10,
      cumulation: ['EU', 'KR'],
      regionalValueContent: 0.45
    },
    effectiveDate: '2011-07-01',
    documentRequired: true
  },

  'EU-VIETNAM': {
    name: 'EU-Vietnam Free Trade Agreement',
    type: 'FTA',
    countries: ['VN'],
    certificate: 'EUR.1 / declaración de origen',
    proofKind: 'certificate',
    // Access2Markets (UE-Vietnam), consultado el 26/12/2026.
    proofValidity: '12 meses desde su expedición',
    originRules: {
      general: 'Product-specific rules',
      tolerance: 0.10,
      cumulation: ['EU', 'VN', 'ASEAN'],
      regionalValueContent: 0.40
    },
    effectiveDate: '2020-08-01',
    documentRequired: true
  },

  'EU-CHILE': {
    // AEAT, Acuerdos_UE.pdf (Chile): el Acuerdo Interino de Comercio UE-Chile
    // (DOUE L 2024/2953) esta en vigor desde el 1-2-2025 y sustituye al Acuerdo de
    // Asociacion de 2003. La prueba de origen es la declaracion de origen del
    // exportador; el EUR.1 ya no es necesario (UAT 16/Nov/2026).
    name: 'EU-Chile Interim Trade Agreement',
    type: 'FTA',
    countries: ['CL'],
    // Arts. 3.16, 3.17.4 y 3.19 y anexo 3-C, nota 2: el exportador chileno pone el numero
    // que le asigne Chile y, si no lo tiene, deja el campo en blanco. El REX a partir de
    // 6.000 EUR obliga al exportador de la UE, no al chileno.
    certificate: 'Declaración de origen del exportador en factura u otro documento comercial, o conocimiento del importador',
    proofValidity: '12 meses desde su extensión',
    exporterNote: 'El exportador chileno indica el número de referencia que le haya asignado Chile; si no tiene ninguno, el campo puede quedar en blanco, sea cual sea el valor del envío. El registro REX por encima de 6.000 EUR se exige al exportador de la UE (Acuerdo Interino de Comercio, anexo 3-C, nota 2).',
    proofKind: 'exporter_declaration',
    legalBasis: 'Acuerdo Interino de Comercio UE-Chile (DOUE L 2024/2953), en vigor el 1-2-2025 (DOUE L 2025/67)',
    originRules: {
      general: 'Product-specific rules',
      tolerance: 0.10,
      cumulation: ['EU', 'CL'],
      regionalValueContent: 0.40
    },
    effectiveDate: '2025-02-01',
    documentRequired: true
  },

  // Sistema de Preferencias Generalizadas (SPG). Los paises salen de la composicion
  // oficial de los grupos del TARIC, con sus fechas (gruposSpg.json): Kenia e Indonesia
  // dejan de ser beneficiarios el 31-12-2026. Antes eran listas escritas a mano.
  // Prueba de origen (RE 2015/2447): art. 78, el SPG se aplica a mercancias de un
  // exportador registrado (REX) o, en envios de hasta 6.000 EUR, de cualquier
  // exportador; art. 79, registro REX en los beneficiarios desde 2017; art. 92 y
  // anexo 22-07, comunicacion sobre el origen. Access2Markets (SPG): desde el
  // 30-6-2020 (31-12-2020 por la COVID, Rgto. 2020/750) ya no se acepta el Form A;
  // la comunicacion vale 12 meses desde su extension (art. 99 RE 2015/2447).
  'GSP': {
    name: 'Generalized System of Preferences',
    type: 'GSP',
    get countries() { return paisesDelGrupoSpg('2020'); },
    certificate: SPG_PROOF,
    proofKind: 'exporter_declaration',
    get legalBasis() { return baseLegalSpg(); },
    proofValidity: SPG_PROOF_VALIDITY,
    exporterThreshold: { eur: UMBRAL_EXPORTADOR_EUR, accreditation: 'rex' },
    originRules: {
      general: 'Value-added 50% minimum',
      tolerance: 0.15,
      cumulation: ['GSP', 'EU'],
      regionalValueContent: 0.50
    },
    effectiveDate: '1971-01-01',
    documentRequired: true
  },

  'GSP_PLUS': {
    name: 'GSP+ (Special incentive arrangement)',
    type: 'GSP+',
    get countries() { return paisesDelGrupoSpg('2027'); },
    certificate: SPG_PROOF,
    proofKind: 'exporter_declaration',
    get legalBasis() { return baseLegalSpg(); },
    proofValidity: SPG_PROOF_VALIDITY,
    exporterThreshold: { eur: UMBRAL_EXPORTADOR_EUR, accreditation: 'rex' },
    originRules: {
      general: 'Value-added 50% minimum',
      tolerance: 0.15,
      cumulation: ['GSP', 'EU'],
      regionalValueContent: 0.50
    },
    effectiveDate: '2009-01-01',
    documentRequired: true
  },

  'EBA': {
    name: 'Everything But Arms (EBA)',
    type: 'EBA',
    // Camboya tiene retiradas las preferencias para parte de sus productos.
    get countries() { return paisesDelGrupoSpg('2005'); },
    certificate: SPG_PROOF,
    proofKind: 'exporter_declaration',
    get legalBasis() { return baseLegalSpg(); },
    proofValidity: SPG_PROOF_VALIDITY,
    exporterThreshold: { eur: UMBRAL_EXPORTADOR_EUR, accreditation: 'rex' },
    originRules: {
      general: 'Value-added 50% minimum',
      tolerance: 0.15,
      cumulation: ['LDC', 'EU'],
      regionalValueContent: 0.50
    },
    effectiveDate: '2001-03-05',
    documentRequired: true
  },

  // Pan-Euro-Med
  'PAN_EURO_MED': {
    name: 'Pan-Euro-Mediterranean',
    type: 'PEM',
    // Turquia no va aqui: es una union aduanera con A.TR (ver EU-TURKEY).
    countries: ['NO', 'CH', 'IS', 'MK', 'RS', 'ME', 'AL', 'BA', 'XK', 'IL', 'PS', 'JO', 'EG', 'TN', 'MA', 'DZ'],
    certificate: 'EUR.1 / EUR-MED',
    proofKind: 'certificate',
    originRules: {
      general: 'Diagonal cumulation',
      tolerance: 0.10,
      cumulation: ['EU', 'EFTA', 'Turkey', 'Western Balkans', 'Mediterranean'],
      regionalValueContent: 0.45
    },
    effectiveDate: '1997-01-01',
    documentRequired: true
  },

  // AEAT, Acuerdos_UE.pdf (Turquia): union aduanera para industriales con A.TR
  // (Decision 1/95); EUR.1 para productos CECA y agricolas (Decision 1/98).
  'EU-TURKEY': {
    name: 'EU-Turkey Customs Union',
    type: 'CU',
    countries: ['TR'],
    certificate: 'A.TR (productos industriales, unión aduanera) / EUR.1 (productos agrícolas y CECA)',
    proofKind: 'certificate',
    legalBasis: 'Decisión 1/95 del Consejo de Asociación (DOUE L 35 de 13-2-1996); Decisión 1/98 (agrícolas)',
    originRules: {
      general: 'A.TR acredita la libre práctica, no el origen (industriales); EUR.1 con reglas de origen para agrícolas y CECA',
      tolerance: 0.10,
      cumulation: ['EU', 'TR'],
      regionalValueContent: 0.45
    },
    effectiveDate: '1995-12-31',
    documentRequired: true
  }
};

// Reglas de origen por capítulo TARIC (simplificadas)
const ORIGIN_RULES_BY_CHAPTER = {
  // Ejemplo: Productos agrícolas
  '01-24': {
    rule: 'WO', // Wholly Obtained
    description: 'Wholly obtained in a single country'
  },

  // Textiles y confección
  '50-63': {
    rule: 'CC', // Change of Chapter
    description: 'All non-originating materials must undergo change of tariff chapter',
    additional: 'May require two-stage processing'
  },

  // Productos químicos
  '28-38': {
    rule: 'CTH', // Change of Tariff Heading
    description: 'Change of tariff heading + maxNM 50%',
    valueAdded: 0.50
  },

  // Maquinaria y electrónica
  '84-85': {
    rule: 'RVC', // Regional Value Content
    description: 'RVC 45% minimum',
    valueAdded: 0.45
  },

  // Vehículos
  '87': {
    rule: 'RVC',
    description: 'RVC 45% minimum + specific rules for engines',
    valueAdded: 0.45,
    additional: 'Engine and transmission must be originating'
  }
};

class PreferencesService {
  constructor() {
    logger.info('[PreferencesService] Initialized');
  }

  /**
   * Determinar si una operación califica para preferencias
   * @param {Object} operation - Datos de la operación
   * @param {{ aeatCaida?: boolean }} [opciones] - aeatCaida: quien llama ya ha visto que la AEAT no responde
   * @returns {Object} Análisis de elegibilidad preferencial
   */
  async checkEligibility(operation, { aeatCaida = false } = {}) {
    logger.info(`[PreferencesService] Checking eligibility for origin: ${operation.originCountry}`);

    const result = {
      eligible: false,
      agreements: [],
      recommended: null,
      savings: 0,
      // Tipos reales del Arancel Integrado de la AEAT para el codigo y el origen
      // (primera mercancia; `rates` lleva el detalle de cada una). null = no se sabe.
      standardRate: null,
      preferentialRate: null,
      preferenceMeasure: null,
      aeatAvailable: false,
      rates: [],
      requirements: [],
      warnings: []
    };

    try {
      // Buscar acuerdos aplicables
      const applicableAgreements = this.findApplicableAgreements(operation.originCountry);

      if (applicableAgreements.length === 0) {
        result.warnings.push({
          code: 'NO_AGREEMENTS',
          message: `No hay acuerdos preferenciales con ${operation.originCountry}`
        });
        return result;
      }

      // Tipo general y preferencial reales de la AEAT. Antes cada acuerdo llevaba
      // `preferentialRate: 0` fijo, asi que la pantalla anunciaba 0 % y un ahorro
      // del 100 % del arancel para cualquier codigo, tuviera o no preferencia.
      const tarifa = await this.getAeatRates(operation, { aeatCaida });
      result.standardRate = tarifa.standardRate;
      result.preferentialRate = tarifa.preferentialRate;
      result.preferenceMeasure = tarifa.preferenceMeasure;
      result.aeatAvailable = tarifa.aeatAvailable;
      result.rates = tarifa.rates;
      result.warnings.push(...tarifa.warnings);

      // Evaluar cada acuerdo
      for (const agreement of applicableAgreements) {
        const evaluation = this.evaluateAgreement(operation, agreement, tarifa);

        if (evaluation.qualifies) {
          result.eligible = true;
          result.agreements.push({
            key: agreement.key,
            name: agreement.name,
            type: agreement.type,
            certificate: agreement.certificate,
            proofKind: agreement.proofKind || 'certificate',
            legalBasis: agreement.legalBasis || null,
            proofValidity: agreement.proofValidity || null,
            exporterThreshold: agreement.exporterThreshold || null,
            exporterNote: agreement.exporterNote || null,
            savings: evaluation.savings,
            qualifies: true,
            conditions: evaluation.conditions
          });
        }
      }

      // Si la AEAT contesta que el codigo paga arancel desde ese origen y no hay
      // ninguna preferencia, el acuerdo existe pero no cubre esta mercancia.
      // Y si el codigo no existe, no hay mercancia de la que afirmar nada.
      if (tarifa.noPreference || tarifa.codeNotFound) {
        result.eligible = false;
      }

      // Recomendar mejor acuerdo
      if (result.agreements.length > 0) {
        result.recommended = result.agreements.reduce((best, current) =>
          (current.savings || 0) > (best.savings || 0) ? current : best
        );

        result.savings = result.recommended.savings;
        result.requirements = this.getRequirements(result.recommended);
      }

    } catch (error) {
      logger.error('[PreferencesService] Error in checkEligibility:', error);
      result.warnings.push({
        code: 'ERROR',
        message: error.message
      });
    }

    return result;
  }

  /**
   * Tipos general (medida 103) y preferencial (medidas 1xx del origen) de cada
   * mercancia segun el Arancel Integrado de la AEAT, y el ahorro real.
   * Si la AEAT no responde para alguna mercancia, el ahorro es null (desconocido):
   * nunca se supone un 0 %.
   * @returns {Promise<{standardRate: number|null, preferentialRate: number|null,
   *   preferenceMeasure: string|null, aeatAvailable: boolean, noPreference: boolean,
   *   savings: number|null, rates: object[], warnings: object[]}>}
   */
  async getAeatRates(operation, { aeatCaida = false } = {}) {
    const origen = String(operation.originCountry || '').toUpperCase();
    const goods = (operation.goods || []).filter(g => g && g.taricCode);
    const rates = [];

    // Cada intento con la AEAT caida tarda 20 s: tras el primer fallo no se insiste.
    let caida = aeatCaida;
    for (const good of goods) {
      const rate = await this.getAeatRateForGood(good, origen, caida);
      caida = caida || rate.motivo === 'consulta';
      rates.push(rate);
    }

    const warnings = rates
      .filter(r => r.error || r.noPreference)
      .map(r => (r.error
        ? {
          code: 'AEAT_NO_DISPONIBLE',
          // Prueba del 17/11/2026: un código inexistente o con derechos
          // específicos salía como «no se pudo consultar… inténtelo más tarde».
          message: MENSAJES_AEAT[r.motivo] ? MENSAJES_AEAT[r.motivo](r) : MENSAJES_AEAT.consulta(r)
        }
        : {
          code: 'SIN_PREFERENCIA_AEAT',
          message: r.soloContingente
            ? `Para ${r.taricCode} con origen ${origen} la AEAT solo recoge preferencia dentro de un contingente o con un destino especial: sin saldo o autorización se aplica el derecho de terceros países (${r.standardRate} %).`
            : `La AEAT no recoge preferencia arancelaria para ${r.taricCode} con origen ${origen}: se aplica el derecho de terceros países (${r.standardRate} %).`
        }));

    const aeatAvailable = rates.length > 0 && rates.every(r => !r.error);
    const savings = aeatAvailable ? redondear(rates.reduce((sum, r) => sum + r.savings, 0)) : null;
    const first = rates[0] || {};

    return {
      standardRate: first.standardRate ?? null,
      preferentialRate: first.preferentialRate ?? null,
      preferenceMeasure: first.preferenceMeasure ?? null,
      aeatAvailable,
      codeNotFound: rates.length > 0 && rates.every(r => r.motivo === 'codigo'),
      noPreference: aeatAvailable && rates.every(r => r.noPreference),
      savings,
      rates,
      warnings
    };
  }

  /** Consulta la AEAT para una mercancia y calcula su ahorro. */
  async getAeatRateForGood(good, origen, aeatCaida = false) {
    const base = {
      taricCode: good.taricCode,
      standardRate: null,
      preferentialRate: null,
      preferenceMeasure: null,
      savings: null,
      noPreference: false
    };
    if (aeatCaida) return { ...base, error: 'la AEAT no responde', motivo: 'consulta' };
    let resultado;
    try {
      resultado = await consultarArancelIntegrado({ codigo: good.taricCode, origen });
    } catch (error) {
      logger.warn(`[PreferencesService] Arancel Integrado AEAT no disponible para ${good.taricCode}: ${error.message}`);
      return { ...base, error: error.message, motivo: 'consulta' };
    }
    if (!resultado?.existe) {
      return { ...base, error: 'el código no existe en el Arancel Integrado', motivo: 'codigo' };
    }

    const { general, preferencias, sinPorcentaje } = tiposAeat(resultado);
    if (general === null) {
      return { ...base, error: 'la AEAT no da un derecho de terceros países en porcentaje para este código', motivo: 'sin_porcentaje' };
    }
    // Si hay varias preferencias para el origen, la mas favorable (la agente
    // decide cual aplicar con su prueba de origen).
    // Un contingente no cuenta como ahorro: depende de que quede saldo.
    const mejor = preferencias.filter(esPreferenciaDirecta).reduce((min, p) => (min === null || p.tipo < min.tipo ? p : min), null);
    if (!mejor && sinPorcentaje) {
      return { ...base, standardRate: general, error: 'la preferencia no tiene un porcentaje fijo', motivo: 'preferencia_sin_porcentaje', medidas: sinPorcentaje };
    }
    if (!mejor) {
      return { ...base, standardRate: general, savings: 0, noPreference: general > 0, ...(preferencias.length > 0 ? { soloContingente: true } : {}) };
    }
    const value = Number(good.customsValue) || 0;
    return {
      ...base,
      standardRate: general,
      preferentialRate: mejor.tipo,
      preferenceMeasure: mejor.codigo,
      savings: redondear(Math.max(0, value * (general - mejor.tipo) / 100))
    };
  }

  /**
   * Encontrar acuerdos aplicables para un país
   */
  findApplicableAgreements(countryCode) {
    const agreements = [];

    for (const [key, agreement] of Object.entries(PREFERENTIAL_AGREEMENTS)) {
      if (agreement.countries.includes(countryCode)) {
        agreements.push({ key, ...agreement });
      }
    }

    return agreements;
  }

  /**
   * Evaluar si operación califica bajo un acuerdo específico.
   * El ahorro es el de la AEAT (`tarifa`), no un tipo fijo del acuerdo.
   */
  evaluateAgreement(operation, agreement, tarifa = {}) {
    const evaluation = {
      qualifies: false,
      savings: 0,
      conditions: [],
      issues: []
    };

    // 1. Verificar reglas de origen
    const originCheck = this.checkOriginRules(operation, agreement);

    if (!originCheck.complies) {
      evaluation.issues.push(...originCheck.issues);
      return evaluation;
    }

    evaluation.conditions.push(...originCheck.conditions);

    // 2. Ahorro arancelario real (null si la AEAT no ha respondido)
    evaluation.savings = tarifa.savings === undefined ? null : tarifa.savings;
    if (tarifa.preferentialRate !== null && tarifa.preferentialRate !== undefined) {
      evaluation.conditions.push({
        type: 'preferential',
        rate: tarifa.preferentialRate,
        measure: tarifa.preferenceMeasure,
        source: 'AEAT · Arancel Integrado'
      });
    }

    // 3. Verificar cumplimiento documental
    if (agreement.documentRequired) {
      evaluation.conditions.push({
        type: 'document',
        required: agreement.certificate,
        description: `Prueba de origen: ${agreement.certificate}`
      });
    }

    evaluation.qualifies = evaluation.issues.length === 0;

    return evaluation;
  }

  /**
   * Verificar reglas de origen
   */
  checkOriginRules(operation, agreement) {
    const check = {
      complies: true,
      conditions: [],
      issues: []
    };

    for (const good of operation.goods || []) {
      const chapter = good.taricCode?.substring(0, 2);

      // Obtener regla específica para el capítulo
      const rule = this.getOriginRule(chapter);

      // Verificar contenido regional de valor (RVC)
      if (rule?.valueAdded && good.originBreakdown && agreement.originRules.regionalValueContent) {
        const originatingValue = good.originBreakdown.originatingMaterials || 0;
        const totalValue = good.customsValue || 0;
        const rvc = originatingValue / totalValue;

        if (rvc < agreement.originRules.regionalValueContent) {
          check.complies = false;
          check.issues.push({
            good: good.description,
            issue: 'Insufficient regional value content',
            required: `${agreement.originRules.regionalValueContent * 100}%`,
            actual: `${(rvc * 100).toFixed(1)}%`
          });
        } else {
          check.conditions.push({
            type: 'rvc',
            good: good.description,
            value: `${(rvc * 100).toFixed(1)}%`,
            status: 'complies'
          });
        }
      }

      // Verificar tolerancia de materiales no originarios
      if (good.nonOriginatingContent) {
        const tolerance = good.nonOriginatingContent / (good.customsValue || 1);
        if (tolerance > agreement.originRules.tolerance) {
          check.issues.push({
            good: good.description,
            issue: 'Exceeds tolerance for non-originating materials',
            tolerance: `${agreement.originRules.tolerance * 100}%`,
            actual: `${(tolerance * 100).toFixed(1)}%`
          });
        }
      }
    }

    return check;
  }

  /**
   * Obtener regla de origen para un capítulo TARIC
   */
  getOriginRule(chapter) {
    // Buscar regla específica (simplificado)
    for (const [range, rule] of Object.entries(ORIGIN_RULES_BY_CHAPTER)) {
      if (range.includes('-')) {
        const [start, end] = range.split('-').map(Number);
        const chapterNum = parseInt(chapter);
        if (chapterNum >= start && chapterNum <= end) {
          return rule;
        }
      }
    }

    return {
      rule: 'CC',
      description: 'Change of Chapter',
      valueAdded: 0.45
    };
  }

  /**
   * Obtener requisitos para aplicar preferencia
   */
  getRequirements(agreement) {
    const requirements = [];

    // Certificado de origen
    requirements.push({
      type: 'certificate',
      name: agreement.certificate,
      description: `Prueba de origen: ${agreement.certificate}`,
      mandatory: true,
      // Validez de la prueba segun el acuerdo cuando esta verificada (p. ej. 12 meses
      // en SPG, Corea y Reino Unido); si no, el texto de siempre.
      validityPeriod: agreement.proofValidity || '10 meses desde emisión'
    });

    // Factura
    requirements.push({
      type: 'invoice',
      name: 'Commercial Invoice',
      description: 'Factura comercial con referencia al origen',
      mandatory: true
    });

    // Declaración del exportador (si aplica)
    if (agreement.certificate.includes('Statement')) {
      requirements.push({
        type: 'declaration',
        name: 'Statement on Origin',
        description: 'Declaración en factura o documento comercial',
        mandatory: true,
        thresholdEUR: agreement.type === 'FTA' ? 6000 : null
      });
    }

    // Documentación de soporte
    requirements.push({
      type: 'supporting_docs',
      name: 'Origin Supporting Documents',
      description: 'BOM, facturas de materiales, certificados de proveedores',
      mandatory: false,
      reason: 'Para verificación posterior'
    });

    return requirements;
  }

  /**
   * Validar certificado de origen
   */
  async validateCertificate(certificate) {
    const validation = {
      valid: false,
      issues: [],
      warnings: []
    };

    try {
      // Verificar tipo de certificado
      const validTypes = ['EUR.1', 'EUR-MED', 'Form A', 'Statement on Origin', 'ATR'];
      if (!validTypes.includes(certificate.type)) {
        validation.issues.push({
          field: 'type',
          message: `Tipo de certificado no válido: ${certificate.type}`
        });
      }

      // Verificar fechas
      const issuedDate = new Date(certificate.issuedDate);
      const acuerdos = this.findApplicableAgreements(String(certificate.originCountry || '').toUpperCase());
      const meses = Math.max(...acuerdos.map(a => parseInt(a.proofValidity, 10) || MESES_VALIDEZ_POR_DEFECTO),
        acuerdos.length ? 0 : MESES_VALIDEZ_POR_DEFECTO);
      const limite = new Date();
      limite.setMonth(limite.getMonth() - meses);

      if (issuedDate < limite) {
        validation.issues.push({
          field: 'issuedDate',
          message: `Certificado expirado (>${meses} meses desde emisión)`
        });
      }

      // Tipo de prueba que admite el acuerdo con ese pais: donde es una declaracion
      // del exportador (Chile, Japon, Canada, SPG...) no hay certificado que valga.
      const soloDeclaracion = acuerdos.length > 0 && acuerdos.every(a => a.proofKind === 'exporter_declaration');
      if (soloDeclaracion && validTypes.includes(certificate.type) && certificate.type !== 'Statement on Origin') {
        validation.issues.push({
          field: 'type',
          message: `${certificate.type} no es una prueba de origen válida para ${certificate.originCountry}. Se admite: ${acuerdos[0].certificate}.`
        });
      }
      if (certificate.originCountry && !acuerdos.length) {
        validation.warnings.push({
          field: 'originCountry',
          message: `LUCI no tiene ningún acuerdo preferencial con ${certificate.originCountry}: no se ha podido comprobar el tipo de prueba ni su plazo.`
        });
      }

      // Verificar campos obligatorios. La declaracion del exportador va en la factura:
      // no es un certificado numerado.
      const requiredFields = ['exporterName', 'consigneeName', 'originCountry'];
      if (certificate.type !== 'Statement on Origin') requiredFields.push('certificateNumber');
      for (const field of requiredFields) {
        if (!certificate[field]) {
          validation.issues.push({
            field,
            message: `Campo obligatorio faltante: ${field}`
          });
        }
      }

      // Verificar formato de número de certificado
      if (certificate.certificateNumber) {
        if (certificate.type === 'EUR.1' && !/^[A-Z]{2}\d{6}$/.test(certificate.certificateNumber)) {
          validation.warnings.push({
            field: 'certificateNumber',
            message: 'Formato de número EUR.1 no estándar'
          });
        }
      }

      validation.valid = validation.issues.length === 0;

    } catch (error) {
      logger.error('[PreferencesService] Error validating certificate:', error);
      validation.issues.push({
        field: 'general',
        message: error.message
      });
    }

    return validation;
  }

  /**
   * Generar recomendaciones de optimización
   */
  async generateOptimizationRecommendations(operation) {
    const recommendations = [];

    // 1. Verificar si hay acuerdos no utilizados
    const eligibility = await this.checkEligibility(operation);

    if (eligibility.eligible && eligibility.savings > 0) {
      recommendations.push({
        type: 'preference',
        priority: 'high',
        savings: eligibility.savings,
        action: `Aplicar ${eligibility.recommended.name}`,
        requirements: eligibility.requirements.map(r => r.name)
      });
    }

    // 2. Evaluar acumulación diagonal
    if (operation.materials && operation.materials.length > 0) {
      const cumulationOpportunity = this.checkCumulationOpportunity(operation);
      if (cumulationOpportunity) {
        recommendations.push({
          type: 'cumulation',
          priority: 'medium',
          description: 'Posible acumulación diagonal de origen',
          action: cumulationOpportunity.action
        });
      }
    }

    // 3. Umbral de certificación. Solo tiene sentido donde la prueba de origen es un
    // certificado (EUR.1): en CETA, Japon o Chile la prueba ya es una declaracion
    // del exportador y sugerir "en lugar de EUR.1" seria otra vez el error de la UAT.
    const customsValue = operation.goods?.reduce((sum, g) => sum + (g.customsValue || 0), 0) || 0;
    const usaCertificado = eligibility.recommended?.proofKind !== 'exporter_declaration';
    if (customsValue < 6000 && usaCertificado) {
      recommendations.push({
        type: 'documentation',
        priority: 'low',
        description: 'Valor bajo 6000 EUR',
        action: 'Puede usar declaración en factura en lugar de EUR.1'
      });
    }

    return recommendations;
  }

  /**
   * Verificar oportunidades de acumulación de origen
   */
  checkCumulationOpportunity(operation) {
    // Simplificado - detectar si materiales provienen de zona de acumulación
    const agreement = this.findApplicableAgreements(operation.originCountry)[0];

    if (!agreement || !agreement.originRules.cumulation) {
      return null;
    }

    const cumulationZone = agreement.originRules.cumulation;

    return {
      zone: cumulationZone.join(', '),
      action: `Verificar si materiales provienen de: ${cumulationZone.join(', ')}`
    };
  }

  /**
   * Obtener información de acuerdo específico
   */
  getAgreementInfo(agreementKey) {
    const agreement = PREFERENTIAL_AGREEMENTS[agreementKey];

    if (!agreement) {
      return null;
    }

    return {
      ...agreement,
      key: agreementKey,
      coverage: {
        countries: agreement.countries.length,
        tariffLines: 'All (with product-specific rules)'
      }
    };
  }

  /**
   * Listar todos los acuerdos disponibles
   */
  getAllAgreements() {
    return Object.keys(PREFERENTIAL_AGREEMENTS).map(key => ({
      key,
      name: PREFERENTIAL_AGREEMENTS[key].name,
      type: PREFERENTIAL_AGREEMENTS[key].type,
      countries: PREFERENTIAL_AGREEMENTS[key].countries.length,
      certificate: PREFERENTIAL_AGREEMENTS[key].certificate
    }));
  }
}

module.exports = new PreferencesService();
