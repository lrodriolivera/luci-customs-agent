/**
 * Integration Manager
 * Gestor centralizado de integraciones con sistemas externos
 *
 * Coordina las integraciones con:
 * - AEAT (Agencia Tributaria)
 * - VUA (Ventanilla Única Aduanera)
 * - TRACES (Control sanitario/veterinario UE)
 * - NCTS (Sistema de tránsito UE)
 * - TARIC (Arancel integrado)
 */

const logger = require('../../config/logger');

// Importar servicios de integración
const vuaService = require('./vuaService');
const tracesService = require('./tracesService');
const nctsService = require('./nctsService');

/**
 * AEAT: la carga del panel enseña la ultima prueba real, sin lanzar otra; el
 * boton «Test» si prueba la conexion.
 */
const aeatService = {
  estadoConocido() {
    const { estado, lastCheck, environment } = require('../aeat/estadoConexion').estadoConexionAeat();
    const status = { connected: 'active', disconnected: 'error', unchecked: 'unchecked' }[estado];
    return {
      status,
      environment,
      simulationMode: false,
      message: lastCheck ? `Última prueba: ${lastCheck}` : 'Conexión sin comprobar: pulse «Test»',
      timestamp: lastCheck
    };
  },
  async testConnectivity() {
    const r = await require('../aeat/aeatRealService').testConnectivity();
    return {
      success: r.success,
      environment: r.connectivity?.environment,
      message: r.luciAnalysis?.message || r.error,
      timestamp: r.connectivity?.lastCheck
    };
  }
};

// Configuración de integraciones
const INTEGRATION_CONFIG = {
  AEAT: {
    name: 'Agencia Estatal de Administración Tributaria',
    description: 'Declaraciones aduaneras, DUAs, impuestos',
    category: 'customs',
    country: 'ES',
    required: true,
    service: aeatService
  },
  VUA: {
    name: 'Ventanilla Única Aduanera',
    description: 'Tramitación unificada multi-autoridad',
    category: 'customs',
    country: 'ES',
    required: true,
    service: vuaService
  },
  TRACES: {
    name: 'TRACES NT',
    description: 'Control sanitario, veterinario y fitosanitario UE',
    category: 'health',
    country: 'EU',
    required: false,
    service: tracesService
  },
  NCTS: {
    name: 'New Computerised Transit System',
    description: 'Sistema de tránsito informatizado UE',
    category: 'transit',
    country: 'EU',
    required: false,
    service: nctsService
  }
};

// Estados de integración
const INTEGRATION_STATUS = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  ERROR: 'error',
  MAINTENANCE: 'maintenance',
  SIMULATION: 'simulation',
  UNCHECKED: 'unchecked'
};

/** El servicio en simulacion responde success sin salir a ningun sitio. */
const enSimulacion = (service, testResult) => Boolean(testResult.simulationMode ?? service.simulationMode);

class IntegrationManager {
  constructor() {
    this.integrations = INTEGRATION_CONFIG;
    this.statusCache = new Map();
    this.lastHealthCheck = null;
  }

  /**
   * Obtener todas las integraciones disponibles
   */
  getIntegrations() {
    return Object.entries(this.integrations).map(([code, config]) => ({
      code,
      name: config.name,
      description: config.description,
      category: config.category,
      country: config.country,
      required: config.required,
      available: !!config.service,
      status: this.statusCache.get(code) || INTEGRATION_STATUS.INACTIVE
    }));
  }

  /**
   * Obtener integración específica
   */
  getIntegration(code) {
    const config = this.integrations[code];
    if (!config) {
      return null;
    }

    return {
      code,
      ...config,
      service: undefined, // No exponer el servicio directamente
      available: !!config.service,
      status: this.statusCache.get(code) || INTEGRATION_STATUS.INACTIVE
    };
  }

  /**
   * Obtener servicio de integración
   */
  getService(code) {
    const config = this.integrations[code];
    return config?.service || null;
  }

