/**
 * Guarantee Service
 * Servicio para gestion de garantias aduaneras
 *
 * Funcionalidades:
 * - Gestion de garantias (CGU, individuales, depositos, avales)
 * - Calculo automatico de garantia requerida
 * - Control de saldo y consumos
 * - Alertas de vencimiento y saldo bajo
 * - Integracion con operaciones aduaneras
 */
const { Guarantee, Expedition } = require('../models');
const logger = require('../config/logger');

// Configuracion de tasas de garantia por regimen
const GUARANTEE_RATES = {
  // Transito
  transit: {
    T1: { rate: 100, description: 'Transito externo - 100% derechos' },
    T2: { rate: 100, description: 'Transito interno - 100% derechos' },
    TIR: { rate: 100, description: 'Transito TIR' }
  },
  // Deposito aduanero
  customs_warehouse: {
    public: { rate: 100, description: 'Deposito publico - 100% derechos' },
    private: { rate: 100, description: 'Deposito privado - 100% derechos' },
    type_A: { rate: 100, description: 'Tipo A - Responsabilidad depositario' },
    type_B: { rate: 100, description: 'Tipo B - Responsabilidad depositante' }
  },
  // Importacion temporal
  temporary_import: {
    partial_relief: { rate: 3, description: '3% mensual de derechos' },  // 3% por mes
    total_relief: { rate: 100, description: '100% derechos (exencion total)' }
  },
  // Perfeccionamiento
  inward_processing: {
    suspension: { rate: 100, description: 'Suspension - 100% derechos' },
    drawback: { rate: 0, description: 'Devolucion - sin garantia' }
  },
  // Pago diferido
  duty_deferment: {
    monthly: { rate: 100, description: 'Pago mensual diferido' }
  }
};

/**
 * Reduccion de la garantia GLOBAL. Fuentes consultadas el 26/12/2026:
 * - Art. 95 del CAU (Reg. (UE) 952/2013): el importe reducido o la dispensa
 *   exigen autorizacion. Para deudas que puedan nacer (95.2) piden los criterios
 *   del art. 39, letras b) y c); para las ya nacidas (95.3), ser OEA de
 *   simplificaciones aduaneras. El OEA de seguridad no da reduccion por si solo.
 * - Art. 84 del Reg. Delegado (UE) 2015/2446 y art. 158 del Reg. de Ejecucion
 *   (UE) 2015/2447: niveles del 50 %, 30 % o 0 % del importe de referencia; en
 *   las deudas nacidas, 30 %.
 *   https://eur-lex.europa.eu/legal-content/ES/TXT/?uri=CELEX:02015R2447-20240311
 */
const OEA_SIMPLIFICACIONES = ['OEAC', 'OEAF', 'AEOC', 'AEOF', 'AEOCF'];
const OEA_SEGURIDAD = ['OEAS', 'AEOS'];
const NIVELES_AUTORIZADOS = [50, 30, 0];
const NIVEL_DEUDA_NACIDA = 30;
const REGIMENES_DEUDA_NACIDA = ['duty_deferment'];
// Nivel concedido en la ficha de la OEA -> porcentaje del importe de referencia.
const NIVEL_DE_LA_FICHA = { reduced_50: 50, reduced_30: 30, exempt_100: 0 };

const redondear = (v) => Math.round(v * 100) / 100;

/** Porcentaje del importe de referencia que concede la autorizacion de la OEA, o null. */
function nivelConcedido(oea) {
  if (!OEA_SIMPLIFICACIONES.includes(oea?.certification?.type)) return null;
  return NIVEL_DE_LA_FICHA[oea.guaranteeReduction?.level] ?? null;
}

/**
 * Nivel que se aplica y avisos: nunca se rebaja sin una autorizacion declarada.
 * @param {{ regime: string, oeaStatus?: string, authorizedLevel?: number|string }} datos
 * @returns {{ nivel: number, posibles: number[], avisos: string[] }}
 */
