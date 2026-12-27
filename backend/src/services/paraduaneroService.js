/**
 * Paraduanero Service
 * Servicio para gestion de controles paraduaneros
 *
 * Determina automaticamente que controles aplican segun:
 * - Codigo TARIC de la mercancia
 * - Pais de origen
 * - Tipo de operacion (import/export)
 * - Uso final declarado
 */

const logger = require('../config/logger');
const { buscarRohsRaee, buscarSoivreSeguridad, VERSIONES } = require('./paraduanero/listasOficiales');
const { medidasUeDe } = require('./paraduanero/medidasUe');
const { calidadComercial } = require('./paraduanero/calidadComercial');
const { productosRegulados } = require('./paraduanero/productosRegulados');
const { esControlProhibido } = require('./paraduanero/prohibido');
const { controlCites } = require('./paraduanero/cites');
const { reglasImportacion } = require('./paraduanero/reglasImportacion');
const { reglasExportacion } = require('./paraduanero/reglasExportacion');
const { Expedition, ParaduaneroControl, Document } = require('../models');

/**
 * Carga un control paraduanero comprobando que pertenece a quien lo pide.
 * Mismo error que cuando no existe, para no confirmar ids de otra cuenta.
 * Sin userId (jobs) no se comprueba; los legacy sin createdBy pasan.
 */
async function _loadOwnedControl(id, userId) {
  const doc = await ParaduaneroControl.findById(id);
  if (!doc) {
    throw new Error('Control no encontrado');
  }
  if (userId && doc.createdBy && String(doc.createdBy) !== String(userId)) {
    throw new Error('Control no encontrado');
  }
  return doc;
}


// Los controles por mercancia estan en services/paraduanero/: reglasImportacion,
// reglasExportacion, productosRegulados, cites, calidadComercial y, para el
// SOIVRE de seguridad y RoHS/RAEE, listasOficiales.

// Grupo de producto de la lista SOIVRE -> subtipo del control y documentos. No
// llevan codigo de certificado: C057, Y923 e Y925, que se ponian aqui, son del
// TARIC para gases fluorados, residuos y mercurio de laboratorio.
const SOIVRE_POR_GRUPO = {
  TEXTIL: { subType: 'textiles', documents: [
    { code: 'COMPOSICION', name: 'Composición fibras', mandatory: true },
    { code: 'ETIQUETADO', name: 'Etiquetado conforme', mandatory: true }
  ] },
  CALZADO: { subType: 'industrial_products', documents: [
    { code: 'ETIQUETADO', name: 'Etiquetado conforme', mandatory: true }
  ] },
  JUGUETES: { subType: 'toys', inspection: true, documents: [
    { code: 'DOC-CE', name: 'Declaración CE conformidad', mandatory: true },
    { code: 'ENSAYO-EN71', name: 'Informe de ensayo EN 71', mandatory: true }
  ] },
  'PEQUEÑO ELECTRODOMESTICO': { subType: 'electrical', documents: [
    { code: 'DOC-CE', name: 'Declaración CE conformidad', mandatory: true }
  ] },
  PME: { subType: 'electrical', documents: [
    { code: 'DOC-CE', name: 'Declaración CE conformidad', mandatory: true }
  ] }
};
const SOIVRE_EPI = { subType: 'ppe', documents: [
  { code: 'DOC-CE', name: 'Declaración UE de conformidad (EPI)', mandatory: true }
] };
const SOIVRE_OTROS = { subType: 'industrial_products', documents: [
  { code: 'DOC-CE', name: 'Documentación de conformidad del producto', mandatory: true }
] };

// La medida TARIC de RoHS/RAEE (ROS, «todos erga omnes») excluye estos
// origenes: Turquia, Noruega, Islandia y Liechtenstein. Dato de la consulta
// TARIC de la AEAT para la 8471 30 que aporto la agente de aduanas en la UAT
// (10/Nov/2026); se aplica a toda la lista RoHS/RAEE.
const ORIGENES_EXCLUIDOS_ROHS_RAEE = ['TR', 'NO', 'IS', 'LI'];

const DOCUMENTO_ROHS = { code: 'ROHS', name: 'Declaración UE de conformidad RoHS (Directiva 2011/65/UE)', mandatory: true };
const DOCUMENTO_RAEE = { code: 'RAEE', name: 'Número de inscripción en el Registro Integrado Industrial de AEE (RD 110/2015)', mandatory: true };

