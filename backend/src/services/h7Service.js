/**
 * H7 Declaration Service
 * Servicio para gestion de declaraciones H7 (e-commerce bajo valor)
 *
 * Funcionalidades:
 * - Creacion y validacion de declaraciones H7
 * - Procesamiento masivo de envios
 * - Validacion IOSS
 * - Integracion con transportistas
 * - Deteccion de fraude de valor
 */
const { H7Declaration, Expedition } = require('../models');
const User = require('../models/User');
const { deforestacionEnH7 } = require('./taric/deforestacion/exigencia');
const { REG_2026_382, aplicaDerechoFijo2026 } = require('../config/reg2026382');
const { tasaGestionUnion } = require('../config/tasaGestionUnion');

/**
 * Carga una expedicion comprobando que es del tenant de quien la pide.
 * Sin esto se podia crear un documento a partir del expediente de otro cliente,
 * copiando sus mercancias, valores y datos de cliente. El tenant se resuelve
 * desde el userId que la funcion ya recibe.
 */
async function _loadOwnedExpedition(expeditionId, userId) {
  const expedition = await Expedition.findById(expeditionId);
  if (!expedition) {
    throw new Error('Expediente no encontrado');
  }
  if (userId && expedition.tenantId) {
    const user = await User.findById(userId).select('tenantId').lean();
    if (user?.tenantId && String(expedition.tenantId) !== String(user.tenantId)) {
      throw new Error('Expediente no encontrado');
    }
  }
  return expedition;
}

const aeatSubmitService = require('./aeat/aeatSubmitService');
const { codigoAdicionalH7, esVentaADistancia, validarPartidasH7ParaAeat, validarPartesH7ParaAeat, normalizarGtin } = require('./aeat/h7Identificadores');
const logger = require('../config/logger');
const { conArancelDelCatalogo } = require('./arancelH7');
const { ErrorValidacion } = require('./forms/identificadorAduanero');
const { simulacionPermitida, MENSAJE_SIMULACION_NO_PERMITIDA } = require('../utils/simulacionAduanas');

const { soloCampos } = require('../utils/soloCampos');
const { CAMPOS_H7_DEL_DECLARANTE } = require('../constants/camposH7');

// Estados desde los que se puede (re)presentar: un H7 rechazado se corrige y se vuelve a enviar.
const ESTADOS_PRESENTABLES = ['draft', 'pending', 'rejected'];
// Intentos cuyo resultado en la AEAT se desconoce (pudo registrarla): reenviar
// sin comprobarlo crearia una declaracion duplicada.
const CODIGOS_RESULTADO_DESCONOCIDO = ['SIN_RESPUESTA', 'SIN_MRN'];

/**
 * Carga el documento comprobando que pertenece a quien lo pide.
 * Las escrituras pasaban el id directo al servicio sin mirar createdBy.
 * Mismo error que cuando no existe, para no confirmar ids de otra cuenta.
 * Sin userId (jobs) no se comprueba; los documentos legacy sin createdBy pasan.
 */
async function _loadOwnedH7(id, userId) {
  const doc = await H7Declaration.findById(id);
  if (!doc) {
    throw new Error('Declaracion no encontrada');
  }
  if (userId && doc.createdBy && String(doc.createdBy) !== String(userId)) {
    throw new Error('Declaracion no encontrada');
  }
  return doc;
}

/**
 * La AEAT ha rechazado el H7: estado `rejected` con el codigo y los motivos
 * literales. No se toca MRN, CSV ni canal (no los hay). Se puede corregir y
 * volver a presentar.
 */
async function _registrarRechazo(declaration, userId, aeatResult) {
  const mensaje = aeatResult.error || 'Declaracion H7 rechazada por la AEAT (sin motivo en la respuesta)';
  const errores = Array.isArray(aeatResult.errores) && aeatResult.errores.length > 0
    ? aeatResult.errores.map(e => ({ code: e.code, message: e.message, ...(e.field ? { field: e.field } : {}) }))
    : [{ code: aeatResult.code, message: mensaje }];

  declaration.status = 'rejected';
  declaration.aeatResponse = {
    code: aeatResult.code,
    message: mensaje,
    timestamp: new Date(),
    errors: errores
  };
  declaration.statusHistory.push({
    status: 'rejected',
    timestamp: new Date(),
    user: userId,
    reason: `Rechazada por la AEAT: ${mensaje}`.substring(0, 500)
  });
  await declaration.save();

  logger.warn(`[H7-SUBMIT] ${declaration.reference} rechazada por la AEAT: code=${aeatResult.code} ${mensaje}`);
  return {
    success: false,
    rejected: true,
    error: mensaje,
    aeatCode: aeatResult.code,
    errors: errores,
    rawResponse: aeatResult.rawResponse?.substring(0, 500)
  };
}

