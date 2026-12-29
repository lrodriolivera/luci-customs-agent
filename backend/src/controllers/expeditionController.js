const { Expedition, ChatMessage } = require('../models');
const logger = require('../config/logger');
const documentChecklists = require('../utils/documentChecklists');
const emailService = require('../services/emailService');
const { iniciarTrabajo, responderTrabajo } = require('../services/trabajosRespaldo');
const aiService = require('../services/aiService');
const { ensureSameTenant } = require('../utils/tenantGuard');
const { eoriDe } = require('../services/forms/identificadorAduanero');
const borradores = require('../services/documentos/borradoresDocumento');
const { autorizacionVigente, aplicarAutorizacionVigente } = require('../services/documentos/autorizacionDespacho');
const { DOCUMENT_TYPES } = require('../middleware/validators');

const { filtroExpedientesVisibles } = require('../utils/expedientesVisibles');
const { escapeRegex } = require('../utils/escapeRegex');
const { TaricCode } = require('../models');
const { consultarArancelIntegrado } = require('../services/aeat/arancelIntegrado');
const { tiposParaAplicar } = require('../services/aeat/contrasteArancel');
const { normalizarDocumentosC44, ErrorDocumentosC44 } = require('../services/aeat/documentosC44');
const { deforestacionDelExpediente } = require('../services/taric/deforestacion/exigencia');
const { contingentesDelExpediente, exigenciasContingente } = require('../services/taric/contingentes/exigencia');
const { codigosAdicionalesDelExpediente, exigenciasCodigoAdicional, arancelDelCodigo, SIN_COMPROBAR } = require('../services/taric/codigosAdicionales/exigencia');
const { impuestoEspecialPara, ErrorImpuestoEspecial } = require('../services/aeat/impuestoEspecial');
const { rechazarNoDeclarable } = require('../services/taric/declarable');
const { soloCampos } = require('../utils/soloCampos');
const { yaPresentada, responderSiYaPresentada, NO_MODIFICAR } = require('./declarationController');

// Viajan en la declaracion: con ella en la aduana ya no se cambian.
const CAMPOS_DECLARADOS = ['client', 'exporter', 'importer', 'consignee', 'representative', 'goods', 'transport', 'incoterm'];
// No se declaran: se usan tambien despues de presentar.
const CAMPOS_INTERNOS = [
  'priority', 'status', 'clientReference', 'supplierReference',
  'internalNotes', 'clientNotes', 'estimatedArrival', 'assignedTo'
];

// Estados que se pueden fijar a mano. Los de la declaracion y los del canal los
// pone LUCI al generar, presentar y recibir la respuesta de la aduana.
const ESTADOS_DE_PREPARACION = [
  'draft', 'pending_documents', 'documents_received', 'validating_documents', 'documents_incomplete',
  'documents_validated', 'classification_pending', 'classification_done', 'ready_for_declaration',
  'on_hold', 'cancelled'
];
const ESTADOS_TRAS_PRESENTAR = ['completed'];

const { arancelPorcentual } = require('../services/taric/arancelPorcentual');
const TARIC_10 = /^\d{10}$/;

/** Arancel a terceros paises del catalogo TARIC de LUCI, o undefined si no consta. */
async function arancelDelCatalogo(codigo) {
  if (!TARIC_10.test(String(codigo || ''))) return undefined;
  const taric = await TaricCode.findOne({ code: codigo }).lean();
  return arancelPorcentual(taric?.duties);
}

/**
 * Al guardar las partidas, si cambia el TARIC de una (o su origen), el arancel
 * guardado ya no le corresponde: se recalcula desde el catalogo y se borra la
 * marca de "datos de la AEAT aplicados". Antes se quedaba el del codigo
 * anterior y el H1 se liquidaba con el (UAT 16/Nov/2026).
 */
async function recalcularArancelSiCambiaTaric(anteriores, nuevas) {
  const porId = new Map((anteriores || []).map((g) => [String(g._id), g]));
  return Promise.all((nuevas || []).map(async (nueva, i) => {
    const anterior = (nueva?._id && porId.get(String(nueva._id))) || anteriores?.[i];
    const codigo = String(nueva?.taricCode || '').replace(/[\s.]/g, '');
    const cambiaTaric = anterior && codigo !== String(anterior.taricCode || '');
    const cambiaOrigen = anterior && String(nueva?.originCountry || '') !== String(anterior.originCountry || '');
    if (!cambiaTaric && !cambiaOrigen) return nueva;
    // El impuesto especial depende del codigo: si cambia el TARIC, se quita.
    const resto = { ...nueva, aeatTariff: undefined, contingente: undefined, codigosAdicionalesTaric: undefined, contenidoBiodiesel: undefined, ...(cambiaTaric ? { impuestoEspecial: undefined } : {}) };
    return cambiaTaric ? { ...resto, dutyRate: await arancelDelCatalogo(codigo) } : resto;
  }));
}

// Unidad de la cantidad que envia el alta (quantityUnit) -> unidad del expediente (unit).
const UNIDAD_DEL_ALTA = { KGM: 'KG', PCS: 'PCS', MTR: 'MTR', LTR: 'LTR' };
/**
 * Crear nuevo expediente
 * POST /api/expeditions
 */