// La agente de aduanas en la UAT (13/Nov/2026) senalo literal: "En SOIVRE
// siempre se tiene que adjuntar documentacion de factura y conocimiento de
// transporte". Se añaden a cualquier control SOIVRE (seguridad o RoHS/RAEE)
// que no los traiga ya, sin duplicar ni afectar a otros controles.
const DOCUMENTO_FACTURA_COMERCIAL_SOIVRE = { code: 'N380', name: 'Factura Comercial', mandatory: true };

// Documento de transporte segun el modo de la expedicion. Mismos codigos
// oficiales que usan h1Generator/aesGenerator (N705 BL, N740 AWB, N730 CMR,
// N720 CIM). Si no se conoce el modo se exige el generico N785.
const DOCUMENTO_TRANSPORTE_SOIVRE_POR_MODO = {
  maritime: { code: 'N705', name: 'Conocimiento de embarque (Bill of Lading)' },
  sea: { code: 'N705', name: 'Conocimiento de embarque (Bill of Lading)' },
  air: { code: 'N740', name: 'Carta de porte aéreo (Air Waybill)' },
  road: { code: 'N730', name: 'Carta de porte por carretera (CMR)' },
  rail: { code: 'N720', name: 'Carta de porte ferroviario (CIM)' }
};
const DOCUMENTO_TRANSPORTE_SOIVRE_GENERICO = { code: 'N785', name: 'Documento de transporte (BL/AWB/CMR)' };

const PRIORIDADES = ['low', 'normal', 'high', 'critical'];

// Paises con restricciones especiales
const HIGH_RISK_COUNTRIES = {
  veterinary: ['CN', 'BR', 'AR', 'IN', 'TH', 'VN'],
  phytosanitary: ['CN', 'IN', 'BR', 'CO', 'EC'],
  chemicals: ['CN', 'IN']
};

class ParaduaneroService {
  constructor() {
    logger.info('Paraduanero Service initialized');
  }

  /**
   * Analizar expediente y determinar controles paraduaneros necesarios
   * @param {Object} expedition - Expediente a analizar
   * @returns {Array} Lista de controles requeridos
   */
  async analyzeExpedition(expedition) {
    logger.info(`Analyzing paraduanero controls for expedition ${expedition.expeditionId}`);

    const exportacion = expedition.operationType === 'export';
    const destino = expedition.consignee?.address?.country?.toUpperCase();
    const porClave = new Map();

    for (const good of expedition.goods || []) {
      if (!good.taricCode) continue;
      const contexto = {
        exportacion,
        destino,
        transportMode: expedition.transportMode,
        consulta: exportacion ? null : await medidasUeDe(good)
      };
      for (const control of this._controlesDe(good, contexto)) {
        // Solo se juntan partidas que piden lo mismo: con los documentos unidos no se
        // sabia cual correspondia a cada mercancia (c432c5), y una prohibida
        // quedaba en el mismo control que otras que si pueden entrar.
        const clave = JSON.stringify([
          control.controlType, control.subType, Boolean(control.prohibited),
          control.documents.map((d) => `${d.code}:${d.mandatory}`)
        ]);
        porClave.set(clave, porClave.has(clave) ? this._fusionar(porClave.get(clave), control) : control);
      }
    }
    const controls = [...porClave.values()];

    logger.info(`Found ${controls.length} paraduanero controls for expedition ${expedition.expeditionId}`);
    return controls;
  }