/**
 * Guarda una aceptacion de la AEAT. Si el MRN no casa con el formato del
 * modelo, se guarda igualmente sin validar: perder un MRN real dejaria la H7
 * como no presentada y se podria duplicar ante la AEAT.
 */
async function _guardarAceptacion(declaration, mrn) {
  try {
    await declaration.save();
  } catch (error) {
    if (error?.name !== 'ValidationError') throw error;
    logger.error(`[H7-SUBMIT] ${declaration.reference}: aceptada por la AEAT con MRN ${mrn}, pero no pasa la validacion del modelo (${error.message}). Se guarda sin validar.`);
    await declaration.save({ validateBeforeSave: false });
  }
}

/**
 * No hay respuesta valida de la AEAT (red, certificado, respuesta sin MRN o
 * simulada sin permiso). El estado no cambia —no se sabe si la AEAT lo registro
 * o no se presento nada—, pero queda constancia del error en aeatResponse.
 */
async function _registrarSinRespuesta(declaration, userId, mensaje, code = 'SIN_RESPUESTA') {
  declaration.aeatResponse = {
    code,
    message: mensaje,
    timestamp: new Date(),
    errors: [{ code, message: mensaje }]
  };
  await declaration.save();
  logger.error(`[H7-SUBMIT] ${declaration.reference}: ${mensaje}`);
  return { success: false, error: mensaje, aeatCode: code, errors: [{ code, message: mensaje }] };
}


// VAT rates per country
const VAT_RATES = {
  ES: { standard: 21, reduced: 10, superReduced: 4 },
  NL: { standard: 21, reduced: 9, zero: 0 },
};

// Limites y configuracion H7
const H7_CONFIG = {
  maxIntrinsicValue: 150,        // EUR
  b2bLimit: 22,                  // EUR para B2B
  vatRate: 21,                   // % IVA Espana (default)
  reducedVatRate: 10,            // % IVA reducido
  superReducedVatRate: 4,        // % IVA superreducido
  handlingFees: {
    CORREOS: 3.00,
    DHL: 0,
    UPS: 0,
    FEDEX: 0,
    TNT: 0,
    GLS: 2.50,
    SEUR: 2.50,
    MRW: 2.50,
    AMAZON: 0,
    OTHER: 2.00
  }
};

// Codigos TARIC con IVA reducido/superreducido
const REDUCED_VAT_CODES = {
  // 10% IVA
  reduced: [
    '0201', '0202', '0203', '0204', '0207',  // Carnes
    '0301', '0302', '0303', '0304',          // Pescados
    '0401', '0402', '0403', '0404', '0405', '0406',  // Lacteos
    '0701', '0702', '0703', '0704', '0705',  // Verduras
    '0801', '0802', '0803', '0804', '0805',  // Frutas
    '1001', '1002', '1003', '1004', '1005',  // Cereales
    '1901', '1902', '1904', '1905',          // Preparaciones alimenticias
    '2201',                                   // Agua
    '9401', '9403'                            // Mobiliario (algunas partidas)
  ],
  // 4% IVA
  superReduced: [
    '0401',                                   // Leche
    '1001', '1101',                           // Pan y harina
    '0407',                                   // Huevos
    '0701', '0702', '0703',                   // Verduras basicas
    '0805',                                   // Citricos
    '4901', '4902', '4903', '4904'            // Libros, periodicos
  ]
};

// Plataformas IOSS registradas (simplificado)
const KNOWN_IOSS_PLATFORMS = {
  'IM2760000001': { name: 'Amazon EU', country: 'LU' },
  'IM2760000002': { name: 'eBay', country: 'IE' },
  'IM3560000001': { name: 'AliExpress', country: 'IE' },
  'IM3560000002': { name: 'Wish', country: 'NL' },
  'IM3560000003': { name: 'Shein', country: 'IE' },
  'IM3560000004': { name: 'Temu', country: 'IE' }
};

class H7Service {