function nivelDeGarantia({ regime, oeaStatus, authorizedLevel }) {
  const esSimplificaciones = OEA_SIMPLIFICACIONES.includes(oeaStatus);
  const avisos = [];
  if (OEA_SEGURIDAD.includes(oeaStatus)) {
    avisos.push('El OEA de seguridad no reduce la garantía por sí solo (art. 95 del CAU).');
  }
  const nacida = REGIMENES_DEUDA_NACIDA.includes(regime);
  const posibles = nacida ? (esSimplificaciones ? [NIVEL_DEUDA_NACIDA] : []) : NIVELES_AUTORIZADOS;
  const pedido = authorizedLevel === undefined || authorizedLevel === null || authorizedLevel === '' ? null : Number(authorizedLevel);
  if (pedido !== null && posibles.includes(pedido)) {
    avisos.push('La reducción solo vale para una garantía global con esa autorización (art. 95 del CAU).');
    return { nivel: pedido, posibles, avisos };
  }
  if (pedido !== null && pedido !== 100) {
    avisos.push(nacida
      ? 'Para deudas ya nacidas solo cabe el nivel del 30 %, y exige ser OEA de simplificaciones aduaneras (art. 95.3 del CAU).'
      : 'Nivel de garantía no reconocido: solo existen el 50 %, el 30 % y la dispensa.');
  }
  if (esSimplificaciones && pedido === null) {
    avisos.push('El OEA de simplificaciones puede pedir una garantía global de importe reducido, pero necesita la autorización: elige el nivel que tengas concedido para aplicarlo.');
  }
  return { nivel: 100, posibles: esSimplificaciones ? posibles : [], avisos };
}

// Import OEA Service for integration
let oeaService;
try {
  oeaService = require('./oeaService');
} catch (e) {
  // OEA Service may not be available in all environments
  oeaService = null;
}

/**
 * Carga una garantia comprobando que pertenece a quien la pide.
 *
 * Las rutas POST /:id/(activate|consume|release|renew|suspend|cancel) pasaban
 * el id directo al servicio, que hacia findById sin mirar el propietario: con
 * el id de una garantia ajena se podia consumir su saldo o cancelarla. El
 * controller si filtraba por owner en las lecturas (findOne({_id, owner})),
 * pero las escrituras se saltaban esa comprobacion.
 *
 * Se lanza el mismo 'Garantia no encontrada' que cuando no existe, para no
 * revelar que el id es valido en otra cuenta.
 */
async function _loadOwnedGuarantee(guaranteeId, userId) {
  const guarantee = await Guarantee.findById(guaranteeId);
  if (!guarantee) {
    throw new Error('Garantia no encontrada');
  }
  // userId ausente => llamada interna (jobs, migraciones), no se comprueba.
  if (userId && guarantee.owner && String(guarantee.owner) !== String(userId)) {
    throw new Error('Garantia no encontrada');
  }
  return guarantee;
}

class GuaranteeService {

  /**
   * Crear nueva garantia
   */
  async createGuarantee(data, userId) {
    try {
      // Validar fechas
      const validFrom = new Date(data.validFrom);
      const validUntil = new Date(data.validUntil);

      if (validUntil <= validFrom) {
        throw new Error('Fecha de fin debe ser posterior a fecha de inicio');
      }

      if (validUntil <= new Date()) {
        throw new Error('Fecha de fin debe ser futura');
      }

      const guarantee = new Guarantee({
        ...data,
        owner: userId,
        status: 'draft',
        consumedAmount: 0,
        availableAmount: data.totalAmount
      });

      await guarantee.save();

      logger.info(`Garantia creada: ${guarantee.reference}`);

      return {
        success: true,
        data: guarantee
      };

    } catch (error) {
      logger.error('Error creating guarantee:', error);
      throw error;
    }
  }

  /**
   * Activar garantia (tras aprobacion AEAT)
   */
  async activateGuarantee(guaranteeId, grn, authData, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    if (guarantee.status !== 'draft' && guarantee.status !== 'pending') {
      throw new Error(`No se puede activar garantia en estado ${guarantee.status}`);
    }

    // Verificar vigencia
    const now = new Date();
    if (guarantee.validFrom > now) {
      guarantee.status = 'pending';  // Aun no vigente
    } else if (guarantee.validUntil <= now) {
      throw new Error('Garantia ya expirada');
    } else {
      guarantee.status = 'active';
    }

    guarantee.grn = grn;
    guarantee.aeatAuthorization = {
      authNumber: authData.authNumber,
      authDate: authData.authDate || new Date(),
      customsOffice: authData.customsOffice,
      notes: authData.notes
    };

    guarantee.statusHistory.push({
      status: guarantee.status,
      timestamp: new Date(),
      user: userId,
      reason: `Activada con GRN ${grn}`
    });

    await guarantee.save();

    logger.info(`Garantia ${guarantee.reference} activada con GRN ${grn}`);

    return {
      success: true,
      data: guarantee
    };
  }