const create = async (req, res) => {
  try {
    let {
      operationType,
      transportMode,
      client,
      exporter,
      importer,
      consignee,
      goods,
      transport,
      incoterm,
      incotermPlace,
      priority,
      clientReference,
      internalNotes
    } = req.body;

    // Transform client structure if needed (frontend sends flat structure, API can send nested)
    if (client) {
      let clientAddress;
      // Sin calle tambien se guardan ciudad, codigo postal y pais (el pais decide la regla del art. 170.2 CAU).
      if (!(client.address && typeof client.address === 'object') && (client.address || client.city || client.postalCode || client.country)) {
        clientAddress = {
          street: client.address || '',
          city: client.city || '',
          postalCode: client.postalCode || '',
          country: String(client.country || 'ES').trim().toUpperCase()
        };
      } else if (client.address && typeof client.address === 'object') {
        clientAddress = client.address;
      }
      // El pais del alta llega suelto: sin el, se deducia un EORI espanol a un cliente extranjero.
      const eoriCliente = eoriDe({ ...client, address: clientAddress });
      const transformedClient = {
        companyName: client.companyName,
        nif: client.nif?.toUpperCase(),
        eori: eoriCliente || '',
        eoriDeducido: !String(client.eori || '').trim() && !!eoriCliente,
        address: clientAddress,
        contact: {
          name: client.contactPerson || client.contact?.name || '',
          email: client.email || client.contact?.email || '',
          phone: client.phone || client.contact?.phone || ''
        }
      };
      client = transformedClient;
    }

    // Transform consignee structure if needed (frontend sends flat structure with string address)
    if (consignee) {
      const transformedConsignee = {
        companyName: consignee.companyName || undefined,
        nif: consignee.nif || undefined,
        eori: consignee.eori || undefined,
        // Sin calle tambien se guardan ciudad y pais: es el pais de destino.
        address: (!(consignee.address && typeof consignee.address === 'object') && (consignee.address || consignee.city || consignee.country || consignee.postalCode)) ? {
          street: consignee.address || '',
          city: consignee.city || '',
          postalCode: consignee.postalCode || '',
          country: consignee.country || ''
        } : (consignee.address && typeof consignee.address === 'object') ? consignee.address : undefined
      };
      // Remove undefined fields
      Object.keys(transformedConsignee).forEach(key => {
        if (transformedConsignee[key] === undefined || transformedConsignee[key] === '') {
          delete transformedConsignee[key];
        }
      });
      consignee = Object.keys(transformedConsignee).length > 0 ? transformedConsignee : undefined;
    }

    // Transform importer structure similarly
    if (importer && importer.address) {
      if (typeof importer.address === 'string') {
        importer = {
          ...importer,
          address: {
            street: importer.address,
            city: importer.city || '',
            postalCode: importer.postalCode || '',
            country: importer.country || ''
          }
        };
      }
      // si ya es objeto, dejarlo tal cual (lo acepta AddressSchema directamente)
    }

    // Transform incoterm if sent as string
    if (typeof incoterm === 'string') {
      incoterm = {
        code: incoterm,
        place: incotermPlace || ''
      };
    }

    // Transform goods - add itemNumber if missing
    if (goods && Array.isArray(goods)) {
      goods = goods.map((item, index) => ({
        ...item,
        itemNumber: item.itemNumber || index + 1,
        description: item.description || '',
        quantity: parseFloat(item.quantity) || 1,
        invoiceValue: parseFloat(item.invoiceValue) || 0,
        netWeight: parseFloat(item.netWeight) || 0,
        grossWeight: parseFloat(item.grossWeight) || 0,
        originCountry: item.originCountry?.toUpperCase() || '',
        // El alta envia la unidad en `quantityUnit` (KGM/PCS/MTR/LTR) y el modelo
        // la guarda en `unit`: sin esto se perdia y la partida quedaba en KG
        // aunque se eligieran piezas (UAT 16/Nov/2026, EXP-2026-908AB910).
        unit: item.unit || UNIDAD_DEL_ALTA[item.quantityUnit] || undefined
      }));
    }

    // Crear expediente
    const expedition = new Expedition({
      tenantId: req.user.tenantId,
      operationType,
      transportMode,
      client,
      exporter,
      importer,
      consignee,
      goods: goods || [],
      transport: transport || {},
      incoterm: incoterm || {},
      priority: priority || 'normal',
      clientReference,
      internalNotes,
      // Numero de la factura comercial leido en el alta (lo pide el H1).
      ...(typeof req.body.invoiceNumber === 'string' && req.body.invoiceNumber.trim()
        ? { invoiceNumber: req.body.invoiceNumber.trim().slice(0, 70) } : {}),
      status: 'draft',
      createdBy: req.user._id,
      assignedTo: req.user._id,
      // Representante: solo si el usuario tiene EORI propio; si no, el declarante
      // sale del tenant al generar (sin nombre ni NIF por defecto).
      ...(req.user.profile?.eoriNumber ? {
        representative: {
          companyName: req.user.profile?.company,
          nif: req.user.profile.eoriNumber.replace('ES', ''),
          eori: req.user.profile.eoriNumber,
          representationType: 'indirect'
        }
      } : {})
    });

    // Generar checklist de documentos automaticamente
    const checklist = documentChecklists.getChecklist(
      operationType,
      transportMode,
      goods
    );
    expedition.documentChecklist = checklist;

    // Agregar evento al timeline
    expedition.timeline.push({
      action: 'expedition_created',
      description: 'Expediente creado',
      userId: req.user._id,
      performedBy: req.user.name
    });

    // Documentos subidos y leidos durante el alta: pasan al expediente ya leidos.
    const adjuntados = await borradores.adjuntarBorradores(
      expedition, req.body.draftDocuments, req.user, DOCUMENT_TYPES
    );

    await expedition.save();
    await borradores.descartarAdjuntados(adjuntados)
      .catch(err => logger.warn(`No se pudieron descartar los borradores adjuntados: ${err.message}`));

    logger.info(`Expediente creado: ${expedition.expeditionId} por ${req.user.email}`);

    res.status(201).json({
      success: true,
      data: expedition
    });

  } catch (error) {
    logger.error('Error creando expediente:', error);
    res.status(500).json({
      success: false,
      error: 'Error al crear expediente',
      message: error.message,
      details: error.errors || undefined
    });
  }
};

const LIMITE_MAXIMO_LISTA = 100;

/**
 * Listar expedientes
 * GET /api/expeditions
 */
const list = async (req, res) => {
  try {
    const {
      status,
      operationType,
      transportMode,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      assignedTo
    } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(LIMITE_MAXIMO_LISTA, Math.max(1, parseInt(req.query.limit, 10) || 20));

    // Construir query
    const query = {};

    if (status) {
      query.status = { $in: status.split(',') };
    }
    if (operationType) {
      query.operationType = operationType;
    }
    if (transportMode) {
      query.transportMode = transportMode;
    }
    if (assignedTo) {
      query.assignedTo = assignedTo;
    }
    // La busqueda y la restriccion por rol son dos condiciones OR
    // independientes. Asignarlas ambas a query.$or hacia que la segunda pisara
    // a la primera y el texto buscado se ignorara para los no-admin; se
    // combinan con $and para que ambas tengan que cumplirse.
    const andConditions = [];

    if (search) {
      andConditions.push({
        $or: [
          { expeditionId: new RegExp(escapeRegex(search), 'i') },
          { 'client.companyName': new RegExp(escapeRegex(search), 'i') },
          { 'client.nif': new RegExp(escapeRegex(search), 'i') },
          { clientReference: new RegExp(escapeRegex(search), 'i') }
        ]
      });
    }

    // Empresa del usuario y, si no es admin, solo sus expedientes. Un admin sin
    // empresa se quedaba sin filtro y veia los de todas.
    const { $or: soloPropios, ...empresa } = filtroExpedientesVisibles(req.user);
    Object.assign(query, empresa);
    if (soloPropios) andConditions.push({ $or: soloPropios });
    if (andConditions.length > 0) query.$and = andConditions;

    const sort = { [sortBy]: sortOrder === 'asc' ? 1 : -1, _id: -1 };

    const expeditions = await Expedition.find(query)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('assignedTo', 'name email')
      .lean();

    const total = await Expedition.countDocuments(query);

    // Agregar conteo de documentos y mensajes no leidos
    const expeditionsWithStats = await Promise.all(
      expeditions.map(async (exp) => {
        const unreadMessages = await ChatMessage.getUnreadCount(exp._id, 'agent');
        return {
          ...exp,
          documentCompletion: calculateDocumentCompletion(exp.documentChecklist),
          unreadMessages
        };
      })
    );

    res.json({
      success: true,
      data: {
        expeditions: expeditionsWithStats,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit)
        }
      }
    });

  } catch (error) {
    logger.error('Error listando expedientes:', error);
    res.status(500).json({
      success: false,
      error: 'Error al listar expedientes'
    });
  }
};