  /**
   * Crear declaracion H7 desde datos del envio
   */
  async createDeclaration(data, userId) {
    try {
      // Validar elegibilidad H7
      const eligibility = this.checkH7Eligibility(data);
      if (!eligibility.eligible) {
        return {
          success: false,
          errors: eligibility.errors,
          suggestion: eligibility.suggestion
        };
      }

      // Calcular valores
      const calculatedData = await conArancelDelCatalogo(this.calculateValues(data));

      // Crear declaracion
      const declaration = new H7Declaration({
        ...calculatedData,
        createdBy: userId,
        status: 'draft'
      });

      // Calcular derechos
      declaration.calculateDuties();

      // Validar H7
      const validation = declaration.validateH7Eligibility();
      if (!validation.eligible) {
        return {
          success: false,
          errors: validation.errors
        };
      }

      await declaration.save();

      logger.info(`H7 declaration created: ${declaration.reference}`);

      return {
        success: true,
        data: declaration
      };

    } catch (error) {
      logger.error('Error creating H7 declaration:', error);
      throw error;
    }
  }

  /**
   * Verificar elegibilidad para H7
   */
  checkH7Eligibility(data) {
    const errors = [];
    let suggestion = null;

    // Calcular valor intrinseco
    let intrinsicValue = 0;
    if (data.items && Array.isArray(data.items)) {
      intrinsicValue = data.items.reduce((sum, item) => sum + (item.totalValue || 0), 0);
    } else if (data.totals?.intrinsicValue) {
      intrinsicValue = data.totals.intrinsicValue;
    }

    // Verificar limite de valor
    if (intrinsicValue > H7_CONFIG.maxIntrinsicValue) {
      errors.push({
        code: 'VALUE_EXCEEDED',
        message: `Valor ${intrinsicValue} EUR excede limite H7 de ${H7_CONFIG.maxIntrinsicValue} EUR`,
        field: 'intrinsicValue'
      });
      suggestion = 'Use declaracion H1 (DUA completo) para envios > 150 EUR';
    }

    // Verificar B2B
    if (data.operationType === 'B2B_LOW_VALUE' && intrinsicValue > H7_CONFIG.b2bLimit) {
      errors.push({
        code: 'B2B_LIMIT_EXCEEDED',
        message: `Envios B2B solo pueden usar H7 si valor <= ${H7_CONFIG.b2bLimit} EUR`,
        field: 'operationType'
      });
    }

    // Verificar productos prohibidos
    if (data.items) {
      for (const item of data.items) {
        const restricted = this.checkRestrictedGoods(item.taricCode);
        if (restricted.restricted) {
          errors.push({
            code: 'RESTRICTED_GOODS',
            message: `${item.description}: ${restricted.reason}`,
            field: 'items'
          });
        }
      }
    }

    // Verificar pais de origen (sanciones)
    const sanctionedCountries = ['KP', 'IR', 'SY', 'CU', 'RU', 'BY'];
    if (data.sender?.address?.country && sanctionedCountries.includes(data.sender.address.country)) {
      errors.push({
        code: 'SANCTIONED_COUNTRY',
        message: `Pais de origen ${data.sender.address.country} bajo sanciones`,
        field: 'sender.country'
      });
    }

    return {
      eligible: errors.length === 0,
      errors,
      suggestion,
      calculatedValue: intrinsicValue
    };
  }

  /**
   * Verificar si mercancia esta restringida para H7
   */
  checkRestrictedGoods(taricCode) {
    if (!taricCode) return { restricted: false };

    const code = taricCode.substring(0, 4);

    const restrictions = {
      '2402': { reason: 'Tabaco - requiere DUA completo y sellos fiscales', type: 'TOBACCO' },
      '2403': { reason: 'Tabaco - requiere DUA completo y sellos fiscales', type: 'TOBACCO' },
      '2203': { reason: 'Cerveza - requiere DUA completo e IIEE', type: 'ALCOHOL' },
      '2204': { reason: 'Vino - requiere DUA completo e IIEE', type: 'ALCOHOL' },
      '2205': { reason: 'Vermut - requiere DUA completo e IIEE', type: 'ALCOHOL' },
      '2206': { reason: 'Bebidas fermentadas - requiere DUA completo', type: 'ALCOHOL' },
      '2207': { reason: 'Alcohol etilico - requiere DUA completo', type: 'ALCOHOL' },
      '2208': { reason: 'Bebidas espirituosas - requiere DUA completo e IIEE', type: 'ALCOHOL' },
      '3004': { reason: 'Medicamentos - requiere autorizacion AEMPS', type: 'PHARMA' },
      '9301': { reason: 'Armas - prohibida importacion H7', type: 'WEAPONS' },
      '9302': { reason: 'Armas - prohibida importacion H7', type: 'WEAPONS' },
      '9303': { reason: 'Armas - prohibida importacion H7', type: 'WEAPONS' },
      '9304': { reason: 'Armas - prohibida importacion H7', type: 'WEAPONS' },
      '3601': { reason: 'Explosivos - prohibida importacion H7', type: 'EXPLOSIVES' },
      '3602': { reason: 'Explosivos - prohibida importacion H7', type: 'EXPLOSIVES' },
      '3603': { reason: 'Pirotecnia - requiere autorizacion especial', type: 'EXPLOSIVES' },
    };

    if (restrictions[code]) {
      return {
        restricted: true,
        ...restrictions[code]
      };
    }

    return { restricted: false };
  }