  /**
   * Calcular garantia requerida para operacion
   */
  calculateRequiredGuarantee(params) {
    const {
      regime,          // 'transit', 'customs_warehouse', etc.
      subType,         // 'T1', 'public', etc.
      customsValue,    // Valor en aduana
      dutyAmount,      // Aranceles calculados
      vatAmount,       // IVA calculado
      duration,        // Duracion en meses (para temp. import)
      oeaStatus,       // Estado OEA del operador
      authorizedLevel  // Nivel de garantia autorizado: 50, 30 o 0 (% del importe de referencia)
    } = params;

    let baseAmount = 0;
    let rate = 100;
    let description = '';

    // Obtener tasa segun regimen
    if (GUARANTEE_RATES[regime] && GUARANTEE_RATES[regime][subType]) {
      const config = GUARANTEE_RATES[regime][subType];
      rate = config.rate;
      description = config.description;
    }

    // Calcular base: aranceles + IVA
    const totalDuties = (dutyAmount || 0) + (vatAmount || 0);

    // Para importacion temporal, calcular por meses
    if (regime === 'temporary_import' && subType === 'partial_relief') {
      baseAmount = totalDuties * (rate / 100) * (duration || 1);
    } else {
      baseAmount = totalDuties * (rate / 100);
    }

    const { nivel, posibles, avisos } = nivelDeGarantia({ regime, oeaStatus, authorizedLevel });
    const oeaReduction = baseAmount * (1 - nivel / 100);

    // Minimo 100 EUR, salvo con dispensa de garantia
    const finalAmount = nivel === 0 ? 0 : Math.max(100, redondear(baseAmount - oeaReduction));
    // Deudores: art. 77.3 del CAU.
    const avisoDeudor = 'El importe suma aranceles e IVA. Quién responde de la deuda depende de la representación (art. 77.3 del CAU): en la directa, el importador; en la indirecta, el representante y el importador.';

    return {
      regime,
      subType,
      description,
      baseAmount: Math.round(baseAmount * 100) / 100,
      rate,
      oeaStatus,
      oeaReduction: redondear(oeaReduction),
      authorizedLevel: nivel,
      possibleLevels: nivel === 100 ? posibles.map((n) => ({ level: n, amount: redondear(baseAmount * n / 100) })) : [],
      finalAmount,
      avisos: [...avisos, avisoDeudor],
      breakdown: {
        customsValue,
        dutyAmount: dutyAmount || 0,
        vatAmount: vatAmount || 0,
        totalDuties,
        duration: duration || null
      }
    };
  }

  /**
   * Consumir garantia para operacion
   */
  async consumeGuarantee(guaranteeId, amount, reference, description, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    try {
      const newBalance = guarantee.consume(amount, reference, description, userId);
      await guarantee.save();

      logger.info(`Garantia ${guarantee.reference}: consumo de ${amount} EUR. Disponible: ${newBalance} EUR`);

      return {
        success: true,
        data: {
          reference: guarantee.reference,
          consumed: amount,
          availableAmount: newBalance,
          consumedAmount: guarantee.consumedAmount,
          totalAmount: guarantee.totalAmount
        }
      };

    } catch (error) {
      logger.error(`Error consuming guarantee ${guarantee.reference}:`, error);
      throw error;
    }
  }

  /**
   * Liberar garantia (operacion finalizada)
   */
  async releaseGuarantee(guaranteeId, amount, reference, description, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    const newBalance = guarantee.release(amount, reference, description, userId);
    await guarantee.save();

    logger.info(`Garantia ${guarantee.reference}: liberacion de ${amount} EUR. Disponible: ${newBalance} EUR`);

    return {
      success: true,
      data: {
        reference: guarantee.reference,
        released: amount,
        availableAmount: newBalance,
        consumedAmount: guarantee.consumedAmount,
        totalAmount: guarantee.totalAmount
      }
    };
  }

  /**
   * Buscar garantia adecuada para operacion
   */
  async findSuitableGuarantee(userId, amount, usage = 'general') {
    return Guarantee.findSuitableGuarantee(userId, amount, usage);
  }

