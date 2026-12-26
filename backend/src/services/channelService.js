/**
 * Channel Service
 * Servicio para gestion de circuitos de inspeccion AEAT
 *
 * Circuitos:
 * - VERDE: Levante automatico, mercancia puede retirarse
 * - AMARILLO: Certificados pendientes, esperar documentacion
 * - NARANJA: Revision documental, se crea requerimiento automatico
 * - ROJO: Inspeccion fisica, se programa cita con aduana
 */

const logger = require('../config/logger');
const { Expedition, Requirement, Document } = require('../models');
const emailService = require('./emailService');

// Configuracion de canales
const CHANNEL_CONFIG = {
  green: {
    code: 'green',
    label: 'Canal Verde',
    description: 'Levante automatico',
    action: 'release',
    createRequirement: false,
    notifyClient: true,
    expeditionStatus: 'green_channel'
  },
  yellow: {
    code: 'yellow',
    label: 'Canal Amarillo',
    description: 'Certificados pendientes',
    action: 'await_certificates',
    createRequirement: false,
    notifyClient: true,
    expeditionStatus: 'yellow_channel'
  },
  orange: {
    code: 'orange',
    label: 'Canal Naranja',
    description: 'Revision documental',
    action: 'documentary_review',
    createRequirement: true,
    notifyClient: true,
    expeditionStatus: 'orange_channel'
  },
  red: {
    code: 'red',
    label: 'Canal Rojo',
    description: 'Inspeccion fisica',
    action: 'physical_inspection',
    createRequirement: true,
    notifyClient: true,
    expeditionStatus: 'red_channel'
  }
};

// Tipos de documentos que pueden estar pendientes en canal amarillo
const REQUIRED_CERTIFICATES = {
  sanitary: { code: 'sanitary_certificate', name: 'Certificado Sanitario', authority: 'SANIDAD' },
  phytosanitary: { code: 'phytosanitary_certificate', name: 'Certificado Fitosanitario', authority: 'MAPA' },
  veterinary: { code: 'veterinary_certificate', name: 'Certificado Veterinario', authority: 'MAPA' },
  soivre: { code: 'soivre_certificate', name: 'Certificado SOIVRE', authority: 'SOIVRE' },
  origin: { code: 'certificate_of_origin', name: 'Certificado de Origen', authority: 'AEAT' },
  eur1: { code: 'eur1', name: 'Certificado EUR.1', authority: 'AEAT' },
  forma: { code: 'form_a', name: 'Form A (SPG)', authority: 'AEAT' },
  atr: { code: 'atr', name: 'Certificado ATR', authority: 'AEAT' },
  cites: { code: 'cites_permit', name: 'Permiso CITES', authority: 'MITERD' },
  reach: { code: 'reach_declaration', name: 'Declaracion REACH', authority: 'MITERD' }
};

class ChannelService {
  constructor() {
    logger.info('Channel Service initialized');
  }

  /**
   * Procesar asignacion de canal despues de envio a AEAT
   * @param {string} expeditionId - ID del expediente
   * @param {string} channel - Canal asignado (green, yellow, orange, red)
   * @param {object} aeatResponse - Respuesta completa de AEAT
   * @param {object} user - Usuario que realiza la operacion
   */
  async processChannelAssignment(expeditionId, channel, aeatResponse, user) {
    logger.info(`Processing channel assignment: ${channel} for expedition ${expeditionId}`);

    const expedition = await Expedition.findById(expeditionId);
    if (!expedition) {
      throw new Error('Expediente no encontrado');
    }

    const channelConfig = CHANNEL_CONFIG[channel];
    if (!channelConfig) {
      throw new Error(`Canal no reconocido: ${channel}`);
    }

    let result = {
      channel,
      channelConfig,
      actions: []
    };

    // Procesar segun tipo de canal
    switch (channel) {
      case 'green':
        result = await this._processGreenChannel(expedition, aeatResponse, user);
        break;
      case 'yellow':
        result = await this._processYellowChannel(expedition, aeatResponse, user);
        break;
      case 'orange':
        result = await this._processOrangeChannel(expedition, aeatResponse, user);
        break;
      case 'red':
        result = await this._processRedChannel(expedition, aeatResponse, user);
        break;
    }

    // Actualizar estado del expediente
    expedition.status = channelConfig.expeditionStatus;
    expedition.declaration.channel = channel;
    expedition.declaration.channelAssignedAt = new Date();

    // Agregar evento al timeline
    expedition.timeline.push({
      action: 'channel_assigned',
      description: `Canal asignado: ${channelConfig.label} - ${channelConfig.description}`,
      userId: user?._id,
      performedBy: user?.name || 'Sistema',
      timestamp: new Date(),
      metadata: {
        channel,
        mrn: expedition.declaration.mrn,
        ...result
      }
    });

    await expedition.save();

    // Notificar al cliente si corresponde
    if (channelConfig.notifyClient) {
      await this._notifyClient(expedition, channel, result);
    }

    return result;
  }