  /**
   * Calcular valores y derechos
   */
  calculateValues(data) {
    const items = data.items || [];

    // Calcular totales de items
    let intrinsicValue = 0;
    let netWeight = 0;

    for (const item of items) {
      item.totalValue = item.totalValue || (item.quantity * item.unitValue);
      intrinsicValue += item.totalValue;
      netWeight += item.netWeight || 0;
    }

    const shippingCost = data.totals?.shippingCost || 0;
    const insuranceCost = data.totals?.insuranceCost || 0;
    const customsValue = intrinsicValue + shippingCost + insuranceCost;
    const grossWeight = data.totals?.grossWeight || netWeight * 1.1;

    // Determinar tasa IVA (country-aware)
    const country = data.country || 'ES';
    const rates = VAT_RATES[country] || VAT_RATES.ES;
    let vatRate = rates.standard;
    if (items.length > 0) {
      const dominantCode = items[0].taricCode?.substring(0, 4);
      if (country === 'ES') {
        // Spain has super-reduced rate
        if (REDUCED_VAT_CODES.superReduced.includes(dominantCode)) {
          vatRate = rates.superReduced;
        } else if (REDUCED_VAT_CODES.reduced.includes(dominantCode)) {
          vatRate = rates.reduced;
        }
      } else if (country === 'NL') {
        // NL has reduced (9%) and zero rates
        if (REDUCED_VAT_CODES.reduced.includes(dominantCode)) {
          vatRate = rates.reduced;
        }
      }
    }

    // Tasa de gestion
    const carrierCode = data.carrier?.code || 'OTHER';
    const handlingFee = H7_CONFIG.handlingFees[carrierCode] ?? H7_CONFIG.handlingFees.OTHER;

    // Verificar si IVA prepagado via IOSS
    const vatPrepaid = !!data.iossNumber && /^IM\d{10}$/.test(data.iossNumber);

    const roundedCustomsValue = Math.round(customsValue * 100) / 100;

    // Reglamento (UE) 2026/382: derecho fijo transitorio de 3 EUR/articulo para las
    // ventas a distancia (<= 150 EUR). Reutiliza la logica del modelo.
    const declaracionParcial = {
      operationType: data.operationType, iossNumber: data.iossNumber, items,
      totals: { intrinsicValue: Math.round(intrinsicValue * 100) / 100, customsValue: roundedCustomsValue },
      vatPrepaid
    };
    let tariffAmount = 0;
    let derechoFijoAplicado = false;
    if (aplicaDerechoFijo2026(declaracionParcial)) {
      const numArticulos = items.length > 0 ? items.length : 1;
      tariffAmount = REG_2026_382.derechoFijoPorArticulo * numArticulos;
      derechoFijoAplicado = true;
    }

    // IVA sobre base + arancel (salvo prepago IOSS). Sin umbral minimis de 22 EUR.
    // Entre particulares (C08) la franquicia alcanza tambien al IVA.
    const unionHandlingFee = tasaGestionUnion(declaracionParcial);
    const sinIva = vatPrepaid || !esVentaADistancia(declaracionParcial);
    const vatAmount = sinIva ? 0 : (roundedCustomsValue + tariffAmount + unionHandlingFee) * (vatRate / 100);
    const totalDue = tariffAmount + unionHandlingFee + vatAmount + handlingFee;

    return {
      ...data,
      items,
      vatPrepaid,
      aplicarDerechoFijo2026: derechoFijoAplicado,
      totals: {
        intrinsicValue: Math.round(intrinsicValue * 100) / 100,
        shippingCost,
        insuranceCost,
        customsValue: roundedCustomsValue,
        originalCurrency: data.totals?.originalCurrency || 'EUR',
        exchangeRate: data.totals?.exchangeRate || 1,
        grossWeight: Math.round(grossWeight * 1000) / 1000,
        netWeight: Math.round(netWeight * 1000) / 1000,
        packages: data.totals?.packages || 1
      },
      duties: {
        tariff: { rate: 0, amount: Math.round(tariffAmount * 100) / 100 },
        vat: {
          rate: vatRate,
          amount: Math.round(vatAmount * 100) / 100,
          prepaid: vatPrepaid
        },
        unionHandlingFee,
        handlingFee,
        totalDue: Math.round(totalDue * 100) / 100
      }
    };
  }