/**
 * Obtener expediente por ID
 * GET /api/expeditions/:id
 */
const getById = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id)
      .populate('assignedTo', 'name email')
      .populate('createdBy', 'name email')
      .populate('documents.uploadedBy', 'name')
      .populate('documents.validatedBy', 'name');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    // Tenant isolation check
    if (req.user.tenantId && expedition.tenantId && expedition.tenantId.toString() !== req.user.tenantId.toString()) {
      return res.status(404).json({ success: false, error: 'Expediente no encontrado' });
    }

    res.json({
      success: true,
      data: expedition
    });

  } catch (error) {
    logger.error('Error obteniendo expediente:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener expediente'
    });
  }
};

/**
 * Actualizar expediente
 * PUT /api/expeditions/:id
 */
const update = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const updates = soloCampos(req.body, [...CAMPOS_DECLARADOS, ...CAMPOS_INTERNOS]);

    const tocaLoDeclarado = CAMPOS_DECLARADOS.some((campo) => updates[campo] !== undefined);
    if (tocaLoDeclarado && responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;

    if (updates.status && updates.status !== expedition.status) {
      const permitidos = yaPresentada(expedition) ? ESTADOS_TRAS_PRESENTAR : ESTADOS_DE_PREPARACION;
      if (!permitidos.includes(updates.status)) {
        return res.status(409).json({
          success: false,
          code: 'ESTADO_NO_PERMITIDO',
          error: 'Ese estado no se puede fijar a mano: lo pone LUCI al generar, presentar o recibir la respuesta de la aduana.'
        });
      }
    }

    // Importador editado desde el detalle (UAT 16/Nov/2026: habia que rehacer
    // el expediente para cambiar el NIF). Se normaliza como al crearlo: NIF en
    // mayusculas y EORI propio o derivado del NIF.
    if (updates.client && typeof updates.client === 'object') {
      const nif = String(updates.client.nif || '').trim().toUpperCase();
      const nombre = String(updates.client.companyName || '').trim();
      if (!nombre || !nif) {
        return res.status(400).json({ success: false, error: 'El importador necesita razón social y NIF' });
      }
      // El deducido que vuelve sin tocar sigue siendo deducido, tambien si cambia el NIF.
      const recibido = String(updates.client.eori || '').trim().toUpperCase();
      const eoriEscrito = expedition.client?.eoriDeducido && recibido === expedition.client.eori ? '' : recibido;
      updates.client = { ...updates.client, companyName: nombre, nif, eoriDeducido: !eoriEscrito, eori: eoriEscrito || eoriDe({ ...updates.client, nif, eori: '' }) || '' };
    }

    if (Array.isArray(updates.goods)) {
      const anteriores = expedition.goods.map((g) => (g.toObject ? g.toObject() : g));
      updates.goods = await recalcularArancelSiCambiaTaric(anteriores, updates.goods);
    }

    // Si cambia el status, agregar al timeline
    if (updates.status && updates.status !== expedition.status) {
      expedition.timeline.push({
        action: 'status_change',
        description: `Estado cambiado de ${expedition.status} a ${updates.status}`,
        userId: req.user._id,
        performedBy: req.user.name,
        metadata: { oldStatus: expedition.status, newStatus: updates.status }
      });
    }

    Object.assign(expedition, updates);
    // Plastico reciclado declarado en una partida: se pide su certificado (1135).
    if (Array.isArray(updates.goods)) {
      const actual = expedition.documentChecklist.map((c) => (c.toObject ? c.toObject() : c));
      const conCertificado = documentChecklists.conCertificadoPlastico(actual, expedition.goods, expedition.documents);
      if (conCertificado.length !== actual.length) expedition.documentChecklist = conCertificado;
    }
    await expedition.save();

    logger.info(`Expediente actualizado: ${expedition.expeditionId}`);

    res.json({
      success: true,
      data: expedition
    });

  } catch (error) {
    logger.error('Error actualizando expediente:', error);
    res.status(500).json({
      success: false,
      error: 'Error al actualizar expediente'
    });
  }
};

/**
 * Eliminar expediente
 * DELETE /api/expeditions/:id
 */
const remove = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    // Solo se pueden eliminar expedientes en estado draft o cancelled
    if (!['draft', 'cancelled'].includes(expedition.status)) {
      return res.status(400).json({
        success: false,
        error: 'Solo se pueden eliminar expedientes en estado borrador o cancelado'
      });
    }

    await expedition.deleteOne();

    logger.info(`Expediente eliminado: ${expedition.expeditionId}`);

    res.json({
      success: true,
      message: 'Expediente eliminado correctamente'
    });

  } catch (error) {
    logger.error('Error eliminando expediente:', error);
    res.status(500).json({
      success: false,
      error: 'Error al eliminar expediente'
    });
  }
};

/**
 * Obtener checklist de documentos
 * GET /api/expeditions/:id/checklist
 */
const getChecklist = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    // Si no tiene checklist, generarlo
    if (!expedition.documentChecklist || expedition.documentChecklist.length === 0) {
      const checklist = documentChecklists.getChecklist(
        expedition.operationType,
        expedition.transportMode,
        expedition.goods
      );
      expedition.documentChecklist = checklist;
      await expedition.save();
    }

    // Definiciones de nombres de documentos
    const DOCUMENT_DEFINITIONS = {
      commercial_invoice: 'Factura Comercial',
      packing_list: 'Packing List',
      bill_of_lading: 'Bill of Lading (BL)',
      air_waybill: 'Air Waybill (AWB)',
      cmr: 'CMR',
      dispatch_authorization: 'Autorizacion Despacho',
      certificate_origin: 'Certificado Origen',
      eur1: 'EUR.1',
      atr: 'ATR',
      form_a: 'Form A / REX',
      sanitary_certificate: 'Certificado Sanitario',
      phytosanitary_certificate: 'Certificado Fitosanitario',
      veterinary_certificate: 'Certificado Veterinario',
      insurance_certificate: 'Certificado Seguro'
    };

    // Mapear a formato esperado por frontend
    // Una autorizacion de despacho vigente de una operacion anterior del mismo
    // cliente cuenta como entregada (vale cuatro años).
    const conAutorizacion = aplicarAutorizacionVigente(
      expedition.documentChecklist.map(item => item.toObject()),
      await autorizacionVigente(expedition)
    );
    const checklistForFrontend = conAutorizacion.map(item => ({
      name: documentChecklists.DOCUMENT_DEFINITIONS?.[item.documentType]?.name || item.documentName || item.displayName ||
        DOCUMENT_DEFINITIONS[item.documentType] || item.documentType,
      documentType: item.documentType,
      required: item.required,
      uploaded: item.received || false,
      documentId: item.documentId || null,
      ...(item.coveredByPrevious ? { coveredByPrevious: item.coveredByPrevious, notes: item.notes } : {})
    }));

    res.json({
      success: true,
      data: {
        checklist: checklistForFrontend,
        expeditionId: expedition.expeditionId
      }
    });

  } catch (error) {
    logger.error('Error obteniendo checklist:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener checklist'
    });
  }
};