  /**
   * Canal Verde - Levante automatico
   */
  async _processGreenChannel(expedition, aeatResponse, user) {
    logger.info(`Processing GREEN channel for ${expedition.expeditionId}`);

    // Registrar fecha de levante
    expedition.declaration.levanteDate = new Date();
    expedition.declaration.levanteNumber = this._generateLevanteNumber(expedition);

    // Generar documento de levante
    const levanteDoc = await this._generateLevanteDocument(expedition);

    return {
      channel: 'green',
      success: true,
      levanteDate: expedition.declaration.levanteDate,
      levanteNumber: expedition.declaration.levanteNumber,
      levanteDocument: levanteDoc,
      actions: ['Levante generado', 'Mercancia puede retirarse'],
      message: 'CANAL VERDE - Levante autorizado. La mercancia puede retirarse del recinto aduanero.'
    };
  }

  /**
   * Canal Amarillo - Certificados pendientes
   */
  async _processYellowChannel(expedition, aeatResponse, user) {
    logger.info(`Processing YELLOW channel for ${expedition.expeditionId}`);

    // Identificar certificados faltantes basado en la mercancia
    const pendingCertificates = await this._identifyPendingCertificates(expedition);

    // Guardar certificados pendientes en el expediente
    expedition.pendingCertificates = pendingCertificates;

    return {
      channel: 'yellow',
      success: true,
      pendingCertificates,
      actions: pendingCertificates.map(c => `Pendiente: ${c.name}`),
      message: `CANAL AMARILLO - Pendiente recibir ${pendingCertificates.length} certificado(s). Una vez recibidos, se reevaluara automaticamente.`
    };
  }

  /**
   * Canal Naranja - Revision documental
   */
  async _processOrangeChannel(expedition, aeatResponse, user) {
    logger.info(`Processing ORANGE channel for ${expedition.expeditionId}`);

    // Crear requerimiento automatico
    const requirement = await this._createDocumentaryRequirement(expedition, aeatResponse, user);

    return {
      channel: 'orange',
      success: true,
      requirementId: requirement._id,
      requirementNumber: requirement.requirementNumber,
      deadline: requirement.deadline,
      requestedItems: requirement.requestedItems,
      actions: [
        'Requerimiento documental creado',
        `Numero: ${requirement.requirementNumber}`,
        `Plazo: ${requirement.deadline?.toLocaleDateString('es-ES') || 'No especificado'}`
      ],
      message: 'CANAL NARANJA - Revision documental requerida. Se ha creado un requerimiento con los documentos solicitados.'
    };
  }

  /**
   * Canal Rojo - Inspeccion fisica
   */
  async _processRedChannel(expedition, aeatResponse, user) {
    logger.info(`Processing RED channel for ${expedition.expeditionId}`);

    // Crear requerimiento de inspeccion fisica
    const requirement = await this._createPhysicalInspectionRequirement(expedition, aeatResponse, user);

    return {
      channel: 'red',
      success: true,
      requirementId: requirement._id,
      requirementNumber: requirement.requirementNumber,
      inspectionType: 'physical',
      schedulingRequired: true,
      actions: [
        'Inspeccion fisica requerida',
        'Mercancia retenida en recinto',
        'Programar cita con inspector'
      ],
      message: 'CANAL ROJO - Inspeccion fisica requerida. La mercancia permanecera en el recinto aduanero hasta completar la inspeccion.'
    };
  }