  /**
   * Vincular garantia a expediente
   */
  async linkToExpedition(guaranteeId, expeditionId, amount, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    // Verificar disponibilidad
    if (amount > guarantee.availableAmount) {
      throw new Error(`Importe ${amount} EUR excede disponible ${guarantee.availableAmount} EUR`);
    }

    // Consumir
    guarantee.consume(
      amount,
      { type: 'expedition', id: expeditionId },
      `Vinculacion a expediente`,
      userId
    );

    // Vincular
    guarantee.linkExpedition(expeditionId, amount);

    await guarantee.save();

    // Actualizar expediente
    await Expedition.findByIdAndUpdate(expeditionId, {
      $set: {
        'guarantee.id': guaranteeId,
        'guarantee.amount': amount,
        'guarantee.status': 'active'
      }
    });

    logger.info(`Garantia ${guarantee.reference} vinculada a expediente ${expeditionId} por ${amount} EUR`);

    return {
      success: true,
      data: guarantee
    };
  }

  /**
   * Liberar garantia de expediente
   */
  async releaseFromExpedition(guaranteeId, expeditionId, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    // Buscar vinculacion
    const link = guarantee.linkedExpeditions.find(
      le => le.expedition.toString() === expeditionId.toString() && le.status === 'active'
    );

    if (!link) {
      throw new Error('Expediente no vinculado a esta garantia');
    }

    // Liberar
    guarantee.release(
      link.amount,
      { type: 'expedition', id: expeditionId },
      `Liberacion de expediente`,
      userId
    );

    // Actualizar vinculacion
    guarantee.unlinkExpedition(expeditionId);

    await guarantee.save();

    // Actualizar expediente
    await Expedition.findByIdAndUpdate(expeditionId, {
      $set: {
        'guarantee.status': 'released'
      }
    });

    logger.info(`Garantia ${guarantee.reference} liberada de expediente ${expeditionId}`);

    return {
      success: true,
      data: guarantee
    };
  }

  /**
   * Obtener garantias activas del usuario
   */
  async getActiveGuarantees(userId) {
    return Guarantee.getActiveByOwner(userId);
  }

  /**
   * Obtener estadisticas de garantias
   */
  async getStats(userId) {
    return Guarantee.getStats(userId);
  }