/**
 * Regenerar checklist de documentos
 * POST /api/expeditions/:id/checklist
 */
const regenerateChecklist = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const checklist = documentChecklists.getChecklist(
      expedition.operationType,
      expedition.transportMode,
      expedition.goods
    );

    // Mantener estado de documentos ya recibidos. Se serializa el subdocumento a
    // objeto plano con toObject(): hacer spread de un subdocumento Mongoose
    // (`{ ...item, ...subdoc }`) NO expone sus paths (received/validated/documentId)
    // como propiedades enumerables, asi que el merge perdia siempre `received:true`
    // y cada regeneracion del checklist marcaba como no recibido un documento que
    // el cliente ya habia subido.
    const existingDocs = {};
    expedition.documentChecklist.forEach(item => {
      if (item.received) {
        existingDocs[item.documentType] = typeof item.toObject === 'function' ? item.toObject() : item;
      }
    });

    expedition.documentChecklist = checklist.map(item => {
      if (existingDocs[item.documentType]) {
        return { ...item, ...existingDocs[item.documentType] };
      }
      return item;
    });

    await expedition.save();

    res.json({
      success: true,
      data: expedition.documentChecklist
    });

  } catch (error) {
    logger.error('Error regenerando checklist:', error);
    res.status(500).json({
      success: false,
      error: 'Error al regenerar checklist'
    });
  }
};

/**
 * Enviar link del portal al cliente
 * POST /api/expeditions/:id/send-portal-link
 */
const sendPortalLink = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const clientEmail = req.body.email || expedition.client.contact?.email;

    if (!clientEmail) {
      return res.status(400).json({
        success: false,
        error: 'Email del cliente no proporcionado'
      });
    }

    // Regenerar token si ha expirado
    if (expedition.clientPortal.expiresAt && expedition.clientPortal.expiresAt < new Date()) {
      expedition.clientPortal.token = require('uuid').v4();
      expedition.clientPortal.expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 dias
    }

    // Enviar email
    const envio = await emailService.sendPortalLink(
      clientEmail,
      expedition.client.companyName,
      expedition.portalUrl,
      expedition.expeditionId,
      expedition.operationType
    );

    // `emailService` NO lanza cuando el envio falla: devuelve `{success:false}`
    // (sin SMTP/SES configurado, destinatario suprimido, o error capturado
    // dentro). Sin comprobarlo se guardaba una comunicacion y un evento de
    // timeline afirmando que el cliente habia recibido el enlace, y se respondia
    // "Link enviado correctamente": el expediente documentaba como enviado un
    // correo que nunca salio.
    if (envio && envio.success === false) {
      const motivo = envio.reason || envio.error || 'motivo desconocido';
      logger.warn(`Portal link no enviado: ${expedition.expeditionId} -> ${clientEmail}: ${motivo}`);
      return res.status(500).json({
        success: false,
        error: 'Error al enviar link del portal'
      });
    }

    // Registrar en comunicaciones
    expedition.communications.push({
      type: 'email',
      subject: 'Link de acceso al portal de documentacion',
      content: `Portal link enviado a ${clientEmail}`,
      sentAt: new Date(),
      sentTo: clientEmail,
      sentBy: req.user._id
    });

    // Timeline
    expedition.timeline.push({
      action: 'portal_link_sent',
      description: `Link del portal enviado a ${clientEmail}`,
      userId: req.user._id,
      performedBy: req.user.name
    });

    await expedition.save();

    logger.info(`Portal link enviado: ${expedition.expeditionId} -> ${clientEmail}`);

    res.json({
      success: true,
      message: 'Link enviado correctamente',
      portalUrl: expedition.portalUrl
    });

  } catch (error) {
    logger.error('Error enviando portal link:', error);
    res.status(500).json({
      success: false,
      error: 'Error al enviar link del portal'
    });
  }
};

/**
 * Obtener estadisticas
 * GET /api/expeditions/stats
 */
const getStats = async (req, res) => {
  try {
    const userId = req.user.role === 'admin' ? null : req.user._id;
    // El admin ve todo SU tenant, no el de todos: 'admin' es rol de tenant.
    const tenantId = req.user.tenantId || null;
    const stats = await Expedition.getStats(userId, tenantId);

    // Estadisticas adicionales
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const query = {};
    if (userId) query.assignedTo = userId;
    if (tenantId) query.tenantId = tenantId;

    const [createdToday, pendingDocuments, readyForDeclaration] = await Promise.all([
      Expedition.countDocuments({ ...query, createdAt: { $gte: today } }),
      Expedition.countDocuments({ ...query, status: 'pending_documents' }),
      Expedition.countDocuments({ ...query, status: 'ready_for_declaration' })
    ]);

    res.json({
      success: true,
      data: {
        byStatus: stats,
        summary: {
          createdToday,
          pendingDocuments,
          readyForDeclaration,
          total: Object.values(stats).reduce((a, b) => a + b, 0)
        }
      }
    });

  } catch (error) {
    logger.error('Error obteniendo estadisticas:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener estadisticas'
    });
  }
};

// Utilidades
function calculateDocumentCompletion(checklist) {
  if (!checklist || checklist.length === 0) return 0;
  const required = checklist.filter(d => d.required);
  if (required.length === 0) return 100;
  const received = required.filter(d => d.received).length;
  return Math.round((received / required.length) * 100);
}

// ===========================================
// AI ENDPOINTS
// ===========================================

const banderasDeRiesgo = (problemas) => problemas.map((p) => ({
  type: p.type,
  severity: ['IMMEDIATE', 'HIGH'].includes(p.priority) ? 'high' : 'medium',
  description: p.description
}));

/** Guarda un analisis de IA en el expediente, en su campo de `aiAnalysis`. */
async function guardarAnalisis(expedition, campo, analysis) {
  const ahora = new Date();
  if (!expedition.aiAnalysis) expedition.aiAnalysis = {};
  expedition.aiAnalysis[campo] = { ...analysis, analyzedAt: ahora };
  if (campo === 'riskAnalysis' && analysis.criticalIssues?.length > 0) {
    expedition.aiAnalysis.riskFlags = banderasDeRiesgo(analysis.criticalIssues);
  }
  expedition.aiAnalysis.lastAnalysisAt = ahora;
  await expedition.save();
}

/**
 * Manejador de un analisis de IA del expediente. Si la IA principal falla y hay
 * modelo de respaldo, responde 202 con un `trabajo` que se consulta en
 * GET /api/expeditions/:id/ai/<ruta>/:trabajo.
 */