  /**
   * Validar numero IOSS
   */
  async validateIOSS(iossNumber) {
    if (!iossNumber) {
      return { valid: false, error: 'Numero IOSS no proporcionado' };
    }

    // Validar formato
    if (!/^IM\d{10}$/.test(iossNumber)) {
      return {
        valid: false,
        error: 'Formato invalido. Debe ser IM + 10 digitos'
      };
    }

    // Verificar en lista conocida (en produccion se consultaria VIES)
    const known = KNOWN_IOSS_PLATFORMS[iossNumber];
    if (known) {
      return {
        valid: true,
        platform: known.name,
        country: known.country,
        source: 'known_platforms'
      };
    }

    // En demo, aceptamos cualquier formato valido
    logger.info(`IOSS ${iossNumber} no en lista conocida, asumiendo valido en demo`);
    return {
      valid: true,
      platform: 'Unknown Platform',
      country: 'EU',
      source: 'format_validation',
      warning: 'IOSS no verificado en VIES (modo demo)'
    };
  }

  /**
   * Procesar lote de declaraciones H7
   */
  async processBatch(declarations, userId, options = {}) {
    // options.tenantId = req.user.tenantId. El tenantId de cada declaracion del
    // body se descarta: se conservaba y permitia crear declaraciones (y
    // presentarlas a la AEAT con la identidad de declarante) de otro tenant.
    const tenantId = options.tenantId || null;
    const batchId = `BATCH-${Date.now()}`;
    const results = {
      batchId,
      total: declarations.length,
      successful: 0,
      failed: 0,
      declarations: []
    };

    for (let i = 0; i < declarations.length; i++) {
      try {
        const data = {
          ...soloCampos(declarations[i], CAMPOS_H7_DEL_DECLARANTE),
          tenantId,
          batch: {
            id: batchId,
            sequence: i + 1,
            totalInBatch: declarations.length
          }
        };

        const result = await this.createDeclaration(data, userId);

        if (result.success) {
          results.successful++;
          results.declarations.push({
            sequence: i + 1,
            trackingNumber: data.trackingNumber,
            reference: result.data.reference,
            status: 'created'
          });
        } else {
          results.failed++;
          results.declarations.push({
            sequence: i + 1,
            trackingNumber: data.trackingNumber,
            status: 'failed',
            errors: result.errors
          });
        }

      } catch (error) {
        results.failed++;
        results.declarations.push({
          sequence: i + 1,
          trackingNumber: declarations[i].trackingNumber,
          status: 'error',
          error: error.message
        });
      }
    }

    logger.info(`Batch ${batchId} processed: ${results.successful}/${results.total} successful`);
    return results;
  }