  /**
   * Obtener alertas pendientes
   */
  async getPendingAlerts(userId) {
    const guarantees = await Guarantee.find({
      owner: userId,
      'alerts.acknowledged': false
    });

    const alerts = [];
    for (const g of guarantees) {
      for (const alert of g.alerts) {
        if (!alert.acknowledged) {
          alerts.push({
            guaranteeId: g._id,
            guaranteeReference: g.reference,
            guaranteeName: g.name,
            ...alert.toObject()
          });
        }
      }
    }

    return alerts.sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * Reconocer alerta
   */
  async acknowledgeAlert(guaranteeId, alertId, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    const alert = guarantee.alerts.id(alertId);
    if (!alert) {
      throw new Error('Alerta no encontrada');
    }

    alert.acknowledged = true;
    alert.acknowledgedBy = userId;
    alert.acknowledgedAt = new Date();

    await guarantee.save();

    return { success: true };
  }

  /**
   * Renovar garantia
   */
  async renewGuarantee(guaranteeId, newValidUntil, newAmount, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    const oldValidUntil = guarantee.validUntil;
    const oldAmount = guarantee.totalAmount;

    guarantee.validUntil = new Date(newValidUntil);

    if (newAmount && newAmount !== oldAmount) {
      const difference = newAmount - oldAmount;
      guarantee.totalAmount = newAmount;
      guarantee.availableAmount = guarantee.totalAmount - guarantee.consumedAmount;

      guarantee.movements.push({
        type: 'adjustment',
        amount: difference,
        description: `Renovacion: ajuste de ${oldAmount} EUR a ${newAmount} EUR`,
        balanceAfter: guarantee.availableAmount,
        createdBy: userId
      });
    }

    // Reactivar si estaba expirada
    if (guarantee.status === 'expired') {
      guarantee.status = 'active';
    }

    // Limpiar alertas de expiracion
    guarantee.alerts = guarantee.alerts.filter(a =>
      a.type !== 'expiring' && a.type !== 'expired'
    );

    guarantee.notes.push({
      text: `Renovada: vigencia extendida de ${oldValidUntil.toLocaleDateString('es-ES')} a ${guarantee.validUntil.toLocaleDateString('es-ES')}`,
      createdBy: userId
    });

    await guarantee.save();

    logger.info(`Garantia ${guarantee.reference} renovada hasta ${newValidUntil}`);

    return {
      success: true,
      data: guarantee
    };
  }

  /**
   * Suspender garantia
   */
  async suspendGuarantee(guaranteeId, reason, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    guarantee.status = 'suspended';
    guarantee.statusHistory.push({
      status: 'suspended',
      timestamp: new Date(),
      user: userId,
      reason
    });

    await guarantee.save();

    logger.warn(`Garantia ${guarantee.reference} suspendida: ${reason}`);

    return {
      success: true,
      data: guarantee
    };
  }

  /**
   * Cancelar garantia
   */
  async cancelGuarantee(guaranteeId, reason, userId) {
    const guarantee = await _loadOwnedGuarantee(guaranteeId, userId);

    // Verificar que no tenga consumos activos
    if (guarantee.consumedAmount > 0) {
      throw new Error(`No se puede cancelar garantia con ${guarantee.consumedAmount} EUR consumidos. Libere primero las operaciones vinculadas.`);
    }

    guarantee.status = 'cancelled';
    guarantee.statusHistory.push({
      status: 'cancelled',
      timestamp: new Date(),
      user: userId,
      reason
    });

    await guarantee.save();

    logger.info(`Garantia ${guarantee.reference} cancelada: ${reason}`);

    return {
      success: true,
      data: guarantee
    };
  }

  /**
   * Verificar garantias por vencer (para cron job)
   */
  async checkExpiringGuarantees() {
    const now = new Date();
    const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const expiringGuarantees = await Guarantee.find({
      status: 'active',
      validUntil: { $lte: in30Days, $gt: now }
    });

    for (const guarantee of expiringGuarantees) {
      await guarantee.checkAlerts();
      await guarantee.save();
    }

    // Marcar expiradas
    const expiredGuarantees = await Guarantee.find({
      status: 'active',
      validUntil: { $lte: now }
    });

    for (const guarantee of expiredGuarantees) {
      guarantee.status = 'expired';
      guarantee.alerts.push({
        type: 'expired',
        message: 'Garantia ha expirado'
      });
      await guarantee.save();
      logger.warn(`Garantia ${guarantee.reference} expirada automaticamente`);
    }

    return {
      expiring: expiringGuarantees.length,
      expired: expiredGuarantees.length
    };
  }

  /**
   * Generar informe de garantias
   */
  async generateReport(userId, params = {}) {
    const { startDate, endDate, type, status } = params;

    const query = { owner: userId };

    if (type) query.type = type;
    if (status) query.status = status;
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }

    const guarantees = await Guarantee.find(query)
      .populate('linkedExpeditions.expedition', 'reference status')
      .sort({ createdAt: -1 });

    // Calcular totales
    const totals = {
      count: guarantees.length,
      totalAmount: 0,
      consumedAmount: 0,
      availableAmount: 0,
      byType: {},
      byStatus: {},
      movements: {
        consumptions: 0,
        releases: 0
      }
    };

    for (const g of guarantees) {
      totals.totalAmount += g.totalAmount;
      totals.consumedAmount += g.consumedAmount;
      totals.availableAmount += g.availableAmount;

      totals.byType[g.type] = (totals.byType[g.type] || 0) + 1;
      totals.byStatus[g.status] = (totals.byStatus[g.status] || 0) + 1;

      for (const m of g.movements) {
        if (m.type === 'consumption') totals.movements.consumptions += Math.abs(m.amount);
        if (m.type === 'release') totals.movements.releases += m.amount;
      }
    }

    return {
      guarantees,
      totals,
      generatedAt: new Date()
    };
  }

  /**
   * Get OEA reduction for operator
   * Integrates with OEA module to apply automatic reductions
   */
  async getOEAReductionForOperator(operatorIdentifier) {
    if (!oeaService) {
      return { applicable: false, reason: 'OEA service not available' };
    }

    try {
      // Try to find by EORI first, then by NIF
      let oea = await oeaService.findByEORI(operatorIdentifier);
      if (!oea) {
        oea = await oeaService.findByNIF(operatorIdentifier);
      }

      if (!oea) {
        return {
          applicable: false,
          reason: 'Operador no tiene certificacion OEA'
        };
      }

      if (oea.certification.status !== 'approved') {
        return {
          applicable: false,
          reason: `Certificacion OEA en estado: ${oea.certification.status}`,
          oeaNumber: oea.certification.number
        };
      }

      // Check expiration
      if (oea.certification.expirationDate && new Date(oea.certification.expirationDate) < new Date()) {
        return {
          applicable: false,
          reason: 'Certificacion OEA expirada',
          oeaNumber: oea.certification.number
        };
      }

      // Get reduction percentage based on OEA type
      const oeaType = oea.certification.type;
      const nivel = nivelConcedido(oea);

      if (nivel === null) {
        return {
          applicable: false,
          reason: OEA_SIMPLIFICACIONES.includes(oeaType)
            ? 'La OEA no tiene concedida una garantia global de importe reducido'
            : `El tipo OEA ${oeaType} no reduce la garantia por si solo`,
          oeaNumber: oea.certification.number
        };
      }
      const reductionFactor = nivel / 100;

      const reductionPercentage = Math.round((1 - reductionFactor) * 100);

      return {
        applicable: true,
        oeaNumber: oea.certification.number,
        oeaType,
        reductionFactor,
        reductionPercentage,
        organizationName: oea.organization.name,
        expirationDate: oea.certification.expirationDate,
        guaranteeReductionLevel: oea.guaranteeReduction?.level || 'standard'
      };

    } catch (error) {
      logger.error('Error getting OEA reduction:', error);
      return {
        applicable: false,
        reason: 'Error al consultar certificacion OEA',
        error: error.message
      };
    }
  }