const manejadorDeAnalisis = ({ metodo, campo, error: mensajeError }) => async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    logger.info(`AI: ${metodo} para ${expedition.expeditionId}`);
    let analysis;
    try {
      analysis = await aiService[metodo](expedition);
    } catch (error) {
      if (!aiService.modeloRespaldo) throw error;
      logger.warn(`${metodo}: la IA principal fallo (${error.message}); se encola el modelo de respaldo`);
      const pedidoEn = new Date();
      const trabajo = iniciarTrabajo(req.user._id, async () => {
        const respaldo = await aiService.analizarExpedienteConRespaldo(metodo, expedition);
        // Han pasado minutos: se guarda sobre el expediente de ahora.
        try {
          const actual = await Expedition.findById(expedition._id);
          // Si entretanto alguien ha guardado otro analisis, el suyo es mas reciente.
          const previo = actual?.aiAnalysis?.[campo]?.analyzedAt;
          if (actual && !(previo && new Date(previo) > pedidoEn)) await guardarAnalisis(actual, campo, respaldo);
        } catch (errorAlGuardar) {
          // La agente ha esperado minutos: el resultado se le entrega igual.
          logger.error(`${metodo}: analisis de respaldo sin guardar: ${errorAlGuardar.message}`);
        }
        return respaldo;
      });
      if (!trabajo) {
        return res.status(503).json({ success: false, error: 'El modelo de respaldo está ocupado. Inténtalo dentro de unos minutos.' });
      }
      return res.status(202).json({ success: true, data: { pendiente: true, trabajo } });
    }
    await guardarAnalisis(expedition, campo, analysis);
    res.json({ success: true, data: analysis });
  } catch (error) {
    logger.error(`Error en ${metodo}:`, error);
    res.status(500).json({ success: false, error: mensajeError });
  }
};

/** POST /api/expeditions/:id/ai/suggest-documents */
const aiSuggestDocuments = manejadorDeAnalisis({
  metodo: 'suggestMissingDocuments', campo: 'documentSuggestions', error: 'Error al analizar documentos'
});

/** POST /api/expeditions/:id/ai/analyze-risk */
const aiAnalyzeRisk = manejadorDeAnalisis({
  metodo: 'analyzeExpeditionRisk', campo: 'riskAnalysis', error: 'Error al analizar riesgo'
});

/** POST /api/expeditions/:id/ai/detect-inconsistencies */
const aiDetectInconsistencies = manejadorDeAnalisis({
  metodo: 'detectInconsistencies', campo: 'inconsistencies', error: 'Error al detectar inconsistencias'
});

/** GET /api/expeditions/:id/ai/<ruta>/:trabajo */
const leerAnalisisPendiente = responderTrabajo('El modelo de respaldo no pudo terminar el análisis');

/**
 * Sugerir clasificación TARIC con IA
 * POST /api/expeditions/:id/ai/suggest-taric
 */
const aiSuggestTaric = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    if (!expedition.goods || expedition.goods.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'El expediente no tiene mercancías para clasificar'
      });
    }

    logger.info(`AI: Sugiriendo clasificación TARIC para ${expedition.expeditionId}`);

    const analysis = await aiService.suggestTaricClassification(expedition);

    // Guardar análisis en el expediente
    if (!expedition.aiAnalysis) expedition.aiAnalysis = {};
    expedition.aiAnalysis.classificationSuggestions = analysis.items?.map(item => ({
      itemIndex: item.itemIndex,
      suggestedTaricCode: item.suggestions?.[0]?.taricCode,
      confidence: item.suggestions?.[0]?.confidence,
      reasoning: item.suggestions?.[0]?.reasoning,
      alternatives: item.suggestions?.slice(1).map(s => ({
        code: s.taricCode,
        confidence: s.confidence
      }))
    })) || [];
    expedition.aiAnalysis.lastAnalysisAt = new Date();

    await expedition.save();

    res.json({
      success: true,
      data: analysis
    });

  } catch (error) {
    logger.error('Error en AI suggest TARIC:', error);
    res.status(500).json({
      success: false,
      error: 'Error al sugerir clasificación TARIC'
    });
  }
};

/**
 * Análisis completo del expediente con IA
 * POST /api/expeditions/:id/ai/full-analysis
 */
const aiFullAnalysis = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    logger.info(`AI: Análisis completo para ${expedition.expeditionId}`);

    const analysis = await aiService.fullExpeditionAnalysis(expedition);
    // Un analisis fallido se pintaba como un expediente con 0/100 puntos.
    if (analysis?.error) {
      return res.status(503).json({
        success: false,
        error: 'El análisis completo necesita la IA principal, que ahora no responde. Usa las otras pestañas, que tienen respaldo.'
      });
    }

    // Calcular next steps basado en el análisis
    const nextSteps = [];

    if (analysis.documents?.missingRequired?.length > 0) {
      nextSteps.push({
        priority: 1,
        action: 'Solicitar documentos faltantes',
        details: `${analysis.documents.missingRequired.length} documento(s) crítico(s) pendiente(s)`
      });
    }

    if (analysis.classification?.items?.some(i => !i.currentTaric || i.suggestions?.[0]?.confidence < 80)) {
      nextSteps.push({
        priority: 2,
        action: 'Revisar clasificación arancelaria',
        details: 'Algunas mercancías necesitan clasificación o revisión'
      });
    }

    if (analysis.inconsistencies?.criticalIssues > 0) {
      nextSteps.push({
        priority: 1,
        action: 'Corregir inconsistencias críticas',
        details: `${analysis.inconsistencies.criticalIssues} problema(s) crítico(s) detectado(s)`
      });
    }

    if (analysis.risk?.overallRiskLevel === 'HIGH' || analysis.risk?.overallRiskLevel === 'CRITICAL') {
      nextSteps.push({
        priority: 2,
        action: 'Revisar factores de riesgo',
        details: `Nivel de riesgo: ${analysis.risk.overallRiskLevel}`
      });
    }

    analysis.overallReadiness.nextSteps = nextSteps.sort((a, b) => a.priority - b.priority);

    // Guardar análisis completo
    expedition.aiAnalysis = {
      ...expedition.aiAnalysis,
      fullAnalysis: analysis,
      lastAnalysisAt: new Date()
    };

    // Actualizar recommendations si existen
    if (analysis.risk?.recommendations) {
      expedition.aiAnalysis.recommendations = analysis.risk.recommendations;
    }

    await expedition.save();

    // Agregar evento al timeline
    expedition.timeline.push({
      action: 'ai_analysis',
      description: `Análisis IA completado - Puntuación: ${analysis.overallReadiness.score}%`,
      userId: req.user._id,
      performedBy: 'LUCI AI',
      metadata: {
        readinessScore: analysis.overallReadiness.score,
        riskLevel: analysis.risk?.overallRiskLevel
      }
    });

    await expedition.save();

    res.json({
      success: true,
      data: analysis
    });

  } catch (error) {
    logger.error('Error en AI full analysis:', error);
    res.status(500).json({
      success: false,
      error: 'Error al realizar análisis completo'
    });
  }
};

/**
 * Obtener último análisis IA del expediente
 * GET /api/expeditions/:id/ai/analysis
 */