  /**
   * Verificar estado de todas las integraciones
   */
  async healthCheck() {
    const results = {};

    for (const [code, config] of Object.entries(this.integrations)) {
      if (!config.service) {
        results[code] = {
          status: INTEGRATION_STATUS.INACTIVE,
          message: 'Servicio no disponible',
          timestamp: new Date().toISOString()
        };
        this.statusCache.set(code, INTEGRATION_STATUS.INACTIVE);
        continue;
      }

      if (config.service.estadoConocido) {
        results[code] = config.service.estadoConocido();
        this.statusCache.set(code, results[code].status);
        continue;
      }

      try {
        const testResult = await config.service.testConnectivity();
        const status = testResult.success
          ? (enSimulacion(config.service, testResult) ? INTEGRATION_STATUS.SIMULATION : INTEGRATION_STATUS.ACTIVE)
          : INTEGRATION_STATUS.ERROR;

        results[code] = {
          status,
          environment: testResult.environment,
          simulationMode: enSimulacion(config.service, testResult),
          message: testResult.message,
          timestamp: new Date().toISOString()
        };

        this.statusCache.set(code, status);
      } catch (error) {
        results[code] = {
          status: INTEGRATION_STATUS.ERROR,
          message: error.message,
          timestamp: new Date().toISOString()
        };
        this.statusCache.set(code, INTEGRATION_STATUS.ERROR);
      }
    }

    this.lastHealthCheck = new Date().toISOString();

    return {
      timestamp: this.lastHealthCheck,
      integrations: results,
      summary: {
        total: Object.keys(results).length,
        active: Object.values(results).filter(r => r.status === INTEGRATION_STATUS.ACTIVE).length,
        simulation: Object.values(results).filter(r => r.status === INTEGRATION_STATUS.SIMULATION).length,
        error: Object.values(results).filter(r => r.status === INTEGRATION_STATUS.ERROR).length,
        unchecked: Object.values(results).filter(r => r.status === INTEGRATION_STATUS.UNCHECKED).length,
        inactive: Object.values(results).filter(r => r.status === INTEGRATION_STATUS.INACTIVE).length
      }
    };
  }

  /**
   * Verificar integración específica
   */
  async checkIntegration(code) {
    const config = this.integrations[code];
    if (!config?.service) {
      return {
        code,
        status: INTEGRATION_STATUS.INACTIVE,
        message: 'Servicio no disponible'
      };
    }

    try {
      const testResult = await config.service.testConnectivity();
      const status = testResult.success
        ? (enSimulacion(config.service, testResult) ? INTEGRATION_STATUS.SIMULATION : INTEGRATION_STATUS.ACTIVE)
        : INTEGRATION_STATUS.ERROR;

      this.statusCache.set(code, status);

      return {
        code,
        status,
        ...testResult,
        simulationMode: enSimulacion(config.service, testResult)
      };
    } catch (error) {
      this.statusCache.set(code, INTEGRATION_STATUS.ERROR);
      return {
        code,
        status: INTEGRATION_STATUS.ERROR,
        error: error.message
      };
    }
  }

  /**
   * Obtener información de todos los servicios
   */
  async getServicesInfo() {
    const info = {};

    for (const [code, config] of Object.entries(this.integrations)) {
      if (config.service?.getInfo) {
        info[code] = {
          ...config.service.getInfo(),
          category: config.category,
          country: config.country
        };
      } else {
        info[code] = {
          service: code,
          available: false,
          category: config.category,
          country: config.country
        };
      }
    }

    return info;
  }

  /**
   * Procesar operación que requiere múltiples integraciones
   */
  async processMultiIntegrationOperation(operationData) {
    const {
      type,
      declaration,
      goods,
      operator,
      options = {}
    } = operationData;

    const results = {
      timestamp: new Date().toISOString(),
      operations: [],
      summary: {
        total: 0,
        success: 0,
        failed: 0,
        pending: 0
      }
    };

    try {
      // 1. Determinar integraciones necesarias
      const requiredIntegrations = await this._determineRequiredIntegrations(operationData);

      results.summary.total = requiredIntegrations.length;

      // 2. Ejecutar operaciones en cada integración
      for (const integration of requiredIntegrations) {
        const operationResult = await this._executeIntegrationOperation(
          integration,
          operationData
        );

        results.operations.push(operationResult);

        if (operationResult.success) {
          results.summary.success++;
        } else if (operationResult.pending) {
          results.summary.pending++;
        } else {
          results.summary.failed++;
        }
      }

      // 3. Determinar estado global
      results.globalStatus = results.summary.failed > 0
        ? 'partial_failure'
        : (results.summary.pending > 0 ? 'pending' : 'success');

      return results;
    } catch (error) {
      logger.error('IntegrationManager: Error en operación multi-integración:', error);
      throw error;
    }
  }

