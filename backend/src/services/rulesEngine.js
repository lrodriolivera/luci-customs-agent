/**
 * Rules Engine - Motor de Reglas Aduaneras
 * Determina automaticamente todos los requisitos para una operacion
 * basandose en: origen, destino, TARIC, valor, tipo de operacion
 *
 * STRIX AI - LUCI Customs Agent
 */

const logger = require('../config/logger');
const { consultarTipos } = require('./aeat/preferenciaCalculadora');
const IVA_GENERAL = 21;
const redondear = (n) => Math.round(n * 100) / 100;
// La preferencia, si mejora el general o este no es un porcentaje; si no, el general.
const tipoConPreferencia = (p) => (p.preferencial !== null && (p.general === null || p.preferencial < p.general) ? p.preferencial : p.general);
const exciseDutiesService = require('./exciseDutiesService');
const quotaService = require('./quotaService');
const preferencesService = require('./preferencesService');
const { sinFitosanitario } = require('./paraduanero/reglasImportacion');
const { evaluarRestricciones, sancionDePais } = require('./restriccionesOperacion');
const { paisesDelGrupoSpg } = require('./taric/gruposSpg');
const { ACUERDOS_UE } = require('./preferencias/acuerdosUe');

// Tratados de Libre Comercio y Preferencias - Ref: TARIC S.A.U. Oct 2023 + actualizaciones 2024-2026
// Fuente: Sede AEAT, EUR-Lex, BOE
const FTA_AGREEMENTS = {
  // === ACUERDOS BILATERALES UE ===
  'EU-Albania':       { countries: ['AL'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Andorra-Agri':  { countries: ['AD'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific', note: 'Solo productos agricolas' },
  'EU-Andorra-Ind':   { countries: ['AD'], type: 'customs_union', proofImport: 'T2L', proofExport: 'T2L', origin_rules: 'customs_union', note: 'Productos industriales' },
  'EU-Algeria':       { countries: ['DZ'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Bosnia':        { countries: ['BA'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Cameroon':      { countries: ['CM'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'CETA':             { countries: ['CA'], type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'REX', origin_rules: 'product_specific', note: 'Business number del exportador' },
  'EU-CeutaMelilla':  { countries: ['XC', 'XL'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  // Acuerdo Interino de Comercio UE-Chile en vigor el 1-2-2025: declaracion de origen, no EUR.1
  'EU-Chile':         { countries: ['CL'], type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'DeclaracionOrigen', origin_rules: 'product_specific' },
  'EU-Colombia':      { countries: ['CO'], type: 'fta', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Korea':         { countries: ['KR'], type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'DeclaracionOrigen', origin_rules: 'product_specific' },
  'EU-CoteDIvoire':   { countries: ['CI'], type: 'bilateral', proofImport: 'REX', proofExport: 'REX', origin_rules: 'product_specific' },
  'EU-Ecuador':       { countries: ['EC'], type: 'fta', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Egypt':         { countries: ['EG'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Georgia':       { countries: ['GE'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  // Desde el 20-8-2023, exportador registrado (DOUE C 245 de 12-7-2023)
  'EU-Ghana':         { countries: ['GH'], type: 'bilateral', proofImport: 'REX', proofExport: 'REX', origin_rules: 'product_specific' },
  'EU-Israel':        { countries: ['IL'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Jordan':        { countries: ['JO'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'JEFTA':            { countries: ['JP'], type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'DeclaracionOrigen', origin_rules: 'product_specific' },
  'EU-Kenya':         { countries: ['KE'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'REX', origin_rules: 'product_specific' },
  // Aplicacion provisional desde el 1-1-2027 (DO L 2026/2586; AEAT, 23-12-2026)
  'EU-Indonesia': {
    get countries() { return new Date().toISOString().slice(0, 10) >= '2027-01-01' ? ['ID'] : []; },
    type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'REX', origin_rules: 'product_specific', note: 'Comunicación sobre el origen de un exportador registrado en Indonesia (U083)'
  },
  'EU-Kosovo':        { countries: ['XK'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Lebanon':       { countries: ['LB'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Mexico':        { countries: ['MX'], type: 'fta', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Moldova':       { countries: ['MD'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Montenegro':    { countries: ['ME'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Morocco':       { countries: ['MA'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-NewZealand':    { countries: ['NZ'], type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'DeclaracionOrigen', origin_rules: 'product_specific' },
  'EU-NorthMacedonia':{ countries: ['MK'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EEA':              { countries: ['IS', 'LI', 'NO'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific', note: 'Productos industriales y agricolas transformados' },
  'EU-Palestine':     { countries: ['PS'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Peru':          { countries: ['PE'], type: 'fta', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Singapore':     { countries: ['SG'], type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'DeclaracionOrigen', origin_rules: 'product_specific' },
  'EU-Serbia':        { countries: ['RS'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-SouthAfrica':   { countries: ['ZA', 'BW', 'LS', 'SZ', 'NA', 'MZ'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'regional', note: 'SADC EPA' },
  'EU-Switzerland':   { countries: ['CH'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Tunisia':       { countries: ['TN'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Turkey':        { countries: ['TR'], type: 'customs_union', proofImport: 'ATR', proofExport: 'ATR', origin_rules: 'customs_union', note: 'Union aduanera productos industriales; EUR.1 para agricolas' },
  'EU-UK':            { countries: ['GB'], type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'DeclaracionOrigen', origin_rules: 'product_specific', note: 'TCA - Exportador registrado REX' },
  'EU-Ukraine':       { countries: ['UA'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Vietnam':       { countries: ['VN'], type: 'fta', proofImport: 'EUR.1', proofExport: 'REX', origin_rules: 'product_specific' },
  // Centroamerica
  'EU-CentralAmerica': { countries: ['GT', 'HN', 'NI', 'SV', 'CR', 'PA'], type: 'fta', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-CARIFORUM':     { countries: ACUERDOS_UE['EU-CARIFORUM'].countries, type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-ESA':           { countries: ACUERDOS_UE['EU-ESA'].countries, type: 'bilateral', proofImport: 'EUR.1', proofExport: 'REX', origin_rules: 'product_specific', note: 'Madagascar y Seychelles: declaración de un exportador registrado, no EUR.1' },
  'EU-Pacific':       { countries: ACUERDOS_UE['EU-PACIFIC'].countries, type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  'EU-Faroe':         { countries: ['FO'], type: 'bilateral', proofImport: 'EUR.1', proofExport: 'EUR.1', origin_rules: 'product_specific' },
  // San Marino
  'EU-SanMarino':     { countries: ['SM'], type: 'customs_union', proofImport: 'T2L', proofExport: 'T2L', origin_rules: 'customs_union' },
  // Acuerdo Interino de Comercio UE-Mercosur: aplicacion provisional desde el 1-5-2026
  // (DO L 2026/868). Declaracion de origen, arts. 3.16 y 3.17 (DO L 2026/184), no EUR.1.
  'EU-MERCOSUR':      { countries: ['AR', 'BR', 'UY', 'PY'], type: 'fta', proofImport: 'DeclaracionOrigen', proofExport: 'DeclaracionOrigen', origin_rules: 'product_specific', note: 'Se aplica provisionalmente desde el 1 de mayo de 2026. En la importación también vale, de forma transitoria, un certificado de origen (anexo 3-D)' },

  // === SPG (Sistema de Preferencias Generalizadas) ===
  'GSP': {
    get countries() { return paisesDelGrupoSpg('2020'); },
    type: 'gsp',
    proofImport: 'REX',
    proofExport: 'REX',
    origin_rules: 'simple',
    note: 'Comunicación sobre el origen de un exportador registrado (REX); el Form A ya no se acepta'
  },
  'GSP_PLUS': {
    get countries() { return paisesDelGrupoSpg('2027'); },
    type: 'gsp_plus',
    proofImport: 'REX',
    proofExport: 'REX',
    origin_rules: 'simple',
    note: 'Preferencia adicional por compromisos DDHH/laborales/medioambientales'
  },
  'EBA': {
    get countries() { return paisesDelGrupoSpg('2005'); },
    type: 'eba',
    proofImport: 'REX',
    proofExport: 'REX',
    origin_rules: 'simple',
    note: 'Todo Menos Armas - Paises menos adelantados (0% arancel excepto armas)'
  }
};

// Productos de doble uso (exportacion controlada)
const DUAL_USE_CHAPTERS = ['28', '29', '30', '84', '85', '90', '93'];

// Productos prohibidos/restringidos por TARIC
const RESTRICTED_PRODUCTS = {
  // Armas y municiones
  '93': { restriction: 'prohibited', authority: 'Defensa', permit: 'required' },

  // Explosivos
  '3601': { restriction: 'prohibited', authority: 'Industria', permit: 'required' },
  '3602': { restriction: 'prohibited', authority: 'Industria', permit: 'required' },

  // Drogas y estupefacientes
  '1211': { restriction: 'controlled', authority: 'AEMPS', permit: 'conditional' },
  '2939': { restriction: 'controlled', authority: 'AEMPS', permit: 'required' },

  // Productos químicos peligrosos
  '2804': { restriction: 'controlled', authority: 'MITERD', permit: 'conditional' },
  '2811': { restriction: 'controlled', authority: 'MITERD', permit: 'conditional' },

  // Residuos
  '3825': { restriction: 'controlled', authority: 'MITERD', permit: 'required' }
};

class RulesEngine {
  constructor() {
    logger.info('[RulesEngine] Initialized');
  }

  /**
   * Analisis completo de una operacion
   * @param {Object} operation - Datos de la operacion
   * @returns {Object} Analisis completo con todos los requisitos
   */
  async analyzeOperation(operation) {
    logger.info(`[RulesEngine] Analyzing operation: ${operation.type} from ${operation.originCountry}`);

    const analysis = {
      operationId: operation.id,
      timestamp: new Date(),
      summary: {
        eligible: true,
        alerts: [],
        warnings: [],
        requirements: []
      },
      tariff: null,
      preferences: null,
      quotas: [],
      controls: {
        customs: [],
        paracustoms: [],
        sanctions: null,
        dual_use: null
      },
      taxes: {
        tariff: null,
        vat: null,
        excise: null,
        total: null
      },
      documentation: [],
      permits: [],
      recommendations: []
    };

    try {
      // 1. Sanciones del origen y del destino, residuos y prohibiciones de entrada
      const restricciones = await evaluarRestricciones(operation);
      analysis.controls.sanctions = restricciones.sanctions;
      analysis.controls.restrictionDocuments = restricciones.documentos;
      analysis.summary.alerts.push(...restricciones.alerts);
      analysis.summary.warnings.push(...restricciones.warnings);
      if (restricciones.bloquea) analysis.summary.eligible = false;
      // Con un embargo no hay despacho: ni impuestos, ni preferencia, ni contingente.
      const calculaImportacion = operation.type === 'import' && !restricciones.embargo;

      const prohibidos = new Set(restricciones.prohibidos);

      // 2. Verificar productos prohibidos/restringidos
      for (const good of operation.goods || []) {
        const restriction = this.checkRestrictions(good.taricCode);
        if (restriction.restricted) {
          analysis.permits.push({
            type: restriction.restriction,
            authority: restriction.authority,
            required: restriction.permit === 'required',
            taricCode: good.taricCode,
            description: good.description
          });

          if (restriction.restriction === 'prohibited') {
            prohibidos.add(good.taricCode);
            analysis.summary.eligible = false;
            analysis.summary.alerts.push({
              severity: 'critical',
              code: 'PROHIBITED',
              message: `Producto ${good.description} prohibido - TARIC ${good.taricCode}`
            });
          }
        }
      }

      // 3. Verificar doble uso (si es exportacion)
      if (operation.type === 'export') {
        const dualUse = this.checkDualUse(operation.goods);
        if (dualUse.isDualUse) {
          analysis.controls.dual_use = dualUse;
          analysis.summary.warnings.push({
            severity: 'high',
            code: 'DUAL_USE',
            message: 'Posible producto de doble uso: compruebe si figura en el anexo I del Reglamento (UE) 2021/821 y necesita licencia de exportación'
          });
        }
      }

      // 4. Calcular aranceles aplicables
      if (calculaImportacion) {
        analysis.tariff = await this.calculateTariff(operation);
        analysis.taxes = await this.calculateTaxes(operation, analysis.tariff);
        for (const { taricCode, adicionales } of analysis.tariff.porPartida) {
          if (adicionales.length === 0) continue;
          analysis.summary.warnings.push({
            severity: 'high',
            code: 'ADDITIONAL_DUTY_NOT_INCLUDED',
            message: `${taricCode} tiene derechos antidumping o compensatorios para este origen (` +
              `${adicionales.map((a) => [a.codigo, a.derecho].filter(Boolean).join(': ')).join('; ')}) y no están incluidos en el total: ` +
              'compruebe el que corresponde al fabricante antes de declarar.'
          });
        }
        for (const { taricCode, excise } of analysis.taxes.excise.items || []) {
          if (!excise?.category || !excise.error) continue;
          analysis.summary.warnings.push({
            severity: 'high',
            code: 'EXCISE_NOT_CALCULATED',
            message: `${taricCode} está sujeto a impuestos especiales (${excise.categoryName}) y no está incluido en el total: ` +
              'calcúlelo en «Impuestos Especiales» con los datos que pide cada producto.'
          });
        }
      }

      // Una mercancia prohibida no se despacha: ni ahorro ni contingente que recomendar.
      const conVentajas = (operation.goods || []).filter((good) => !prohibidos.has(good.taricCode));
      const ofreceVentajas = calculaImportacion && (conVentajas.length > 0 || prohibidos.size === 0);
      if (!ofreceVentajas) delete analysis.taxes.conPreferencia;

      // 5. Verificar preferencias arancelarias (usando preferencesService completo)
      if (ofreceVentajas) {
        try {
          const eligibility = await preferencesService.checkEligibility(
            prohibidos.size > 0 ? { ...operation, goods: conVentajas } : operation,
            { aeatCaida: analysis.tariff.aeatCaida }
          );

          analysis.preferences = {
            available: eligibility.eligible,
            agreements: eligibility.agreements,
            recommended: eligibility.recommended,
            certificate: eligibility.recommended?.certificate || (eligibility.agreements[0]?.certificate),
            // Tipo preferencial real de la AEAT (null si no se pudo consultar)
            preferential: eligibility.preferentialRate ?? null,
            savings: eligibility.savings || 0,
            requirements: eligibility.requirements || [],
            warnings: eligibility.warnings || []
          };

          if (analysis.preferences.available && analysis.preferences.savings > 0) {
            analysis.recommendations.push({
              type: 'cost_saving',
              message: `Preferencia arancelaria disponible: ahorro de ${analysis.preferences.savings.toFixed(2)} EUR`,
              action: analysis.preferences.certificate ? 'Solicitar certificado ' + analysis.preferences.certificate : null,
              agreement: analysis.preferences.recommended?.name
            });
          }

          // Add any warnings from preferences check
          for (const warning of eligibility.warnings || []) {
            // La AEAT da preferencia aunque LUCI no tenga la ficha del acuerdo.
            const sinFicha = warning.code === 'NO_AGREEMENTS' && analysis.taxes.conPreferencia;
            analysis.summary.warnings.push({
              severity: 'medium',
              code: sinFicha ? 'AGREEMENT_NOT_DOCUMENTED' : warning.code || 'PREFERENCE_WARNING',
              message: sinFicha
                ? `La AEAT recoge una preferencia para el origen ${operation.originCountry}, pero LUCI no tiene la ficha de ese acuerdo: compruebe qué prueba de origen exige.`
                : warning.message
            });
          }
        } catch (prefError) {
          logger.warn('[RulesEngine] Error checking preferences:', prefError.message);
          // Fallback to simple check
          analysis.preferences = this.checkPreferences(operation);
        }
      }

      // 5.5. Verificar contingentes arancelarios
      //
      // Se informa de que existe contingente y de la fecha del saldo, pero NO se
      // calcula aqui ningun ahorro: el tipo dentro del contingente no lo publica
      // el sistema de contingentes (esta en la medida de TARIC del codigo y el
      // origen concretos) y este motor no lo tiene. La version anterior leia un
      // `duty.savings` que salia de un catalogo cableado.
      if (ofreceVentajas) {
        for (const good of conVentajas) {
          const quotaCheck = await quotaService.checkQuotaAvailability(
            good.taricCode,
            operation.originCountry,
            good.quantity || 0,
            good.unit || 'kg'
          );

          if (!quotaCheck.found || !quotaCheck.quotas.length) continue;

          analysis.quotas.push(...quotaCheck.quotas.map(q => ({
            ...q,
            product: good.description,
            taricCode: good.taricCode
          })));

          const bestQuota = quotaCheck.quotas[0];

          // Si la coincidencia es por prefijo, el contingente esta definido para
          // subdivisiones mas especificas y puede no cubrir la mercancia
          // declarada: decir "existe contingente PARA este codigo" afirmaria una
          // cobertura que no se ha comprobado.
          const porPrefijo = bestQuota.codeMatch === 'prefijo';
          const mensajeQuota = porPrefijo
            ? `Hay un contingente arancelario (${bestQuota.orderNumber}) en subdivisiones de ` +
              `${good.taricCode}. Comprobar en la consulta oficial si cubre el código TARIC ` +
              'exacto de la mercancia, y el saldo y el tipo aplicable antes de declararlo.'
            : `Existe contingente arancelario ${bestQuota.orderNumber} para ${good.taricCode}. ` +
              'Comprobar el saldo y el tipo aplicable en la consulta oficial antes de declararlo.';

          analysis.recommendations.push({
            type: 'quota_available',
            message: mensajeQuota,
            action: porPrefijo
              ? `Comprobar el ámbito del contingente ${bestQuota.orderNumber} antes de consignarlo`
              : `Consignar el número de orden ${bestQuota.orderNumber} si procede`,
            quota: bestQuota.orderNumber,
            codeMatch: bestQuota.codeMatch || null,
            // El ahorro no se afirma sin los dos tipos: decirlo es mas util que
            // dar una cifra sin respaldo.
            savings: null,
            balanceSyncedAt: bestQuota.volume.syncedAt
          });

          // La criticidad es la que declara TARIC, no un umbral calculado aqui.
          if (bestQuota.critical) {
            analysis.summary.warnings.push({
              severity: 'medium',
              code: 'QUOTA_CRITICAL',
              message: `TARIC marca el contingente ${bestQuota.orderNumber} como critico: ` +
                'puede agotarse antes de que se admita la declaracion'
            });
          }

          if (bestQuota.volume.balanceStale) {
            analysis.summary.warnings.push({
              severity: 'medium',
              code: 'QUOTA_BALANCE_STALE',
              message: `El saldo del contingente ${bestQuota.orderNumber} es de ` +
                `${bestQuota.volume.syncedAt || 'fecha desconocida'}: comprobarlo en la fuente oficial`
            });
          }
        }
      }

      // 6. Determinar controles paraduaneros
      analysis.controls.paracustoms = await this.determineParacustomsControls(operation);

      // 7. Documentacion requerida
      analysis.documentation = this.determineDocumentation(operation, analysis);

      // 8. Generar resumen de requisitos
      analysis.summary.requirements = this.generateRequirementsSummary(analysis);

      logger.info(`[RulesEngine] Analysis complete: ${analysis.summary.requirements.length} requirements`);

    } catch (error) {
      logger.error('[RulesEngine] Error in analysis:', error);
      analysis.summary.alerts.push({
        severity: 'error',
        code: 'ANALYSIS_ERROR',
        message: error.message
      });
    }

    return analysis;
  }

  /**
   * Verificar si pais tiene sanciones
   */
  checkSanctions(countryCode) {
    return sancionDePais(countryCode);
  }

  /**
   * Verificar productos restringidos
   */
  checkRestrictions(taricCode) {
    if (!taricCode) {
      return { restricted: false };
    }

    const chapter = taricCode.substring(0, 2);
    const heading = taricCode.substring(0, 4);

    // Verificar por codigo especifico
    if (RESTRICTED_PRODUCTS[heading]) {
      return {
        restricted: true,
        ...RESTRICTED_PRODUCTS[heading]
      };
    }

    // Verificar por capitulo
    if (RESTRICTED_PRODUCTS[chapter]) {
      return {
        restricted: true,
        ...RESTRICTED_PRODUCTS[chapter]
      };
    }

    return { restricted: false };
  }

  /**
   * Verificar productos de doble uso
   */
  checkDualUse(goods) {
    const dualUseGoods = [];

    for (const good of goods || []) {
      const chapter = good.taricCode?.substring(0, 2);
      if (DUAL_USE_CHAPTERS.includes(chapter)) {
        dualUseGoods.push({
          taricCode: good.taricCode,
          description: good.description,
          chapter
        });
      }
    }

    return {
      isDualUse: dualUseGoods.length > 0,
      goods: dualUseGoods,
      requiresLicense: dualUseGoods.length > 0,
      authority: 'MINCOTUR',
      licenseType: 'Dual Use Export License'
    };
  }

  /**
   * Arancel de cada partida con los tipos del Arancel Integrado de la AEAT
   * (UAT 17/11/2026: cerezas de Chile salian con tipos fijos por capitulo).
   *
   * Se aplica el general: la preferencia exige prueba de origen y se muestra
   * como opcion. Un derecho que no es un porcentaje (por peso, precio de
   * entrada) queda pendiente. Si la AEAT no responde, el tipo estimado por
   * capitulo, y se dice.
   */
  async calculateTariff(operation) {
    const porPartida = [];
    let aeatResponde = true;
    for (const good of operation.goods || []) {
      const origen = operation.originCountry;
      let tipos = null;
      try {
        // Si ya ha fallado una vez no se insiste: cada intento puede tardar 20 s.
        tipos = aeatResponde ? await consultarTipos(good.taricCode, origen) : null;
      } catch (error) {
        aeatResponde = false;
        logger.warn(`[RulesEngine] Arancel Integrado AEAT no disponible para ${good.taricCode}/${origen}: ${error.message}`);
      }
      porPartida.push({
        taricCode: good.taricCode,
        valor: Number(good.customsValue) || 0,
        // 'codigo': la AEAT no lo tiene (o le faltan digitos u origen); 'consulta': no responde.
        estimado: tipos ? null : (aeatResponde ? 'codigo' : 'consulta'),
        general: tipos ? tipos.general : redondear(this.getTariffRate(good.taricCode) * 100),
        derechoTexto: tipos?.derechoTexto ?? null,
        preferencial: tipos?.preferencial ?? null,
        medida: tipos?.medida ?? null,
        iva: tipos?.iva ?? null,
        adicionales: tipos?.adicionales ?? []
      });
    }

    const derecho = (tipoDe) => redondear(porPartida.reduce((suma, p) => suma + p.valor * (tipoDe(p) ?? 0) / 100, 0));
    const standard = derecho((p) => p.general);
    const preferential = derecho(tipoConPreferencia);
    return {
      standard,
      preferential,
      applied: standard,
      savings: redondear(Math.max(0, standard - preferential)),
      currency: 'EUR',
      fuente: porPartida.some((p) => p.estimado) ? 'estimado' : 'AEAT',
      aeatCaida: !aeatResponde,
      estimados: porPartida.filter((p) => p.estimado).map((p) => ({ taricCode: p.taricCode, motivo: p.estimado })),
      pendientes: porPartida.filter((p) => p.general === null).map((p) => ({ taricCode: p.taricCode, derecho: p.derechoTexto })),
      porPartida
    };
  }

  /**
   * Obtener tasa arancelaria por TARIC (simplificado)
   */
  getTariffRate(taricCode) {
    if (!taricCode) return 0.05;

    const chapter = taricCode.substring(0, 2);

    // Tasas simplificadas por capitulo
    const rates = {
      '01': 0.15, '02': 0.15, '03': 0.12, '04': 0.15,
      '07': 0.14, '08': 0.12, '09': 0.09,
      '50': 0.12, '51': 0.12, '52': 0.12, '61': 0.12, '62': 0.12,
      '84': 0.03, '85': 0.03, '90': 0.03,
      '87': 0.10
    };

    return rates[chapter] || 0.05;
  }

  /**
   * Calcular impuestos (IVA, excise)
   */
  async calculateTaxes(operation, tariff) {
    const partidas = tariff.porPartida || [];
    const customsValue = operation.goods.reduce((sum, g) => sum + (Number(g.customsValue) || 0), 0);

    // Calcular impuestos especiales usando el servicio completo
    const exciseDuties = exciseDutiesService.calculateTotalExciseDuties(operation.goods || []);

    // IVA de cada partida con su tipo de la AEAT (cerezas 4 %); 21 % si no se sabe.
    // La base incluye el arancel y los impuestos especiales (art. 83.Uno de la Ley 37/1992).
    const especialDe = (i) => {
      const excise = exciseDuties.items?.[i]?.excise;
      return excise?.applicable ? Number(excise.amount) || 0 : 0;
    };
    const ivaCon = (tipoDe) => redondear(partidas.reduce((suma, p, i) =>
      suma + (p.valor * (1 + (tipoDe(p) ?? 0) / 100) + especialDe(i)) * (p.iva ?? IVA_GENERAL) / 100, 0));
    const tiposIva = [...new Set(partidas.map((p) => p.iva ?? IVA_GENERAL))];
    // Sin desglose por partida (solo el arancel ya calculado), el tipo general sobre el total.
    const iva = partidas.length > 0
      ? ivaCon((p) => p.general)
      : redondear((customsValue + tariff.applied + exciseDuties.total) * IVA_GENERAL / 100);

    // La otra opcion: con la preferencia del origen (exige prueba de origen). Solo
    // si se conoce el tipo de todas las partidas y alguna paga menos.
    const seConoceTodo = partidas.every((p) => tipoConPreferencia(p) !== null);
    const algunaMejora = partidas.some((p) => p.preferencial !== null && (p.general === null || p.preferencial < p.general));
    const ivaPreferencia = ivaCon(tipoConPreferencia);

    return {
      customsValue,
      tariff: tariff.applied,
      taxableBase: redondear(customsValue + tariff.applied + exciseDuties.total),
      vat: {
        // Fraccion (0.04) si todas las partidas llevan el mismo tipo; null si son distintos.
        rate: tiposIva.length <= 1 ? (tiposIva[0] ?? IVA_GENERAL) / 100 : null,
        amount: iva
      },
      excise: {
        applicable: exciseDuties.total > 0,
        amount: exciseDuties.total,
        breakdown: exciseDuties.byCategory,
        items: exciseDuties.items
      },
      total: redondear(tariff.applied + iva + exciseDuties.total),
      fuente: tariff.fuente,
      pendientes: tariff.pendientes || [],
      estimados: tariff.estimados || [],
      ...(seConoceTodo && algunaMejora ? {
        conPreferencia: {
          tariff: tariff.preferential,
          vat: ivaPreferencia,
          total: redondear(tariff.preferential + ivaPreferencia + exciseDuties.total),
          medidas: [...new Set(partidas.map((p) => p.medida).filter(Boolean))]
        }
      } : {})
    };
  }

  /**
   * Verificar impuestos especiales (delegado al servicio completo)
   */
  checkExciseDuty(taricCode) {
    return exciseDutiesService.detectExciseProduct(taricCode);
  }

  /**
   * Verificar preferencias arancelarias disponibles
   */
  checkPreferences(operation) {
    const origin = operation.originCountry;
    const preferences = {
      available: false,
      agreements: [],
      proofOfOrigin: [],
      certificate: null,
      preferential: 0,
      savings: 0
    };

    // Buscar acuerdos aplicables por pais de origen
    for (const [name, agreement] of Object.entries(FTA_AGREEMENTS)) {
      if (agreement.countries.includes(origin)) {
        preferences.available = true;
        const entry = {
          name,
          type: agreement.type,
          originRules: agreement.origin_rules,
          proofImport: agreement.proofImport || 'EUR.1',
          proofExport: agreement.proofExport || 'EUR.1'
        };
        if (agreement.note) entry.note = agreement.note;
        preferences.agreements.push(entry);

        // Recopilar pruebas de origen necesarias (sin duplicados)
        const proof = agreement.proofImport || 'EUR.1';
        if (!preferences.proofOfOrigin.includes(proof)) {
          preferences.proofOfOrigin.push(proof);
        }
        preferences.certificate = proof;
      }
    }

    // Enriquecer con info de Exportador Autorizado / REX si aplica
    if (preferences.agreements.some(a => a.proofImport === 'REX' || a.proofExport === 'REX')) {
      preferences.requiresREX = true;
      preferences.rexNote = 'El exportador debe estar registrado en el sistema REX (Registered Exporter) para emitir declaraciones de origen';
    }
    if (preferences.agreements.some(a => a.type === 'customs_union')) {
      preferences.customsUnion = true;
      preferences.customsUnionNote = 'Union aduanera: se utiliza certificado ATR para productos industriales o T2L para libre circulacion';
    }

    return preferences;
  }

  /**
   * Determinar controles paraduaneros. Codigos de la casilla 44 segun la lista
   * del TARIC (Comision, dic. 2026); lo que no tiene codigo lleva una clave.
   */
  async determineParacustomsControls(operation) {
    const controls = [];

    for (const good of operation.goods || []) {
      const chapter = good.taricCode?.substring(0, 2);

      // Controles veterinarios (capitulos 01-05)
      if (['01', '02', '03', '04', '05'].includes(chapter)) {
        controls.push({
          type: 'veterinary',
          authority: 'MAPA',
          required: true,
          // Medida 410 del TARIC: el documento común de entrada y, además, el certificado
          // oficial del país de origen, que no tiene código en la casilla 44.
          documents: [chapter === '01'
            ? 'C640 - Documento Sanitario Común de Entrada para animales (DSCE-A)'
            : 'N853 - Documento Sanitario Común de Entrada para productos (DSCE-P)', 'CERT-SANITARIO - Certificado Veterinario'],
          taricCode: good.taricCode
        });
      }

      // Controles fitosanitarios (capitulos 06-14)
      if (['06', '07', '08', '10', '12'].includes(chapter) && (operation.type === 'export' || !sinFitosanitario({ taricCode: good.taricCode, originCountry: good.originCountry || operation.originCountry }))) {
        controls.push({
          type: 'phytosanitary',
          authority: 'MAPA',
          required: true,
          documents: ['N851 - Certificado Fitosanitario'],
          taricCode: good.taricCode
        });
      }

      // Controles sanitarios (alimentos procesados)
      if (['16', '19', '20', '21'].includes(chapter)) {
        controls.push({
          type: 'food_safety',
          authority: 'SANIDAD',
          required: true,
          documents: chapter === '16' ? ['N853 - Documento Sanitario Común de Entrada para productos (DSCE-P)', 'CERT-SANITARIO - Certificado Sanitario'] : ['CERT-SANITARIO - Certificado Sanitario'],
          taricCode: good.taricCode
        });
      }

      // Productos industriales (SOIVRE)
      if (['84', '85', '95'].includes(chapter)) {
        controls.push({
          type: 'industrial',
          authority: 'SOIVRE',
          required: false,
          documents: ['DOC-CE - Declaración UE de conformidad'],
          taricCode: good.taricCode
        });
      }
    }

    // Eliminar duplicados
    const uniqueControls = controls.filter((control, index, self) =>
      index === self.findIndex(c => c.type === control.type && c.authority === control.authority &&
        c.documents.join() === control.documents.join())
    );

    return uniqueControls;
  }

  /**
   * Determinar documentacion requerida
   */
  determineDocumentation(operation, analysis) {
    const restricciones = analysis.controls?.restrictionDocuments || [];
    // Con un embargo no hay lista de despacho que ofrecer: solo el motivo.
    if (analysis.controls?.sanctions?.action === 'block_operation') return restricciones;

    // Primero lo que impide despachar; despues, la documentacion basica.
    const docs = [
      ...restricciones,
      { code: 'N380', name: 'Factura Comercial', mandatory: true },
      { code: 'N703', name: 'BL/AWB', mandatory: true },
      { code: 'N730', name: 'Packing List', mandatory: true }
    ];

    // Certificado de origen si hay preferencias
    if (analysis.preferences?.available) {
      docs.push({
        code: 'C501',
        name: analysis.preferences.certificate,
        mandatory: false,
        benefit: 'Reduccion arancelaria'
      });
    }

    // Documentos de controles paraduaneros
    for (const control of analysis.controls.paracustoms || []) {
      for (const doc of control.documents || []) {
        docs.push({
          code: doc.split(' - ')[0],
          name: doc.split(' - ')[1],
          mandatory: control.required,
          authority: control.authority
        });
      }
    }

    // Permisos especiales
    for (const permit of analysis.permits || []) {
      docs.push({
        code: 'C990',
        name: `Permiso ${permit.authority}`,
        mandatory: permit.required,
        authority: permit.authority
      });
    }

    return docs;
  }

  /**
   * Generar resumen de requisitos
   */
  generateRequirementsSummary(analysis) {
    const requirements = [];

    // Requisitos de documentacion
    const mandatoryDocs = analysis.documentation.filter(d => d.mandatory);
    if (mandatoryDocs.length > 0) {
      requirements.push({
        category: 'documentation',
        count: mandatoryDocs.length,
        items: mandatoryDocs.map(d => d.name)
      });
    }

    // Controles paraduaneros
    if (analysis.controls.paracustoms.length > 0) {
      requirements.push({
        category: 'paracustoms_controls',
        count: analysis.controls.paracustoms.length,
        items: analysis.controls.paracustoms.map(c => `${c.authority} - ${c.type}`)
      });
    }

    // Permisos especiales
    const mandatoryPermits = analysis.permits.filter(p => p.required);
    if (mandatoryPermits.length > 0) {
      requirements.push({
        category: 'permits',
        count: mandatoryPermits.length,
        items: mandatoryPermits.map(p => `${p.authority} - ${p.type}`)
      });
    }

    // Impuestos especiales
    if (analysis.taxes?.excise?.applicable) {
      requirements.push({
        category: 'excise_duties',
        count: 1,
        items: [`IIEE - ${analysis.taxes.excise.type}`]
      });
    }

    return requirements;
  }

  /**
   * Obtener acuerdos comerciales aplicables a un pais
   */
  getApplicableAgreements(countryCode) {
    const agreements = [];

    for (const [name, agreement] of Object.entries(FTA_AGREEMENTS)) {
      if (agreement.countries.includes(countryCode)) {
        agreements.push({
          name,
          type: agreement.type,
          certificate: this.getCertificateType(agreement.type)
        });
      }
    }

    return agreements;
  }

  /**
   * Certificado de origen caracteristico segun el tipo de acuerdo.
   * Coherente con los proofImport de FTA_AGREEMENTS: bilateral usa EUR.1,
   * las FTA modernas declaracion de origen, GSP/EBA el sistema REX y las
   * uniones aduaneras ATR (o T2L para libre circulacion).
   */
  getCertificateType(type) {
    const certByType = {
      bilateral: 'EUR.1',
      fta: 'DeclaracionOrigen',
      gsp: 'REX',
      gsp_plus: 'REX',
      eba: 'REX',
      customs_union: 'ATR'
    };
    return certByType[type] || 'EUR.1';
  }

  /**
   * Validar si operacion cumple requisitos
   */
  async validateCompliance(operation, providedDocuments = []) {
    const analysis = await this.analyzeOperation(operation);
    const compliance = {
      compliant: true,
      missing: [],
      warnings: []
    };

    // Verificar documentos obligatorios
    const mandatoryDocs = analysis.documentation.filter(d => d.mandatory);
    for (const doc of mandatoryDocs) {
      if (!providedDocuments.includes(doc.code)) {
        compliance.compliant = false;
        compliance.missing.push({
          type: 'document',
          code: doc.code,
          name: doc.name
        });
      }
    }

    // Verificar permisos obligatorios
    const mandatoryPermits = analysis.permits.filter(p => p.required);
    for (const permit of mandatoryPermits) {
      compliance.missing.push({
        type: 'permit',
        authority: permit.authority,
        reason: permit.type
      });
    }

    return compliance;
  }
}

module.exports = new RulesEngine();