const getAiAnalysis = async (req, res) => {
  try {
    // tenantId es imprescindible en el select: ensureSameTenant lo lee del doc y,
    // si no viene, lo trata como legacy-sin-tenant y DEJA PASAR -> un usuario de
    // otro tenant podia leer el analisis IA (y el expeditionId) de expedientes
    // ajenos por /ai/analysis. Fuga de datos entre organizaciones.
    const expedition = await Expedition.findById(req.params.id)
      .select('expeditionId aiAnalysis tenantId');

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    res.json({
      success: true,
      data: {
        expeditionId: expedition.expeditionId,
        analysis: expedition.aiAnalysis || {},
        hasAnalysis: !!expedition.aiAnalysis?.lastAnalysisAt
      }
    });

  } catch (error) {
    logger.error('Error obteniendo análisis AI:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener análisis'
    });
  }
};

/**
 * Aplicar sugerencia de clasificación TARIC
 * POST /api/expeditions/:id/ai/apply-taric/:itemIndex
 */
const applyTaricSuggestion = async (req, res) => {
  try {
    const { id, itemIndex } = req.params;
    const { taricCode, hsCode } = req.body;

    const expedition = await Expedition.findById(id);

    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;

    const index = parseInt(itemIndex);
    if (index < 0 || index >= expedition.goods.length) {
      return res.status(400).json({
        success: false,
        error: 'Índice de mercancía inválido'
      });
    }

    if (await rechazarNoDeclarable(taricCode, res)) return;

    // Actualizar código TARIC y, con el, el arancel del catalogo
    if (expedition.goods[index].taricCode !== taricCode) {
      expedition.goods[index].dutyRate = await arancelDelCatalogo(taricCode);
      expedition.goods[index].aeatTariff = undefined;
      expedition.goods[index].contingente = undefined;
      expedition.goods[index].codigosAdicionalesTaric = undefined;
      expedition.goods[index].contenidoBiodiesel = undefined;
    }
    expedition.goods[index].taricCode = taricCode;
    if (hsCode) {
      expedition.goods[index].hsCode = hsCode;
    }

    // Registrar en timeline
    expedition.timeline.push({
      action: 'taric_updated',
      description: `Clasificación TARIC actualizada para item ${index + 1}: ${taricCode}`,
      userId: req.user._id,
      performedBy: req.user.name,
      metadata: {
        itemIndex: index,
        newTaricCode: taricCode,
        source: 'ai_suggestion'
      }
    });

    await expedition.save();

    logger.info(`TARIC aplicado: ${expedition.expeditionId} item ${index + 1} -> ${taricCode}`);

    res.json({
      success: true,
      data: {
        itemIndex: index,
        taricCode,
        hsCode,
        message: 'Clasificación TARIC aplicada correctamente'
      }
    });

  } catch (error) {
    logger.error('Error aplicando TARIC:', error);
    res.status(500).json({
      success: false,
      error: 'Error al aplicar clasificación TARIC'
    });
  }
};

/**
 * Usar en una partida el arancel y el IVA del Arancel Integrado de la AEAT.
 * Los tipos los obtiene el servidor de la AEAT (no se aceptan del cliente).
 * POST /api/expeditions/:id/goods/:goodId/aeat-rates   body: { medida?, grupo? }
 * `medida`: codigo de una preferencia del origen (p. ej. 142-PREF); sin ella,
 * el derecho general de terceros paises (103). `grupo`: grupo de paises de esa
 * preferencia, tal como lo da la AEAT («SPGL SPG - Régimen general»).
 */
const applyAeatRates = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;

    if (!/^[a-f0-9]{24}$/i.test(String(req.params.goodId || ''))) {
      return res.status(400).json({ success: false, error: 'Identificador de partida no válido' });
    }
    const partida = expedition.goods.id(req.params.goodId);
    if (!partida) {
      return res.status(404).json({ success: false, error: 'Partida no encontrada' });
    }
    if (!TARIC_10.test(String(partida.taricCode || ''))) {
      return res.status(400).json({ success: false, error: 'La partida no tiene un código TARIC de 10 dígitos' });
    }
    const medida = req.body?.medida;
    if (medida !== undefined && !/^1\d\d-[A-Za-z]+$/.test(String(medida))) {
      return res.status(400).json({ success: false, error: 'Medida preferencial no válida' });
    }
    const grupo = req.body?.grupo;
    if (grupo !== undefined && (typeof grupo !== 'string' || grupo.length > 300)) {
      return res.status(400).json({ success: false, error: 'Grupo de países no válido' });
    }

    let resultado;
    try {
      resultado = await consultarArancelIntegrado({ codigo: partida.taricCode, origen: partida.originCountry });
    } catch (error) {
      logger.error(`Arancel Integrado no disponible para ${expedition.expeditionId}: ${error.message}`);
      return res.status(502).json({ success: false, error: 'No se pudo consultar el Arancel Integrado de la AEAT' });
    }
    if (!resultado.existe) {
      return res.status(422).json({ success: false, error: 'La AEAT no tiene este código TARIC en la fecha de hoy' });
    }

    let tipos;
    try {
      tipos = tiposParaAplicar(resultado, medida, grupo);
    } catch (error) {
      return res.status(422).json({ success: false, error: error.message, code: error.codigo });
    }

    // La AEAT da el tipo general sin mirar el codigo adicional: si el arancel
    // depende del codigo elegido (2500/2501), manda el suyo.
    if (!medida && !partida.contingente?.numeroOrden && partida.codigosAdicionalesTaric?.length > 0) {
      const exigencia = (await exigenciasCodigoAdicional(expedition))[expedition.goods.indexOf(partida)];
      const delCodigo = arancelDelCodigo(exigencia, [...partida.codigosAdicionalesTaric]);
      if (delCodigo !== undefined) tipos = { ...tipos, dutyRate: delCodigo };
    }

    const antes = { dutyRate: partida.dutyRate, vatRate: partida.vatRate };
    partida.dutyRate = tipos.dutyRate;
    if (tipos.vatRate !== null) partida.vatRate = tipos.vatRate;
    partida.aeatTariff = {
      fechaConsulta: resultado.fechaConsulta,
      areaGeografica: resultado.areaGeografica,
      medidaArancel: tipos.medidaArancel,
      grupoMedida: tipos.grupoMedida,
      codigoConUnidadSuplementaria: resultado.medidas.some((m) => m.codigo.startsWith('109')) ? partida.taricCode : undefined,
      dutyRate: tipos.dutyRate,
      vatRate: tipos.vatRate ?? undefined,
      appliedAt: new Date(),
      appliedBy: req.user?.name
    };

    expedition.timeline.push({
      action: 'aeat_rates_applied',
      description: `Partida ${partida.itemNumber}: arancel ${antes.dutyRate ?? '—'} % → ${tipos.dutyRate} % (${tipos.medidaArancel}) e IVA ${antes.vatRate ?? '—'} % → ${partida.vatRate} % según el Arancel Integrado de la AEAT`,
      userId: req.user?._id,
      performedBy: req.user?.name,
      metadata: { goodId: String(partida._id), antes, despues: { dutyRate: partida.dutyRate, vatRate: partida.vatRate }, medida: tipos.medidaArancel, fechaConsulta: resultado.fechaConsulta }
    });

    await expedition.save();
    logger.info(`Arancel de la AEAT aplicado: ${expedition.expeditionId} partida ${partida.itemNumber} (${tipos.medidaArancel})`);
    res.json({ success: true, data: expedition });
  } catch (error) {
    logger.error('Error aplicando el arancel de la AEAT:', error);
    res.status(500).json({ success: false, error: 'Error al aplicar los datos de la AEAT' });
  }
};