  /** Vencimiento del requerimiento en «Plazos»; si falla, el requerimiento sigue. */
  async _reflejarEnPlazos(requirement, user) {
    try {
      await require('./deadlineService').syncRequirement(requirement, user?._id);
    } catch (error) {
      logger.error(`Requerimiento sin reflejar en Plazos: ${error.message}`);
    }
  }

  /**
   * Crear requerimiento documental automatico (Canal Naranja)
   */
  async _createDocumentaryRequirement(expedition, aeatResponse, user) {
    // Determinar documentos solicitados basado en el tipo de mercancia
    const requestedItems = this._determineRequestedDocuments(expedition, 'documentary');

    // Calcular deadline (normalmente 10 dias habiles)
    const deadline = this._calculateDeadline(10);

    const requirement = new Requirement({
      expeditionId: expedition._id,
      // Sin empresa no sale en ningun listado: todos filtran por ella.
      tenantId: expedition.tenantId,
      mrn: expedition.declaration.mrn,
      requirementType: 'documentary',
      issuingAuthority: 'AEAT',
      channel: 'orange',
      status: 'pending',
      subject: `Revision Documental - ${expedition.expeditionId}`,
      description: aeatResponse.aeatResponse?.description ||
        'Se requiere revision de la documentacion presentada. Por favor, aporte los documentos indicados.',
      deadline,
      deadlineProvisional: true, // la aduana aun no ha dicho su plazo
      requestedItems,
      priority: 'high',
      createdBy: user?._id,
      // El timeline de Requirement usa `action` (no `event`) y `performedBy` es
      // un ObjectId (ref User), no un nombre. Meter user.name (string) en
      // performedBy reventaba el save con "Cast to ObjectId failed" y tumbaba
      // TODA asignacion de canal naranja con un usuario real.
      timeline: [{
        action: 'created',
        description: 'Requerimiento creado automaticamente por asignacion de canal naranja',
        performedBy: user?._id,
        timestamp: new Date()
      }]
    });

    await requirement.save();

    await this._reflejarEnPlazos(requirement, user);

    logger.info(`Documentary requirement created: ${requirement.requirementNumber}`);

    return requirement;
  }

  /**
   * Crear requerimiento de inspeccion fisica (Canal Rojo)
   */
  async _createPhysicalInspectionRequirement(expedition, aeatResponse, user) {
    const requestedItems = this._determineRequestedDocuments(expedition, 'physical');

    const deadline = this._calculateDeadline(5); // Inspecciones tienen plazo mas corto

    const requirement = new Requirement({
      expeditionId: expedition._id,
      // Sin empresa no sale en ningun listado: todos filtran por ella.
      tenantId: expedition.tenantId,
      mrn: expedition.declaration.mrn,
      requirementType: 'physical',
      issuingAuthority: 'AEAT',
      channel: 'red',
      status: 'pending',
      subject: `Inspeccion Fisica - ${expedition.expeditionId}`,
      description: 'Inspeccion fisica requerida por la autoridad aduanera. Se debe programar cita en el recinto.',
      deadline,
      deadlineProvisional: true, // la aduana aun no ha dicho su plazo
      requestedItems,
      // El enum de priority es ['low','normal','high','urgent']: 'critical' no
      // existe y reventaba el save de TODO canal rojo con ValidationError. La
      // inspeccion fisica es la maxima urgencia disponible.
      priority: 'urgent',
      physicalInspection: {
        scheduled: false,
        inspectionType: aeatResponse.inspectionType || 'complete',
        location: {
          recintoCode: expedition.transport?.recintoCode,
          name: expedition.transport?.recintoName,
          address: expedition.transport?.recintoAddress
        }
      },
      createdBy: user?._id,
      // Mismo bug que en el requerimiento documental: `action` (no `event`) y
      // performedBy como ObjectId, no como nombre de usuario.
      timeline: [{
        action: 'created',
        description: 'Requerimiento creado automaticamente por asignacion de canal rojo',
        performedBy: user?._id,
        timestamp: new Date()
      }]
    });

    await requirement.save();

    await this._reflejarEnPlazos(requirement, user);

    logger.info(`Physical inspection requirement created: ${requirement.requirementNumber}`);

    return requirement;
  }