  /**
   * Enviar declaracion a AEAT
   */
  async submitToAEAT(declarationId, userId, { confirmarReenvio = false } = {}) {
    const declaration = await _loadOwnedH7(declarationId, userId);

    if (!ESTADOS_PRESENTABLES.includes(declaration.status)) {
      throw new Error(`No se puede enviar declaracion en estado ${declaration.status}`);
    }

    if (CODIGOS_RESULTADO_DESCONOCIDO.includes(declaration.aeatResponse?.code) && !confirmarReenvio) {
      return {
        success: false,
        requiereConfirmacion: true,
        aeatCode: declaration.aeatResponse.code,
        error: 'El último envío no obtuvo una respuesta válida de la AEAT y pudo quedar registrado. '
          + 'Compruebe en la sede de la AEAT que no consta antes de volver a presentarla.'
      };
    }

    // Validar antes de enviar
    const validation = declaration.validateH7Eligibility();
    if (!validation.eligible) {
      return {
        success: false,
        errors: validation.errors
      };
    }

    // Calcular derechos finales
    declaration.calculateDuties();

    // Route submission based on tenant country
    const { CustomsServiceFactory } = require('./customs');
    const Tenant = require('../models/Tenant');

    // Get tenant to determine country
    const tenant = await Tenant.findById(declaration.tenantId);
    const country = tenant?.customsConfig?.country || 'ES';

    let aeatResult;
    try {
      if (country === 'ES') {
        // Reglas de la AEAT para las partidas (codigo NC de 8 cifras; identificadores
        // C127/C128 y C129 o Y081). Se comprueban antes de enviar para decir que
        // partida y que dato falta, en vez de esperar el rechazo 2101/1353 de la AEAT.
        const erroresAeat = [
          ...validarPartesH7ParaAeat(declaration),
          ...validarPartidasH7ParaAeat(declaration.items, codigoAdicionalH7(declaration)),
          ...await deforestacionEnH7(declaration.items)
        ];
        if (erroresAeat.length > 0) {
          return {
            success: false,
            error: `El H7 no se puede presentar: ${erroresAeat.map(e => e.message).join(' ')}`,
            errors: erroresAeat
          };
        }
        // Existing AEAT flow - pass tenant for declarant info
        aeatResult = await aeatSubmitService.submitH7(declaration, tenant);
      } else {
        // Multi-country flow via factory
        const customsService = CustomsServiceFactory.getServiceForTenant(tenant);
        aeatResult = await customsService.submitDeclaration(declaration, 'H7');
      }
    } catch (error) {
      // Datos que faltan antes de enviar: no ha salido nada hacia la aduana.
      if (error instanceof ErrorValidacion) throw error;
      // Sin respuesta (red, certificado, timeout): no sabemos si la AEAT lo
      // registro, asi que el estado no cambia; se deja constancia del error.
      return _registrarSinRespuesta(declaration, userId, `No se obtuvo respuesta de la AEAT: ${error.message}`);
    }

    // Respuesta simulada (otro pais sin certificado): solo con la simulacion
    // activada a proposito, y marcada como tal. Si no, no se ha presentado nada.
    const simulado = aeatResult?.simulated === true;
    if (simulado && !simulacionPermitida()) {
      return _registrarSinRespuesta(declaration, userId, MENSAJE_SIMULACION_NO_PERMITIDA, 'SIMULACION_NO_PERMITIDA');
    }

    if (!aeatResult?.success) {
      // Rechazo de la AEAT: queda rechazada con el codigo y el motivo literales,
      // sin MRN, CSV ni canal. Antes, en PRE, un rechazo por NIF (1040/301) se
      // convertia aqui en "aceptada" con un MRN inventado y canal verde.
      return _registrarRechazo(declaration, userId, aeatResult || {});
    }

    // Una aceptacion sin MRN no es una aceptacion que se pueda acreditar.
    if (!aeatResult.mrn) {
      return _registrarSinRespuesta(declaration, userId, `La AEAT respondió sin MRN (código ${aeatResult.code || 'sin código'}): la declaración no consta como aceptada. Compruébela en la sede de la AEAT antes de volver a presentarla.`, 'SIN_MRN');
    }

    declaration.status = 'submitted';
    declaration.mrn = aeatResult.mrn;
    declaration.submittedAt = new Date();
    declaration.statusHistory.push({
      status: 'submitted',
      timestamp: new Date(),
      user: userId
    });

    const mensaje = aeatResult.estado || 'Declaracion H7 enviada';
    declaration.aeatResponse = {
      code: aeatResult.code,
      message: simulado ? `SIMULADO - ${mensaje} (no presentada ante la aduana)` : mensaje,
      timestamp: new Date(),
      csv: aeatResult.csv || undefined,
      channel: aeatResult.channel || undefined,
      errors: []
    };
    declaration.channel = aeatResult.channel || undefined;
    declaration.simulado = simulado;

    // Lo que liquida la AEAT (A00, F00 tasa UHF, B00...) sustituye a la estimacion
    // de LUCI en el total a pagar; la tasa de gestion del transportista se suma aparte.
    if (aeatResult.liquidacion && aeatResult.liquidacion.tributos.length > 0) {
      const { tributos, total } = aeatResult.liquidacion;
      declaration.duties.aeatTaxes = tributos.map(t => ({ taxType: t.tipo, amount: t.importe, base: t.base }));
      declaration.duties.aeatTotal = total;
      declaration.duties.totalDue = Math.round((total + (declaration.duties.handlingFee || 0)) * 100) / 100;
    }

    // En H7, el levante suele ser automatico si canal verde o si el IVA esta prepagado (IOSS).
    // El antiguo umbral de 22 EUR (minimis de IVA) fue derogado en 2021 y ya no exime.
    if (aeatResult.channel === 'green' || declaration.vatPrepaid) {
      declaration.status = 'released';
      declaration.releasedAt = new Date();
      declaration.statusHistory.push({
        status: 'released',
        timestamp: new Date(),
        reason: 'Levante automatico H7'
      });
    }

    await _guardarAceptacion(declaration, aeatResult.mrn);

    logger.info(`H7 ${declaration.reference} submitted: MRN ${aeatResult.mrn}`);

    return {
      success: true,
      data: {
        reference: declaration.reference,
        mrn: aeatResult.mrn,
        channel: aeatResult.channel || null,
        status: declaration.status,
        dutiesPayable: declaration.duties.totalDue,
        simulado
      }
    };
  }