  /**
   * Crear controles paraduaneros para un expediente
   * @param {string} expeditionId - ID del expediente
   * @param {Object} user - Usuario que crea los controles
   */
  async createControlsForExpedition(expeditionId, user) {
    const expedition = await Expedition.findById(expeditionId);
    if (!expedition) {
      throw new Error('Expediente no encontrado');
    }

    // Analizar que controles necesita
    const requiredControls = await this.analyzeExpedition(expedition);

    if (requiredControls.length === 0) {
      logger.info(`No paraduanero controls required for ${expedition.expeditionId}`);
      return [];
    }

    const createdControls = [];

    for (const controlData of requiredControls) {
      // Las partidas que ya tienen este control no se repiten; las nuevas, si entran.
      const existentes = await ParaduaneroControl.find({
        expeditionId: expedition._id,
        controlType: controlData.controlType,
        subType: controlData.subType
      });
      const yaCubierta = (good) => existentes.some((c) =>
        // Si la partida pasa a estar prohibida, el control anterior no la cubre.
        esControlProhibido(c) === Boolean(controlData.prohibited) &&
        (c.affectedGoods || []).some((g) => g.itemNumber === good.itemNumber && g.taricCode === good.taricCode));
      const affectedGoods = controlData.affectedGoods.filter((good) => !yaCubierta(good));

      if (affectedGoods.length === 0) {
        logger.info(`Control ${controlData.controlType}/${controlData.subType} already exists`);
        continue;
      }

      // Crear el control
      const control = new ParaduaneroControl({
        expeditionId: expedition._id,
        // Heredar el tenant del expediente: el control es del mismo cliente.
        tenantId: expedition.tenantId,
        controlType: controlData.controlType,
        subType: controlData.subType,
        affectedGoods,
        reason: controlData.reason,
        prohibited: Boolean(controlData.prohibited),
        // Sin documentos conocidos no se puede decir que falten.
        status: controlData.documents.length > 0 ? 'documents_required' : 'pending',
        priority: controlData.priority,
        requiredDocuments: controlData.documents.map(d => ({
          code: d.code,
          name: d.name,
          mandatory: d.mandatory,
          provided: false
        })),
        inspection: {
          required: controlData.inspectionRequired,
          scheduled: false
        },
        deadline: this._calculateDeadline(controlData.controlType),
        notes: controlData.notes,
        createdBy: user?._id,
        timeline: [{
          action: 'control_created',
          description: `Control ${controlData.controlType} creado - ${controlData.reason}`,
          performedBy: user?._id,
          performedByName: user?.name || 'Sistema'
        }]
      });

      await control.save();
      createdControls.push(control);

      logger.info(`Created paraduanero control: ${control.controlNumber}`);
    }

    // Actualizar expediente con referencia a los controles
    if (createdControls.length > 0) {
      expedition.timeline.push({
        action: 'paraduanero_controls_created',
        description: `${createdControls.length} control(es) paraduanero(s) creado(s)`,
        userId: user?._id,
        performedBy: user?.name || 'Sistema',
        metadata: {
          controls: createdControls.map(c => ({
            number: c.controlNumber,
            type: c.controlType
          }))
        }
      });
      await expedition.save();
    }

    return createdControls;
  }

  /**
   * Obtener controles de un expediente
   */
  async getControlsForExpedition(expeditionId) {
    return ParaduaneroControl.find({ expeditionId })
      .sort({ priority: -1, createdAt: -1 });
  }

  /**
   * Marcar documento como proporcionado
   */
  async markDocumentProvided(controlId, documentCode, documentId, userId) {
    const control = await _loadOwnedControl(controlId, userId);

    const doc = control.requiredDocuments.find(d => d.code === documentCode);
    if (!doc) {
      throw new Error('Documento no encontrado en la lista de requeridos');
    }

    doc.provided = true;
    doc.providedAt = new Date();
    doc.documentId = documentId;

    control.addTimelineEvent(
      'document_uploaded',
      `Documento ${doc.name} (${documentCode}) proporcionado`,
      userId
    );

    // Verificar si todos los documentos estan completos
    if (control.documentsComplete()) {
      control.status = control.inspection.required ? 'inspection_pending' : 'documents_submitted';
      control.addTimelineEvent(
        'status_changed',
        `Estado cambiado a ${control.status} - Documentacion completa`,
        userId
      );
    }

    await control.save();
    return control;
  }

  /**
   * Programar inspeccion
   */
  async scheduleInspection(controlId, inspectionData, userId) {
    const control = await _loadOwnedControl(controlId, userId);

    control.inspection.scheduled = true;
    control.inspection.scheduledDate = inspectionData.scheduledDate;
    control.inspection.scheduledTime = inspectionData.scheduledTime;
    control.inspection.location = inspectionData.location;
    control.status = 'inspection_scheduled';

    control.addTimelineEvent(
      'inspection_scheduled',
      `Inspeccion programada para ${inspectionData.scheduledDate} a las ${inspectionData.scheduledTime}`,
      userId,
      { location: inspectionData.location?.name }
    );

    await control.save();
    return control;
  }