  /**
   * Determinar documentos solicitados segun tipo de requerimiento y mercancia
   */
  _determineRequestedDocuments(expedition, requirementType) {
    const items = [];

    // Documentos base siempre solicitados en revision documental
    if (requirementType === 'documentary') {
      items.push({
        itemType: 'document',
        code: 'N380',
        description: 'Factura comercial',
        mandatory: true,
        provided: this._hasDocument(expedition, 'commercial_invoice')
      });

      items.push({
        itemType: 'document',
        code: 'N714',
        description: 'Packing List (Lista de contenido)',
        mandatory: true,
        provided: this._hasDocument(expedition, 'packing_list')
      });

      items.push({
        itemType: 'document',
        code: 'N785',
        description: 'Conocimiento de embarque / AWB / CMR',
        mandatory: true,
        provided: this._hasDocument(expedition, ['bill_of_lading', 'air_waybill', 'cmr'])
      });

      // Verificar si necesita certificado de origen
      if (this._requiresOriginCertificate(expedition)) {
        items.push({
          itemType: 'document',
          code: 'U069',
          description: 'Certificado de origen',
          mandatory: expedition.declaration.preference !== '100',
          provided: this._hasDocument(expedition, 'certificate_of_origin')
        });
      }

      // Agregar documentos especificos segun TARIC
      const taricSpecificDocs = this._getTaricSpecificDocuments(expedition);
      items.push(...taricSpecificDocs);
    }

    // Documentos para inspeccion fisica.
    // itemType debe ser uno del enum de RequestedItemSchema
    // (['document','clarification','valuation_proof','origin_proof',
    // 'classification_proof','physical_inspection','sample','other']). Usar
    // 'presence'/'action' reventaba el save del canal rojo con ValidationError.
    if (requirementType === 'physical') {
      items.push({
        itemType: 'physical_inspection',
        code: 'PHYSICAL',
        description: 'Presencia de la mercancia en recinto',
        mandatory: true,
        provided: false
      });

      items.push({
        itemType: 'document',
        code: 'N380',
        description: 'Factura comercial original',
        mandatory: true,
        provided: false
      });

      items.push({
        itemType: 'other',
        code: 'CITA',
        description: 'Programar cita con inspector',
        mandatory: true,
        provided: false
      });
    }

    return items;
  }

  /**
   * Verificar si el expediente tiene un tipo de documento
   */
  _hasDocument(expedition, docTypes) {
    if (!expedition.documents || expedition.documents.length === 0) {
      return false;
    }

    const types = Array.isArray(docTypes) ? docTypes : [docTypes];
    return expedition.documents.some(doc =>
      types.includes(doc.type) && doc.status === 'validated'
    );
  }

  /**
   * Verificar si requiere certificado de origen
   */
  _requiresOriginCertificate(expedition) {
    // Si tiene preferencia arancelaria distinta de 100 (terceros paises)
    if (expedition.declaration?.preference && expedition.declaration.preference !== '100') {
      return true;
    }

    // Verificar origen de los goods
    const nonEUOrigins = expedition.goods?.filter(g => {
      const country = g.originCountry;
      const euCountries = ['ES', 'FR', 'DE', 'IT', 'PT', 'NL', 'BE', 'AT', 'PL', 'SE', 'DK', 'FI', 'IE', 'GR', 'CZ', 'RO', 'HU', 'SK', 'BG', 'HR', 'SI', 'LT', 'LV', 'EE', 'CY', 'LU', 'MT'];
      return !euCountries.includes(country);
    });

    return nonEUOrigins?.length > 0;
  }