  /**
   * Detectar posible fraude de valor
   */
  async detectValueFraud(declaration) {
    const flags = [];

    // Verificar valor sospechosamente bajo
    for (const item of declaration.items) {
      const code = item.taricCode?.substring(0, 4);

      // Valores minimos esperados por categoria (EUR)
      const minValues = {
        '8471': 50,   // Ordenadores
        '8517': 30,   // Telefonos
        '8528': 40,   // Monitores/TV
        '8519': 20,   // Reproductores
        '9102': 15,   // Relojes
        '9101': 50,   // Relojes de lujo
        '4202': 10,   // Bolsos
        '6402': 8,    // Calzado
        '6403': 15,   // Calzado cuero
        '6110': 5,    // Jerseis
        '6109': 3,    // Camisetas
      };

      if (minValues[code] && item.unitValue < minValues[code]) {
        flags.push({
          type: 'LOW_VALUE',
          severity: 'medium',
          item: item.description,
          declared: item.unitValue,
          expected: minValues[code],
          message: `Valor declarado ${item.unitValue} EUR muy bajo para ${code}`
        });
      }
    }

    // Verificar remitente frecuente con valores bajos
    const senderHistory = await H7Declaration.countDocuments({
      'sender.name': declaration.sender.name,
      'totals.intrinsicValue': { $gt: 140 },
      createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) }
    });

    if (senderHistory > 5) {
      flags.push({
        type: 'FREQUENT_SENDER',
        severity: 'high',
        message: `Remitente ${declaration.sender.name} tiene ${senderHistory} envios cerca del limite en 30 dias`
      });
    }

    // Verificar splitting (multiples envios al mismo destinatario)
    const recipientHistory = await H7Declaration.countDocuments({
      'recipient.taxId': declaration.recipient.taxId,
      createdAt: {
        $gte: new Date(Date.now() - 24 * 60 * 60 * 1000)  // Ultimo dia
      }
    });

    if (recipientHistory > 2) {
      flags.push({
        type: 'SPLITTING',
        severity: 'high',
        message: `Destinatario ${declaration.recipient.taxId} tiene ${recipientHistory} envios en 24h - posible splitting`
      });
    }

    return {
      flagged: flags.length > 0,
      flags,
      riskScore: this.calculateRiskScore(flags)
    };
  }

  /**
   * Calcular puntuacion de riesgo
   */
  calculateRiskScore(flags) {
    const severityScores = {
      low: 10,
      medium: 30,
      high: 50,
      critical: 100
    };

    const score = flags.reduce((total, flag) => {
      return total + (severityScores[flag.severity] || 10);
    }, 0);

    return Math.min(100, score);
  }

  /**
   * Obtener estadisticas
   */
  async getStats(filters = {}) {
    return H7Declaration.getStats(filters);
  }

  /**
   * Crear desde expediente existente
   */
  async createFromExpedition(expeditionId, userId) {
    const expedition = await _loadOwnedExpedition(expeditionId, userId);

    // Verificar elegibilidad
    const totalValue = expedition.goods?.reduce((sum, g) => sum + (g.value || 0), 0) || 0;
    if (totalValue > 150) {
      return {
        success: false,
        error: `Valor ${totalValue} EUR excede limite H7 de 150 EUR. Use DUA completo.`
      };
    }

    // Mapear datos del expediente a H7
    const h7Data = {
      expedition: expeditionId,
      trackingNumber: expedition.reference || `EXP-${expedition._id}`,
      operationType: 'B2C',
      carrier: {
        code: this.mapCarrier(expedition.transport?.carrier),
        name: expedition.transport?.carrier
      },
      sender: {
        name: expedition.exporter?.name || 'Unknown Sender',
        address: {
          country: expedition.origin?.country || 'CN'
        }
      },
      recipient: {
        name: expedition.importer?.name || 'Unknown Recipient',
        taxId: expedition.importer?.taxId || 'X0000000X',
        address: {
          street: expedition.importer?.address || 'Unknown',
          city: 'Madrid',
          postalCode: '28001',
          country: 'ES'
        }
      },
      items: (expedition.goods || []).map(g => ({
        description: g.description || 'Mercancia',
        taricCode: g.taricCode || '9999000000',
        quantity: g.quantity || 1,
        unitValue: g.value || 0,
        totalValue: g.value || 0,
        netWeight: g.weight || 0.1,
        countryOfOrigin: expedition.origin?.country || 'CN'
      })),
      totals: {
        intrinsicValue: totalValue,
        grossWeight: expedition.totals?.grossWeight || 1,
        netWeight: expedition.totals?.netWeight || 0.9,
        packages: expedition.totals?.packages || 1
      }
    };

    return this.createDeclaration(h7Data, userId);
  }

  /**
   * Mapear nombre de transportista a codigo
   */
  mapCarrier(carrierName) {
    if (!carrierName) return 'OTHER';

    const name = carrierName.toUpperCase();
    if (name.includes('CORREOS')) return 'CORREOS';
    if (name.includes('DHL')) return 'DHL';
    if (name.includes('UPS')) return 'UPS';
    if (name.includes('FEDEX')) return 'FEDEX';
    if (name.includes('TNT')) return 'TNT';
    if (name.includes('GLS')) return 'GLS';
    if (name.includes('SEUR')) return 'SEUR';
    if (name.includes('MRW')) return 'MRW';
    if (name.includes('AMAZON')) return 'AMAZON';
    return 'OTHER';
  }

  /**
   * Importar desde CSV/Excel (estructura simplificada)
   */
  parseCSVBatch(csvData) {
    const lines = csvData.split('\n').filter(l => l.trim());
    if (lines.length < 2) {
      throw new Error('CSV vacio o sin datos');
    }

    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
    const declarations = [];

    for (let i = 1; i < lines.length; i++) {
      const values = lines[i].split(',').map(v => v.trim());
      const row = {};
      headers.forEach((h, idx) => {
        row[h] = values[idx] || '';
      });

      // Mapear a estructura H7
      declarations.push({
        trackingNumber: row.tracking || row.awb || `IMPORT-${i}`,
        operationType: 'B2C',
        iossNumber: row.ioss || null,
        carrier: {
          code: this.mapCarrier(row.carrier || row.transportista),
          name: row.carrier || row.transportista
        },
        sender: {
          name: row.sender_name || row.remitente || 'Unknown',
          address: {
            country: row.sender_country || row.pais_origen || 'CN'
          }
        },
        recipient: {
          name: row.recipient_name || row.destinatario || 'Unknown',
          taxId: row.recipient_nif || row.nif || 'X0000000X',
          address: {
            street: row.recipient_address || row.direccion || 'Unknown',
            city: row.recipient_city || row.ciudad || 'Madrid',
            postalCode: row.recipient_postal || row.cp || '28001',
            country: 'ES'
          }
        },
        items: [{
          description: row.description || row.descripcion || 'Mercancia',
          taricCode: row.taric || row.codigo || '9999000000',
          quantity: parseInt(row.quantity || row.cantidad) || 1,
          unitValue: parseFloat(row.unit_value || row.valor_unitario) || 0,
          totalValue: parseFloat(row.total_value || row.valor) || 0,
          netWeight: parseFloat(row.weight || row.peso) || 0.1,
          countryOfOrigin: row.origin || row.origen || 'CN',
          // Identificadores del producto exigidos por la AEAT (C127, C128; C129 opcional)
          commercialId: row.sku || row.identificador_comercial || undefined,
          manufacturerRef: row.ref_fabricante || row.mpn || undefined,
          gtin: normalizarGtin(row.ean || row.gtin)
        }],
        totals: {
          intrinsicValue: parseFloat(row.total_value || row.valor) || 0,
          shippingCost: parseFloat(row.shipping || row.envio) || 0,
          grossWeight: parseFloat(row.gross_weight || row.peso_bruto) || 0.5,
          netWeight: parseFloat(row.weight || row.peso) || 0.4,
          packages: parseInt(row.packages || row.bultos) || 1
        }
      });
    }

    return declarations;
  }
}

module.exports = new H7Service();