  /**
   * Sincronizar estado con todas las integraciones para una operación
   */
  async syncOperationStatus(operationId, operationType) {
    const syncResults = {
      operationId,
      operationType,
      timestamp: new Date().toISOString(),
      integrations: []
    };

    for (const [code, config] of Object.entries(this.integrations)) {
      if (!config.service) continue;

      try {
        // Intentar sincronizar según el tipo de operación
        let status = null;

        if (operationType === 'transit' && code === 'NCTS') {
          status = await config.service.getDeclarationStatus(operationId);
        } else if (operationType === 'sanitary' && code === 'TRACES') {
          status = await config.service.getCHEDStatus(operationId);
        } else if (operationType === 'declaration' && code === 'VUA') {
          status = await config.service.queryStatus(operationId);
        }

        if (status) {
          syncResults.integrations.push({
            code,
            name: config.name,
            ...status
          });
        }
      } catch (error) {
        syncResults.integrations.push({
          code,
          name: config.name,
          error: error.message
        });
      }
    }

    return syncResults;
  }

  /**
   * Obtener controles requeridos para una operación
   */
  async getRequiredControls(operationData) {
    const controls = {
      customs: [],
      health: [],
      transit: [],
      other: []
    };

    // Controles aduaneros (VUA)
    if (vuaService) {
      try {
        const vuaControls = await vuaService.getRequiredControls(operationData);
        if (vuaControls.success) {
          controls.customs = vuaControls.controls.filter(c => c.authority === 'AEAT');
          controls.other = vuaControls.controls.filter(c => c.authority !== 'AEAT');
        }
      } catch (error) {
        logger.error('Error obteniendo controles VUA:', error);
      }
    }

    // Controles sanitarios (TRACES)
    if (tracesService) {
      try {
        for (const item of operationData.goods || []) {
          const chedType = tracesService.determineCHEDType(item);
          if (chedType) {
            controls.health.push({
              type: chedType.type,
              name: chedType.name,
              authority: chedType.authority,
              required: true,
              taricCode: item.taricCode
            });
          }
        }
      } catch (error) {
        logger.error('Error determinando controles TRACES:', error);
      }
    }

    // Controles de tránsito (NCTS)
    if (operationData.requiresTransit && nctsService) {
      controls.transit.push({
        type: operationData.transitType || 'T1',
        service: 'NCTS',
        guaranteeRequired: true
      });
    }

    return {
      ...controls,
      summary: {
        customs: controls.customs.length,
        health: controls.health.length,
        transit: controls.transit.length,
        other: controls.other.length,
        total: controls.customs.length + controls.health.length + controls.transit.length + controls.other.length
      }
    };
  }

  /**
   * Obtener estadísticas de uso de integraciones
   */
  getUsageStats() {
    // LUCI no cuenta las llamadas a cada integracion: se dice, no se inventa.
    return {
      period: 'last_30_days',
      integrations: null,
      totals: null,
      message: 'LUCI todavía no mide el uso de las integraciones'
    };
  }

  /**
   * Obtener configuración de ambiente
   */
  getEnvironmentConfig() {
    const config = {};

    for (const [code, integration] of Object.entries(this.integrations)) {
      if (integration.service?.getConfig) {
        config[code] = integration.service.getConfig();
      } else {
        config[code] = {
          available: false
        };
      }
    }

    return config;
  }

  /**
   * Información del gestor
   */
  getInfo() {
    return {
      service: 'Integration Manager',
      version: '1.0.0',
      totalIntegrations: Object.keys(this.integrations).length,
      availableIntegrations: Object.values(this.integrations).filter(i => !!i.service).length,
      lastHealthCheck: this.lastHealthCheck,
      description: 'Gestor centralizado de integraciones con sistemas externos'
    };
  }

  // ============================================
  // MÉTODOS PRIVADOS
  // ============================================

  /**
   * Determinar integraciones requeridas para una operación
   */
  async _determineRequiredIntegrations(operationData) {
    const required = [];

    // Siempre necesita VUA para declaraciones
    if (operationData.type === 'import' || operationData.type === 'export') {
      required.push({
        code: 'VUA',
        operation: 'submitDocument',
        priority: 1
      });
    }

    // TRACES si hay productos sanitarios/veterinarios
    const goods = operationData.goods || [];
    for (const item of goods) {
      if (tracesService) {
        const chedType = tracesService.determineCHEDType(item);
        if (chedType && !required.find(r => r.code === 'TRACES')) {
          required.push({
            code: 'TRACES',
            operation: 'createCHED',
            chedType: chedType.type,
            priority: 2
          });
        }
      }
    }

    // NCTS si es tránsito
    if (operationData.requiresTransit) {
      required.push({
        code: 'NCTS',
        operation: 'createTransitDeclaration',
        priority: 3
      });
    }

    // AEAT para declaraciones directas
    if (operationData.directAEAT) {
      required.push({
        code: 'AEAT',
        operation: 'submitDeclaration',
        priority: 1
      });
    }

    // PUE controls (ROHS, COM, ECO, CAL)
    const pueControls = this._determinePUEControls(goods);
    for (const pueControl of pueControls) {
      required.push({
        code: 'VUA',
        operation: 'submitPUERequest',
        pueType: pueControl.type,
        priority: 2,
        reason: pueControl.reason
      });
    }

    return required.sort((a, b) => a.priority - b.priority);
  }