  /**
   * Obtener documentos especificos segun TARIC
   */
  _getTaricSpecificDocuments(expedition) {
    const items = [];
    const taricCodes = expedition.goods?.map(g => g.taricCode) || [];

    // Productos que requieren certificado sanitario (capitulos 02-05, 15-23)
    const sanitaryChapters = ['02', '03', '04', '05', '15', '16', '17', '18', '19', '20', '21', '22', '23'];
    if (taricCodes.some(t => t && sanitaryChapters.includes(t.substring(0, 2)))) {
      items.push({
        itemType: 'document',
        code: 'CERT-SANITARIO',
        description: 'Certificado Sanitario / Veterinario',
        mandatory: true,
        provided: false,
        authority: 'MAPA'
      });
    }

    // Productos que requieren certificado fitosanitario (capitulo 06-14)
    const phytoChapters = ['06', '07', '08', '09', '10', '11', '12', '13', '14'];
    if (taricCodes.some(t => t && phytoChapters.includes(t.substring(0, 2)))) {
      items.push({
        itemType: 'document',
        code: 'N851',
        description: 'Certificado Fitosanitario',
        mandatory: true,
        provided: false,
        authority: 'MAPA'
      });
    }

    // Productos textiles (capitulos 50-63)
    const textileChapters = ['50', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63'];
    if (taricCodes.some(t => t && textileChapters.includes(t.substring(0, 2)))) {
      items.push({
        itemType: 'document',
        code: 'COMPOSICION',
        description: 'Composicion del producto textil',
        mandatory: true,
        provided: false
      });
    }

    // Productos electronicos (capitulo 85)
    if (taricCodes.some(t => t && t.substring(0, 2) === '85')) {
      items.push({
        itemType: 'document',
        code: 'DOC-CE',
        description: 'Declaracion CE de conformidad',
        mandatory: false,
        provided: false
      });
    }

    return items;
  }

  /**
   * Identificar certificados pendientes para canal amarillo
   */
  async _identifyPendingCertificates(expedition) {
    const pending = [];

    // Analizar los TARIC para determinar certificados requeridos
    const taricDocs = this._getTaricSpecificDocuments(expedition);

    for (const doc of taricDocs) {
      if (!doc.provided) {
        pending.push({
          code: doc.code,
          name: doc.description,
          authority: doc.authority || 'AEAT',
          mandatory: doc.mandatory
        });
      }
    }

    // Verificar certificado de origen si aplica
    if (this._requiresOriginCertificate(expedition) &&
        !this._hasDocument(expedition, 'certificate_of_origin')) {
      pending.push({
        code: 'U069',
        name: 'Certificado de Origen',
        authority: 'AEAT',
        mandatory: true
      });
    }

    return pending;
  }

  /**
   * Calcular deadline en dias habiles
   */
  _calculateDeadline(businessDays) {
    const deadline = new Date();
    let daysAdded = 0;

    while (daysAdded < businessDays) {
      deadline.setDate(deadline.getDate() + 1);
      // Saltar fines de semana
      if (deadline.getDay() !== 0 && deadline.getDay() !== 6) {
        daysAdded++;
      }
    }

    return deadline;
  }

  /**
   * Referencia INTERNA de LUCI para el levante. No es un numero de la AEAT: el
   * levante oficial lo acredita la AEAT (MRN, CSV y justificante de su sede).
   * El prefijo LUCI- evita que se confunda con un dato oficial.
   */
  _generateLevanteNumber(expedition) {
    const year = new Date().getFullYear();
    const random = Math.random().toString(36).substring(2, 8).toUpperCase();
    return `LUCI-LEV${year}${random}`;
  }

  /**
   * Generar documento de levante
   */
  async _generateLevanteDocument(expedition) {
    // Resumen INTERNO de LUCI. No es el levante oficial ni lleva firma de la AEAT:
    // el levante oficial es el que acredita la AEAT (MRN, CSV, justificante).
    const levanteData = {
      interno: true,
      aviso: 'Resumen interno de LUCI: no es un documento de la AEAT. El levante oficial se acredita con el MRN y el CSV o justificante de la Sede de la AEAT.',
      levanteNumber: expedition.declaration.levanteNumber,
      mrn: expedition.declaration.mrn,
      csvAeat: expedition.declaration.aeatResponse?.csv || expedition.declaration.csv || null,
      expeditionId: expedition.expeditionId,
      importer: expedition.client?.companyName,
      importerEori: expedition.client?.eori,
      customsOffice: expedition.declaration.customsOffice,
      releaseDate: new Date().toISOString(),
      goods: expedition.goods?.map((g, i) => ({
        item: i + 1,
        description: g.description,
        taric: g.taricCode,
        packages: g.packages?.quantity,
        weight: g.grossWeight
      }))
    };

    logger.info(`Levante document generated: ${levanteData.levanteNumber}`);

    return levanteData;
  }

  /**
   * Notificar al cliente sobre el resultado del canal
   */
  async _notifyClient(expedition, channel, result) {
    try {
      const client = expedition.client;
      if (!client?.contact?.email) {
        logger.warn(`No client email for notification: ${expedition.expeditionId}`);
        return;
      }

      const channelConfig = CHANNEL_CONFIG[channel];
      const subject = `[LUCI] ${channelConfig.label} - Expediente ${expedition.expeditionId}`;

      let body = `Estimado cliente,\n\n`;
      body += `Le informamos que su expediente ${expedition.expeditionId} ha sido asignado a ${channelConfig.label}.\n\n`;
      body += `${result.message}\n\n`;

      if (result.actions && result.actions.length > 0) {
        body += `Acciones:\n`;
        result.actions.forEach(action => {
          body += `- ${action}\n`;
        });
      }

      body += `\nMRN: ${expedition.declaration.mrn}\n`;
      body += `\nPuede consultar el estado en nuestro portal de cliente.\n`;
      body += `\nAtentamente,\nLUCI - Agente de Aduanas Digital`;

      const envio = await emailService.sendEmail({
        to: client.contact.email,
        subject,
        text: body
      });

      // `sendEmail` NO lanza cuando falla: devuelve `{success:false}`. Escribir
      // "Client notified" sin mirarlo dejaba en el log la constancia de un aviso
      // de canal que el cliente nunca recibio. No se propaga el fallo: notificar
      // es accesorio y no debe interrumpir el procesado del canal.
      if (envio && envio.success === false) {
        const motivo = envio.reason || envio.error || 'motivo desconocido';
        logger.warn(`Client NOT notified about ${channel} channel: ${client.contact.email}: ${motivo}`);
      } else {
        logger.info(`Client notified about ${channel} channel: ${client.contact.email}`);
      }

    } catch (error) {
      logger.error('Error notifying client:', error);
      // No lanzamos el error para no interrumpir el flujo principal
    }
  }

  /**
   * Reevaluar canal amarillo cuando se reciben certificados
   */
  async reevaluateYellowChannel(expeditionId, user) {
    const expedition = await Expedition.findById(expeditionId).populate('documents');

    if (!expedition || expedition.declaration?.channel !== 'yellow') {
      throw new Error('Expediente no encontrado o no esta en canal amarillo');
    }

    // Verificar si ya estan todos los certificados
    const pendingCerts = await this._identifyPendingCertificates(expedition);

    if (pendingCerts.length === 0) {
      // Todos los certificados recibidos - cambiar a verde
      expedition.declaration.channel = 'green';
      expedition.status = 'green_channel';
      expedition.declaration.levanteDate = new Date();
      expedition.declaration.levanteNumber = this._generateLevanteNumber(expedition);

      expedition.timeline.push({
        action: 'channel_upgraded',
        description: 'Canal actualizado de AMARILLO a VERDE - Todos los certificados recibidos',
        userId: user?._id,
        performedBy: user?.name || 'Sistema',
        timestamp: new Date()
      });

      await expedition.save();

      // Notificar levante
      await this._notifyClient(expedition, 'green', {
        message: 'Sus certificados han sido verificados. LEVANTE AUTORIZADO.'
      });

      return {
        success: true,
        newChannel: 'green',
        message: 'Certificados verificados. Levante autorizado.'
      };
    }

    return {
      success: false,
      stillPending: pendingCerts,
      message: `Aun faltan ${pendingCerts.length} certificado(s)`
    };
  }

  /**
   * Obtener configuracion de un canal
   */
  getChannelConfig(channel) {
    return CHANNEL_CONFIG[channel] || null;
  }

  /**
   * Obtener todos los canales
   */
  getAllChannels() {
    return CHANNEL_CONFIG;
  }
}

module.exports = new ChannelService();