/**
 * Partidas que exigen certificado de deforestacion (Reglamento (UE) 2023/1115),
 * con las opciones que admite el TARIC y lo que falta.
 * GET /api/expeditions/:id/deforestacion
 */
const getDeforestacion = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    res.json({ success: true, data: await deforestacionDelExpediente(expedition) });
  } catch (error) {
    logger.error('Error consultando los certificados de deforestación:', error);
    res.status(500).json({ success: false, error: 'Error al consultar los certificados de deforestación' });
  }
};

/**
 * Partidas con contingente, derecho adicional de salvaguardia o exigencia del
 * pais de fusion del acero, con lo que se puede elegir y lo que falta.
 * GET /api/expeditions/:id/contingentes
 */
const getContingentes = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    res.json({ success: true, data: await contingentesDelExpediente(expedition) });
  } catch (error) {
    logger.error('Error consultando los contingentes:', error);
    res.status(500).json({ success: false, error: 'Error al consultar los contingentes' });
  }
};

/**
 * Codigos adicionales TARIC que se pueden elegir en cada partida, con el derecho
 * antidumping o antisubvencion de cada uno y lo que falta.
 * GET /api/expeditions/:id/codigos-adicionales
 */
const getCodigosAdicionales = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    res.json({ success: true, data: await codigosAdicionalesDelExpediente(expedition) });
  } catch (error) {
    logger.error('Error consultando los códigos adicionales TARIC:', error);
    res.status(500).json({ success: false, error: 'Error al consultar los códigos adicionales TARIC' });
  }
};

const MAX_CODIGOS_ADICIONALES = 9;

/** Lo que esta mal en la eleccion de codigos adicionales, o null. */
function errorDeCodigosAdicionales(codigos, contenidoBiodiesel) {
  if (!Array.isArray(codigos) || codigos.length > MAX_CODIGOS_ADICIONALES || !codigos.every((c) => typeof c === 'string' && /^[A-Z0-9]{4}$/.test(c))) {
    return 'Los códigos adicionales TARIC tienen cuatro letras o cifras';
  }
  if (contenidoBiodiesel !== null && !(typeof contenidoBiodiesel === 'number' && contenidoBiodiesel >= 0 && contenidoBiodiesel <= 100)) {
    return 'El contenido de biodiésel es un porcentaje entre 0 y 100';
  }
  return null;
}

/**
 * Codigos adicionales TARIC de una partida: sustituye los que hubiera. El que
 * fija el arancel (2500, 2501…) cambia tambien el tipo guardado.
 * PUT /api/expeditions/:id/goods/:goodId/codigos-adicionales
 * body: { codigos: string[], contenidoBiodiesel?: number|null }
 */
const setCodigosAdicionales = async (req, res) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(String(req.params.goodId || ''))) {
      return res.status(400).json({ success: false, error: 'Identificador de partida no válido' });
    }
    const { codigos, contenidoBiodiesel = null } = req.body || {};
    const mal = errorDeCodigosAdicionales(codigos, contenidoBiodiesel);
    if (mal) return res.status(400).json({ success: false, error: mal });
    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;
    const partida = expedition.goods.id(req.params.goodId);
    if (!partida) return res.status(404).json({ success: false, error: 'Partida no encontrada' });

    const exigencia = (await exigenciasCodigoAdicional(expedition))[expedition.goods.indexOf(partida)];
    if (exigencia === SIN_COMPROBAR) return res.status(503).json({ success: false, error: 'No se han podido consultar las medidas del TARIC: inténtalo de nuevo en unos minutos' });
    const unicos = [...new Set(codigos)];
    const disponibles = new Set((exigencia || []).flatMap((f) => f.opciones.map((o) => o.codigo)));
    const ajenos = unicos.filter((c) => !disponibles.has(c));
    if (ajenos.length > 0) return res.status(422).json({ success: false, error: `El código adicional ${ajenos.join(', ')} no corresponde al código y al origen de la partida según el TARIC` });

    const arancel = arancelDelCodigo(exigencia, unicos);
    const conPreferencia = String(expedition.declaration?.preference || '100') !== '100';
    if (arancel !== undefined && !conPreferencia && !partida.contingente?.numeroOrden && partida.dutyRate !== arancel) {
      partida.dutyRate = arancel;
      partida.aeatTariff = undefined;
    }
    partida.codigosAdicionalesTaric = unicos.length > 0 ? unicos : undefined;
    partida.contenidoBiodiesel = contenidoBiodiesel ?? undefined;
    expedition.timeline.push({
      action: 'additional_code_updated',
      description: `Partida ${partida.itemNumber}: ${unicos.length > 0 ? `código adicional TARIC ${unicos.join(', ')}` : 'sin código adicional TARIC'}`,
      userId: req.user?._id, performedBy: req.user?.name,
      metadata: { goodId: String(partida._id), codigos: unicos, contenidoBiodiesel }
    });
    await expedition.save();
    res.json({ success: true, data: expedition });
  } catch (error) {
    logger.error('Error guardando los códigos adicionales TARIC:', error);
    res.status(500).json({ success: false, error: 'Error al guardar los códigos adicionales TARIC' });
  }
};

/**
 * Contingente que pide la agente para una partida, o confirmacion de que declara
 * fuera de el. Sin nada, se quita y el arancel queda por calcular.
 * PUT /api/expeditions/:id/goods/:goodId/contingente
 * body: { numeroOrden, medida } | { fueraDeContingente: true } | {}
 */