  /**
   * Registrar resultado de inspeccion
   */
  async recordInspectionResult(controlId, resultData, userId) {
    const control = await _loadOwnedControl(controlId, userId);
    if (esControlProhibido(control) && ['approved', 'conditional'].includes(resultData.result)) {
      throw new Error('Mercancía prohibida: este control no se puede aprobar');
    }

    control.inspection.result = {
      inspectionDate: new Date(),
      inspectorName: resultData.inspectorName,
      inspectorId: resultData.inspectorId,
      result: resultData.result,
      findings: resultData.findings,
      conditions: resultData.conditions,
      samplesTaken: resultData.samplesTaken,
      samplesDescription: resultData.samplesDescription,
      actaNumber: resultData.actaNumber
    };

    // Actualizar estado segun resultado
    switch (resultData.result) {
      case 'approved':
        control.status = 'approved';
        control.resolvedAt = new Date();
        break;
      case 'conditional':
        control.status = 'conditional';
        control.resolvedAt = new Date();
        break;
      case 'rejected':
        control.status = 'rejected';
        control.resolvedAt = new Date();
        control.rejection = {
          reason: resultData.findings,
          appealable: true,
          appealDeadline: this._calculateDeadline('appeal')
        };
        break;
      case 'pending_analysis':
        control.status = 'lab_analysis';
        control.inspection.result.labResults = {
          pending: true,
          expectedDate: resultData.labExpectedDate
        };
        break;
      case 'requires_treatment':
        control.status = 'treatment_required';
        control.inspection.result.treatment = resultData.treatment;
        break;
    }

    control.addTimelineEvent(
      'inspection_completed',
      `Inspeccion completada - Resultado: ${resultData.result}`,
      userId,
      { result: resultData.result, actaNumber: resultData.actaNumber }
    );

    await control.save();
    return control;
  }

  /**
   * Emitir certificado
   */
  async issueCertificate(controlId, certificateData, userId) {
    const control = await _loadOwnedControl(controlId, userId);

    if (!['approved', 'conditional'].includes(control.status)) {
      throw new Error('Solo se pueden emitir certificados para controles aprobados');
    }

    control.certificate = {
      issued: true,
      issuedAt: new Date(),
      certificateNumber: certificateData.certificateNumber,
      certificateType: certificateData.certificateType,
      validFrom: certificateData.validFrom || new Date(),
      validUntil: certificateData.validUntil,
      documentId: certificateData.documentId
    };

    control.addTimelineEvent(
      'control_approved',
      `Certificado ${certificateData.certificateNumber} emitido`,
      userId
    );

    await control.save();
    return control;
  }