  /**
   * Determinar controles PUE requeridos basados en codigos TARIC
   */
  _determinePUEControls(goods) {
    const pueControls = [];

    // TARIC codes that require PUE controls
    const PUE_TARIC_MAP = {
      ROHS: [
        '8415', '8418', '8421', '8443', '8450', '8451', '8467', '8470', '8471', '8472',
        '8501', '8504', '8508', '8509', '8510', '8513', '8516', '8517', '8518', '8519',
        '8521', '8523', '8525', '8526', '8527', '8528', '8531', '8539', '8541', '8543',
        '9001', '9002', '9005', '9006', '9018', '9027', '9028', '9030', '9031', '9032',
        '9101', '9102', '9103', '9104', '9105', '9504'
      ],
      COM: ['9503', '3926', '4015', '4203', '6210', '6211', '6216', '6307', '6506', '9004',
            '8536', '8537', '8544', '8425', '8426', '8427', '8428', '8429', '8430',
            '7321', '8419', '3601', '3602', '3603', '3604'],
      ECO: ['07', '08', '09', '10', '11', '12', '2204', '2205', '1509', '1510',
            '50', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63',
            '3303', '3304', '3305', '3306', '3307'],
      CAL: ['50', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63',
            '64', '69', '70', '94']
    };

    const controlsFound = new Set();

    for (const item of goods || []) {
      const taric = item.taricCode || '';

      for (const [pueType, codes] of Object.entries(PUE_TARIC_MAP)) {
        if (!controlsFound.has(pueType)) {
          const matches = codes.some(code => taric.startsWith(code));
          if (matches) {
            controlsFound.add(pueType);
            pueControls.push({
              type: pueType,
              reason: `TARIC ${taric} requiere control PUE ${pueType}`,
              taricCode: taric
            });
          }
        }
      }
    }

    return pueControls;
  }

  /**
   * Ejecutar operación en una integración específica
   */
  async _executeIntegrationOperation(integration, operationData) {
    const service = this.getService(integration.code);
    // El adaptador de la AEAT solo da el estado: no presenta declaraciones.
    if (!service || (integration.operation === 'submitDeclaration' && !service.submitH1)) {
      return {
        code: integration.code,
        operation: integration.operation,
        success: false,
        error: 'Servicio no disponible'
      };
    }

    try {
      let result;

      switch (integration.operation) {
        case 'submitDocument':
          result = await service.submitDocument(this._prepareVUAData(operationData));
          break;
        case 'createCHED':
          result = await service.createCHED(this._prepareTRACESData(operationData, integration.chedType));
          break;
        case 'createTransitDeclaration':
          result = await service.createTransitDeclaration(this._prepareNCTSData(operationData));
          break;
        case 'submitDeclaration':
          result = await service.submitH1(this._prepareAEATData(operationData));
          break;
        default:
          throw new Error(`Operación no soportada: ${integration.operation}`);
      }

      return {
        code: integration.code,
        operation: integration.operation,
        success: result.success,
        pending: result.pending,
        reference: result.vuaReference || result.reference || result.mrn,
        status: result.status,
        message: result.message
      };
    } catch (error) {
      return {
        code: integration.code,
        operation: integration.operation,
        success: false,
        error: error.message
      };
    }
  }

  _prepareVUAData(operationData) {
    return {
      serviceType: operationData.type === 'import' ? 'DUA_IMPORT' : 'DUA_EXPORT',
      operatorNIF: operationData.operator?.nif,
      operatorName: operationData.operator?.name,
      customsOffice: operationData.customsOffice,
      content: operationData.declaration
    };
  }

  _prepareTRACESData(operationData, chedType) {
    return {
      type: chedType,
      goods: operationData.goods?.[0],
      originCountry: operationData.originCountry,
      consignee: operationData.operator,
      borderControlPost: operationData.entryPoint
    };
  }

  _prepareNCTSData(operationData) {
    return {
      transitType: operationData.transitType || 'T1',
      principal: operationData.operator,
      departureOffice: operationData.departureOffice,
      destinationOffice: operationData.destinationOffice,
      goods: operationData.goods
    };
  }

  _prepareAEATData(operationData) {
    return operationData.declaration;
  }
}

module.exports = new IntegrationManager();