const setContingente = async (req, res) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(String(req.params.goodId || ''))) {
      return res.status(400).json({ success: false, error: 'Identificador de partida no válido' });
    }
    const numeroOrden = String(req.body?.numeroOrden || '');
    const medida = String(req.body?.medida || '');
    const fuera = req.body?.fueraDeContingente === true;
    if (numeroOrden && (!/^\d{6}$/.test(numeroOrden) || !/^\d{3}$/.test(medida))) {
      return res.status(400).json({ success: false, error: 'El número de orden del contingente tiene seis cifras' });
    }
    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;
    const partida = expedition.goods.id(req.params.goodId);
    if (!partida) return res.status(404).json({ success: false, error: 'Partida no encontrada' });

    if (numeroOrden) {
      const exigencias = await exigenciasContingente(expedition);
      const candidato = exigencias[expedition.goods.indexOf(partida)]?.candidatos
        .find((c) => c.numeroOrden === numeroOrden && c.medida === medida);
      if (!candidato) return res.status(422).json({ success: false, error: `El contingente ${numeroOrden} no corresponde al código y al origen de la partida según el TARIC` });
      partida.contingente = { numeroOrden, medida };
      if (candidato.porcentaje !== null) partida.dutyRate = candidato.porcentaje;
      partida.aeatTariff = undefined;
    } else {
      // El tipo guardado era el del contingente: hay que volver a tomar el que corresponda.
      if (partida.contingente?.numeroOrden) partida.dutyRate = await arancelDelCatalogo(partida.taricCode);
      partida.contingente = fuera ? { fueraDeContingente: true } : undefined;
    }
    const eleccion = numeroOrden ? `contingente ${numeroOrden}` : fuera ? 'declara fuera de contingente' : 'sin contingente elegido';
    expedition.timeline.push({
      action: 'quota_updated', description: `Partida ${partida.itemNumber}: ${eleccion}`,
      userId: req.user?._id, performedBy: req.user?.name,
      metadata: { goodId: String(partida._id), numeroOrden: numeroOrden || null, medida: medida || null, fueraDeContingente: fuera }
    });
    await expedition.save();
    res.json({ success: true, data: expedition });
  } catch (error) {
    logger.error('Error guardando el contingente:', error);
    res.status(500).json({ success: false, error: 'Error al guardar el contingente' });
  }
};

/**
 * Documentos de la casilla 44 de una partida (certificados, licencias,
 * declaraciones Y) que exige el Arancel Integrado de la AEAT y elige la agente.
 * Sustituye la lista entera. Van en el H1 de esa partida.
 * PUT /api/expeditions/:id/goods/:goodId/documentos-c44   body: { documentos: [{ tipo, referencia?, medida? }] }
 */
const setDocumentosC44 = async (req, res) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(String(req.params.goodId || ''))) {
      return res.status(400).json({ success: false, error: 'Identificador de partida no válido' });
    }
    let documentos;
    try {
      documentos = normalizarDocumentosC44(req.body?.documentos);
    } catch (error) {
      if (error instanceof ErrorDocumentosC44) return res.status(400).json({ success: false, error: error.message });
      throw error;
    }

    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;
    const partida = expedition.goods.id(req.params.goodId);
    if (!partida) {
      return res.status(404).json({ success: false, error: 'Partida no encontrada' });
    }

    const antes = (partida.documentosC44 || []).map((d) => d.tipo).join(', ') || 'ninguno';
    partida.documentosC44 = documentos;
    expedition.timeline.push({
      action: 'c44_documents_updated',
      description: `Partida ${partida.itemNumber}: documentos de la casilla 44 ${antes} → ${documentos.map((d) => d.tipo).join(', ') || 'ninguno'}`,
      userId: req.user?._id,
      performedBy: req.user?.name,
      metadata: { goodId: String(partida._id), documentos }
    });
    await expedition.save();
    res.json({ success: true, data: expedition });
  } catch (error) {
    logger.error('Error guardando los documentos de la casilla 44:', error);
    res.status(500).json({ success: false, error: 'Error al guardar los documentos de la casilla 44' });
  }
};

/**
 * Impuesto especial de una partida (cerveza, alcohol...). El tipo y la unidad
 * fiscal salen del Arancel Integrado de la AEAT; la agente elige el epigrafe
 * entre los de la AEAT y da la cantidad. DELETE lo quita.
 * POST /api/expeditions/:id/goods/:goodId/impuesto-especial  body: { medida, cantidad, clave? }
 */
const setImpuestoEspecial = async (req, res) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(String(req.params.goodId || ''))) {
      return res.status(400).json({ success: false, error: 'Identificador de partida no válido' });
    }
    const expedition = await Expedition.findById(req.params.id);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;
    if (responderSiYaPresentada(res, expedition, NO_MODIFICAR)) return;
    const partida = expedition.goods.id(req.params.goodId);
    if (!partida) return res.status(404).json({ success: false, error: 'Partida no encontrada' });

    if (req.method === 'DELETE') {
      partida.impuestoEspecial = undefined;
      expedition.timeline.push({
        action: 'excise_removed', description: `Partida ${partida.itemNumber}: impuesto especial quitado`,
        userId: req.user?._id, performedBy: req.user?.name, metadata: { goodId: String(partida._id) }
      });
      await expedition.save();
      return res.json({ success: true, data: expedition });
    }

    if (!TARIC_10.test(String(partida.taricCode || ''))) {
      return res.status(400).json({ success: false, error: 'La partida no tiene un código TARIC de 10 dígitos' });
    }
    let resultado;
    try {
      resultado = await consultarArancelIntegrado({ codigo: partida.taricCode, origen: partida.originCountry });
    } catch (error) {
      logger.error(`Arancel Integrado no disponible para ${expedition.expeditionId}: ${error.message}`);
      return res.status(502).json({ success: false, error: 'No se pudo consultar el Arancel Integrado de la AEAT' });
    }
    let impuesto;
    try {
      impuesto = impuestoEspecialPara(resultado, { medida: req.body?.medida, cantidad: req.body?.cantidad, clave: req.body?.clave });
    } catch (error) {
      if (error instanceof ErrorImpuestoEspecial) return res.status(422).json({ success: false, error: error.message, code: error.codigo });
      throw error;
    }

    partida.impuestoEspecial = { ...impuesto, fechaConsulta: resultado.fechaConsulta, appliedBy: req.user?.name };
    delete partida.impuestoEspecial.cuota;
    expedition.timeline.push({
      action: 'excise_set',
      description: `Partida ${partida.itemNumber}: impuesto especial ${impuesto.epigrafe}${impuesto.clave} (${impuesto.descripcion}) ${impuesto.cantidad} ${impuesto.unidadAeat} × ${impuesto.tipo} EUR = ${impuesto.cuota} EUR según la AEAT`,
      userId: req.user?._id, performedBy: req.user?.name,
      metadata: { goodId: String(partida._id), ...impuesto }
    });
    await expedition.save();
    res.json({ success: true, data: expedition });
  } catch (error) {
    logger.error('Error guardando el impuesto especial:', error);
    res.status(500).json({ success: false, error: 'Error al guardar el impuesto especial' });
  }
};

module.exports = {
  getDeforestacion,
  getContingentes,
  setContingente,
  getCodigosAdicionales,
  setCodigosAdicionales,
  setImpuestoEspecial,
  setDocumentosC44,
  applyAeatRates,
  create,
  list,
  getById,
  update,
  remove,
  getChecklist,
  regenerateChecklist,
  sendPortalLink,
  getStats,
  // AI endpoints
  aiSuggestDocuments,
  aiAnalyzeRisk,
  aiSuggestTaric,
  aiDetectInconsistencies,
  leerAnalisisPendiente,
  aiFullAnalysis,
  getAiAnalysis,
  applyTaricSuggestion
};