  /**
   * Obtener estadisticas de controles. `filters.tenant` es el filtro de la
   * organizacion del usuario (utils/tenantGuard).
   */
  async getStats(filters = {}) {
    const match = { ...filters.tenant };
    if (filters.startDate) match.createdAt = { $gte: new Date(filters.startDate) };
    if (filters.endDate) match.createdAt = { ...match.createdAt, $lte: new Date(filters.endDate) };

    const stats = await ParaduaneroControl.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$controlType',
          total: { $sum: 1 },
          pending: { $sum: { $cond: [{ $in: ['$status', ['pending', 'documents_required', 'documents_submitted']] }, 1, 0] } },
          inProgress: { $sum: { $cond: [{ $in: ['$status', ['inspection_pending', 'inspection_scheduled', 'under_inspection', 'lab_analysis']] }, 1, 0] } },
          approved: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } },
          rejected: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } }
        }
      }
    ]);

    return stats;
  }

  // --- Metodos auxiliares ---

  /** Todos los controles que proceden para una partida, segun el sentido de la operacion. */
  _controlesDe(good, contexto) {
    const afectada = {
      itemNumber: good.itemNumber,
      description: good.description,
      taricCode: good.taricCode,
      quantity: good.quantity,
      unit: good.unit,
      weight: good.grossWeight
    };
    const reglas = [
      ...(contexto.exportacion ? reglasExportacion(good, contexto) : reglasImportacion(good, contexto.consulta)),
      ...productosRegulados(good, contexto),
      controlCites(good, contexto)
    ].filter(Boolean).map((regla) => {
      const altoRiesgo = !contexto.exportacion && this._isHighRiskOrigin(good.originCountry, regla.subType);
      return {
        controlType: regla.controlType,
        subType: regla.subType,
        reason: regla.reason,
        documents: regla.documents,
        prohibited: Boolean(regla.prohibited),
        inspectionRequired: regla.inspection || altoRiesgo,
        priority: regla.priority || (altoRiesgo ? 'high' : this._calculatePriority(regla.controlType, good.originCountry)),
        affectedGoods: [afectada],
        notes: [regla.notes, altoRiesgo && `Origen de alto riesgo: ${good.originCountry}`].filter(Boolean).join(' | ') || undefined
      };
    });
    // RD 330/2008: seguridad y RoHS/RAEE se controlan antes de importar.
    const seguridad = contexto.exportacion ? [] : this._controlesSoivre(good, contexto.transportMode);
    return [...reglas, ...seguridad, ...this._calidadComercial(good, contexto, afectada)];
  }

  /** Une el mismo control de dos partidas que piden los mismos documentos. */
  _fusionar(a, b) {
    const unir = (x, y) => (!y || (x || '').includes(y) ? x : [x, y].filter(Boolean).join(' | '));
    return {
      ...a,
      reason: unir(a.reason, b.reason),
      notes: unir(a.notes, b.notes),
      inspectionRequired: a.inspectionRequired || b.inspectionRequired,
      priority: PRIORIDADES.indexOf(b.priority) > PRIORIDADES.indexOf(a.priority) ? b.priority : a.priority,
      affectedGoods: [...a.affectedGoods, ...b.affectedGoods]
    };
  }

  /** Control de calidad comercial del SOIVRE (Orden PRE/3026/2003), en los dos sentidos. */
  _calidadComercial(good, { exportacion, transportMode }, afectada) {
    const calidad = calidadComercial(good.taricCode, exportacion);
    if (!calidad) return [];
    return [{
      controlType: 'SOIVRE',
      subType: 'commercial_quality',
      reason: `Inspección de calidad comercial del SOIVRE a la ${exportacion ? 'exportación' : 'importación'} (Orden PRE/3026/2003, anexo)`,
      documents: this._documentosSoivreConFacturaYTransporte([], transportMode),
      inspectionRequired: !calidad.soloOrigen,
      priority: this._calculatePriority('SOIVRE', exportacion ? undefined : good.originCountry),
      affectedGoods: [afectada],
      notes: [
        calidad.soloOrigen && 'Solo se comprueba la indicación del país de origen',
        calidad.condicion && `Partida ${good.itemNumber ?? good.taricCode}: ${calidad.condicion}`
      ].filter(Boolean).join(' | ') || undefined
    }];
  }

  /**
   * Controles del SOIVRE que proceden para una partida segun las listas
   * oficiales: seguridad de productos (RD 330/2008) y RoHS/RAEE. Devuelve []
   * si el TARIC no figura en ninguna: en ese caso no se afirma ningun control.
   */
  _controlesSoivre(good, transportMode) {
    const afectada = {
      itemNumber: good.itemNumber,
      description: good.description,
      taricCode: good.taricCode,
      quantity: good.quantity,
      unit: good.unit,
      weight: good.grossWeight
    };
    const controles = [];

    const seguridad = buscarSoivreSeguridad(good.taricCode);
    if (seguridad) {
      const perfil = SOIVRE_POR_GRUPO[seguridad.grupo] ||
        (seguridad.grupo.startsWith('EPI') ? SOIVRE_EPI : SOIVRE_OTROS);
      controles.push({
        controlType: 'SOIVRE',
        subType: perfil.subType,
        reason: `El TARIC ${seguridad.taric} figura en la lista de productos SOIVRE de seguridad (RD 330/2008), grupo ${seguridad.grupo}`,
        documents: this._documentosSoivreConFacturaYTransporte(perfil.documents, transportMode),
        inspectionRequired: perfil.inspection || false,
        priority: this._calculatePriority('SOIVRE', good.originCountry),
        affectedGoods: [afectada],
        notes: `Lista SOIVRE: ${VERSIONES.soivreSeguridad}`
      });
    }

    const rohsRaee = buscarRohsRaee(good.taricCode);
    const origenExcluido = ORIGENES_EXCLUIDOS_ROHS_RAEE.includes(String(good.originCountry || '').toUpperCase());
    if (rohsRaee && (rohsRaee.rohs || rohsRaee.raee) && !origenExcluido) {
      controles.push(this._controlRohsRaee(rohsRaee, good.taricCode, transportMode, good.originCountry, afectada));
    }

    return controles;
  }

  /**
   * Control RoHS/RAEE segun la hoja de la lista SOIVRE en que figura la partida:
   *  - PUE ROHS: control propio, documentos obligatorios.
   *  - PUE COM (desde el 18/05/2026 para las partidas que dejaron PUE ROHS, a
   *    raiz de la Orden PJC/161/2026 que modifica el anexo del RD 330/2008): el
   *    Excel dice "Adicionalmente al control de seguridad, procede realizar
   *    control ROHS y/o RAEE, exclusivamente para aquellos que sean AEEs". Se
   *    pide en la PUE COM y solo si el producto es un AEE, asi que sus
   *    documentos no se marcan obligatorios: lo decide el agente.
   */
  _controlRohsRaee(rohsRaee, taricCode, transportMode, originCountry, afectada) {
    const siglas = [rohsRaee.rohs && 'RoHS', rohsRaee.raee && 'RAEE'].filter(Boolean).join(' y ');
    const porPueCom = rohsRaee.pue === 'COM';
    const documentos = [rohsRaee.rohs && DOCUMENTO_ROHS, rohsRaee.raee && DOCUMENTO_RAEE]
      .filter(Boolean)
      .map(d => (porPueCom ? { ...d, mandatory: false } : d));
    const reason = porPueCom
      ? `El TARIC ${taricCode} figura en la lista TARIC RoHS/RAEE de PUE COM (prefijo ${rohsRaee.prefijo}): además del control de seguridad, procede control ${siglas} solo si el producto es un aparato eléctrico o electrónico (AEE); se solicita en la PUE COM`
      : `El TARIC ${taricCode} figura en la lista TARIC RoHS/RAEE (prefijo ${rohsRaee.prefijo}): procede control ${siglas}`;
    return {
      controlType: 'SOIVRE',
      subType: porPueCom ? 'rohs_raee_com' : 'rohs_raee',
      reason,
      documents: this._documentosSoivreConFacturaYTransporte(documentos, transportMode),
      inspectionRequired: false,
      priority: this._calculatePriority('SOIVRE', originCountry),
      affectedGoods: [afectada],
      notes: [rohsRaee.nota, `Lista RoHS/RAEE: versión ${VERSIONES.rohsRaee}`].filter(Boolean).join(' | ')
    };
  }

  /**
   * Añade factura comercial y documento de transporte a los documentos de un
   * control SOIVRE si no estan ya incluidos (sin duplicar, sin tocar el resto
   * de documentos del control). El documento de transporte depende del modo
   * de la expedicion; si no se conoce se exige el generico BL/AWB/CMR.
   */
  _documentosSoivreConFacturaYTransporte(documents, transportMode) {
    const documentos = [...documents];
    const transporte = {
      mandatory: true,
      ...(DOCUMENTO_TRANSPORTE_SOIVRE_POR_MODO[transportMode] || DOCUMENTO_TRANSPORTE_SOIVRE_GENERICO)
    };

    if (!documentos.some(d => d.code === DOCUMENTO_FACTURA_COMERCIAL_SOIVRE.code)) {
      documentos.push(DOCUMENTO_FACTURA_COMERCIAL_SOIVRE);
    }
    if (!documentos.some(d => d.code === transporte.code)) {
      documentos.push(transporte);
    }

    return documentos;
  }

  _isHighRiskOrigin(country, subType) {
    if (!country || !subType) return false;
    const highRisk = HIGH_RISK_COUNTRIES[subType] || [];
    return highRisk.includes(country);
  }

  _calculatePriority(controlType, origin) {
    // CITES y AEMPS siempre alta prioridad
    if (['MITERD', 'AEMPS'].includes(controlType)) return 'high';
    // Paises alto riesgo
    if (HIGH_RISK_COUNTRIES.veterinary?.includes(origin) ||
        HIGH_RISK_COUNTRIES.phytosanitary?.includes(origin)) {
      return 'high';
    }
    return 'normal';
  }

  _calculateDeadline(controlType) {
    const days = {
      'SOIVRE': 5,
      'MAPA': 3,
      'SANIDAD': 3,
      'MITERD': 7,
      'AEMPS': 10,
      'AESAN': 3,
      'INTERIOR': 10,
      'AEAT': 7,
      'appeal': 30
    };
    const deadline = new Date();
    deadline.setDate(deadline.getDate() + (days[controlType] || 5));
    return deadline;
  }
}

module.exports = new ParaduaneroService();