  /**
   * Calculate guarantee with OEA integration
   * Enhanced version that automatically applies OEA reductions
   */
  async calculateRequiredGuaranteeWithOEA(params) {
    const { operatorEori, operatorNif, ...guaranteeParams } = params;

    // First calculate base guarantee
    const baseCalculation = this.calculateRequiredGuarantee(guaranteeParams);

    // Try to get OEA reduction
    const operatorIdentifier = operatorEori || operatorNif;
    if (!operatorIdentifier) {
      return baseCalculation;
    }

    const oeaInfo = await this.getOEAReductionForOperator(operatorIdentifier);

    if (!oeaInfo.applicable) {
      return {
        ...baseCalculation,
        oeaInfo: {
          applicable: false,
          reason: oeaInfo.reason
        }
      };
    }

    // Apply OEA reduction
    const finalAmount = oeaInfo.reductionFactor === 0 ? 0 : Math.max(100, redondear(baseCalculation.baseAmount * oeaInfo.reductionFactor));
    const oeaReduction = baseCalculation.baseAmount - finalAmount;

    return {
      ...baseCalculation,
      oeaStatus: oeaInfo.oeaType,
      oeaReduction: Math.round(oeaReduction * 100) / 100,
      finalAmount,
      oeaInfo: {
        applicable: true,
        oeaNumber: oeaInfo.oeaNumber,
        oeaType: oeaInfo.oeaType,
        organizationName: oeaInfo.organizationName,
        reductionPercentage: oeaInfo.reductionPercentage,
        guaranteeReductionLevel: oeaInfo.guaranteeReductionLevel
      }
    };
  }

  /**
   * Link guarantee to OEA certification
   */
  async linkGuaranteeToOEA(guaranteeId, oeaId, userId) {
    if (!oeaService) {
      throw new Error('OEA service not available');
    }

    // Ambos extremos del vinculo, no solo la garantia: enganchar la OEA de otro
    // cliente aplicaria su reduccion de garantia a esta cuenta.
    const [guarantee, oea] = await Promise.all([
      _loadOwnedGuarantee(guaranteeId, userId),
      oeaService.getById(oeaId)
    ]);

    if (!oea) {
      throw new Error('Certificacion OEA no encontrada');
    }
    if (userId && oea.createdBy && String(oea.createdBy) !== String(userId)) {
      throw new Error('Certificacion OEA no encontrada');
    }

    // Add OEA reference to guarantee
    guarantee.oeaCertification = {
      oeaId: oea._id,
      oeaNumber: oea.certification.number,
      oeaType: oea.certification.type,
      linkedDate: new Date()
    };

    // Apply OEA reduction if applicable
    const nivel = nivelConcedido(oea);
    if (nivel !== null && oea.certification.status === 'approved') {
      const originalAmount = guarantee.totalAmount;
      const reducedAmount = nivel === 0 ? 0 : Math.max(100, redondear(originalAmount * nivel / 100));

      guarantee.oeaCertification.originalAmount = originalAmount;
      guarantee.oeaCertification.reducedAmount = reducedAmount;
      guarantee.oeaCertification.reductionApplied = true;

      guarantee.statusHistory.push({
        status: guarantee.status,
        timestamp: new Date(),
        user: userId,
        reason: `Reduccion OEA ${oea.certification.type} aplicada: ${100 - nivel}%`
      });
    }

    await guarantee.save();

    logger.info(`Garantia ${guarantee.reference} vinculada a OEA ${oea.certification.number}`);

    return {
      success: true,
      data: guarantee
    };
  }
}

module.exports = new GuaranteeService();
