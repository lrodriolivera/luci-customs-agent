const { Expedition, ChatMessage } = require('../models');
const logger = require('../config/logger');

/**
 * Eventos del timeline que el cliente puede ver en la pestaña "Estado".
 *
 * Lista blanca a proposito. El timeline del expediente mezcla los hitos del
 * despacho con trazas internas: portal_link_sent guarda el correo del
 * destinatario, ai_analysis la puntuacion del analisis, y los de login/admin
 * son de la operativa del despacho. Nada de eso es del cliente.
 *
 * Aqui solo entran los hitos que responden a la pregunta que trae al cliente
 * al portal: en que punto esta mi mercancia ante la aduana.
 */
const EVENTOS_VISIBLES_CLIENTE = [
  'expedition_created',
  'payment_method_chosen',
  'payment_receipt_uploaded',
  'created',
  'document_uploaded',
  'document_deleted',
  'declaration_submitted',
  'declaration_submitted_aeat',
  'declaration_cancelled',
  'aes_submitted_aeat',
  'channel_assigned',
  'channel_upgraded',
  'documentary_review',
  'physical_inspection',
  'requirement_created',
  'response_received',
  'resolved',
  'payment_received',
  'release',
  'delivered',
  'completed',
  'cancelled'
];
const aiService = require('../services/aiService');
const { DOCUMENT_DEFINITIONS } = require('../utils/documentChecklists');
const { fechaDeDocumento } = require('../services/documentos/fechaDocumento');
const { autorizacionVigente, aplicarAutorizacionVigente } = require('../services/documentos/autorizacionDespacho');
const { DOCUMENT_TYPES } = require('../middleware/validators');
const { pagoTributosDe, admiteJustificante031, h1DefinitivoDe, TIPO_JUSTIFICANTE_031 } = require('../services/portal/pagoTributos');
const { generarH1DefinitivoPdf } = require('../services/portal/h1DefinitivoPdf');
const fs = require('fs');

/**
 * Obtener expediente por token del portal
 * GET /api/portal/:token
 */
const FORMAS_DE_PAGO_CLIENTE = ['A', 'R'];

/**
 * El cliente elige como paga los tributos del H1: R (pago aplazado con la
 * garantia de su agente) o A (pago previo al levante con el modelo 031).
 * Solo antes de presentar la declaracion.
 * PUT /api/portal/:token/forma-de-pago   body: { paymentMethod }
 */
const setPaymentMethod = async (req, res) => {
  try {
    const metodo = req.body?.paymentMethod;
    if (!FORMAS_DE_PAGO_CLIENTE.includes(metodo)) {
      return res.status(400).json({ success: false, error: 'Elige pago aplazado con garantía (R) o pago previo al levante (A)' });
    }
    const expedition = await Expedition.findByPortalToken(req.params.token);
    if (!expedition) {
      return res.status(404).json({ success: false, error: 'Expediente no encontrado o link expirado' });
    }
    if (expedition.declaration?.mrn) {
      return res.status(409).json({ success: false, error: 'La declaración ya está presentada: la forma de pago ya no se puede cambiar' });
    }
    if (!expedition.declaration) expedition.declaration = {};
    expedition.declaration.paymentMethod = metodo;
    expedition.timeline.push({
      action: 'payment_method_chosen',
      description: metodo === 'R'
        ? 'El cliente elige pago aplazado con la garantía de su agente'
        : 'El cliente elige pago previo al levante (modelo 031)',
      performedBy: 'Cliente (portal)',
      metadata: { paymentMethod: metodo }
    });
    await expedition.save();
    res.json({ success: true, data: pagoTributosDe(expedition) });
  } catch (error) {
    logger.error('Error guardando la forma de pago desde el portal:', error);
    res.status(500).json({ success: false, error: 'No se pudo guardar la forma de pago' });
  }
};

const getByToken = async (req, res) => {
  try {
    const { token } = req.params;

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado o link expirado'
      });
    }

    // Incrementar contador de visitas
    expedition.clientPortal.viewCount += 1;
    expedition.clientPortal.lastViewedAt = new Date();
    await expedition.save();

    // Una autorizacion de despacho vigente de una operacion anterior del mismo
    // cliente no se vuelve a pedir: sale marcada en el checklist.
    const checklist = aplicarAutorizacionVigente(
      expedition.documentChecklist.map(item => ({
        documentType: item.documentType,
        // El nombre vigente del tipo manda sobre el que se guardo al crear el
        // expediente (los antiguos lo guardaron sin tildes).
        documentName: DOCUMENT_DEFINITIONS[item.documentType]?.name || item.documentName,
        required: item.required,
        received: item.received,
        validated: item.validated,
        notes: item.notes
      })),
      await autorizacionVigente(expedition)
    );

    // Devolver solo informacion necesaria para el cliente
    const clientView = {
      expeditionId: expedition.expeditionId,
      operationType: expedition.operationType,
      transportMode: expedition.transportMode,
      status: expedition.status,
      client: {
        companyName: expedition.client.companyName
      },
      // El cliente no necesita saber en que expediente esta la autorizacion: solo
      // que esta vigente (la nota) y hasta cuando.
      documentChecklist: checklist.map(({ coveredByPrevious, ...item }) => ({
        ...item,
        ...(coveredByPrevious ? { coveredByPrevious: true, validUntil: coveredByPrevious.validUntil } : {})
      })),
      documentCompletion: expedition.documentCompletion,
      goods: expedition.goods.map(g => ({
        description: g.description,
        quantity: g.quantity,
        unit: g.unit
      })),
      transport: {
        documentNumber: expedition.transport?.documentNumber,
        arrivalDate: expedition.transport?.arrivalDate
      },
      incoterm: expedition.incoterm,
      // Solo lo que pinta la pestaña «Estado»: cuantos documentos hay y de que tipo.
      documents: (expedition.documents || []).map(doc => ({ type: doc.type, uploadedAt: doc.uploadedAt })),
      updatedAt: expedition.updatedAt,
      clientNotes: expedition.clientNotes,
      // Seguimiento para la pestaña "Estado", que se veia vacia porque
      // clientView no incluia el timeline.
      //
      // Lista blanca, no lista negra: el timeline mezcla hitos del expediente
      // con trazas internas del despacho —portal_link_sent lleva el correo del
      // destinatario, ai_analysis la puntuacion del analisis— y volcarlo entero
      // se las enseñaria al cliente. Un evento nuevo no aparece en el portal
      // hasta que se añada aqui a proposito, que es el lado seguro por el que
      // equivocarse.
      timeline: (expedition.timeline || [])
        .filter(evento => EVENTOS_VISIBLES_CLIENTE.includes(evento.action))
        .map(evento => ({
          action: evento.action,
          description: evento.description,
          timestamp: evento.timestamp
        })),
      createdAt: expedition.createdAt,
      pagoTributos: pagoTributosDe(expedition)
    };

    res.json({
      success: true,
      data: clientView
    });

  } catch (error) {
    logger.error('Error en portal getByToken:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener expediente'
    });
  }
};

/**
 * Obtener historial de chat
 * GET /api/portal/:token/chat
 */
const getChatHistory = async (req, res) => {
  try {
    const { token } = req.params;
    const { limit = 50, before } = req.query;

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    const messages = await ChatMessage.getConversation(
      expedition._id,
      parseInt(limit),
      before ? new Date(before) : null
    );

    // Marcar mensajes como leidos
    await ChatMessage.markAsRead(expedition._id, 'client');

    res.json({
      success: true,
      data: {
        messages: messages.reverse(),
        expeditionId: expedition.expeditionId
      }
    });

  } catch (error) {
    logger.error('Error obteniendo chat:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener chat'
    });
  }
};

/**
 * Enviar mensaje al chat (cliente)
 * POST /api/portal/:token/chat
 */
const sendMessage = async (req, res) => {
  try {
    const { token } = req.params;
    const { content } = req.body;

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    // Guardar mensaje del cliente
    const clientMessage = new ChatMessage({
      expedition: expedition._id,
      sender: 'client',
      senderInfo: {
        name: expedition.client.companyName,
        email: expedition.client.contact?.email
      },
      content,
      messageType: 'text'
    });

    await clientMessage.save();

    // Generar respuesta de LUCI
    const startTime = Date.now();
    const luciResponse = await aiService.generateChatResponse(
      content,
      expedition,
      await ChatMessage.getConversation(expedition._id, 10)
    );
    const processingTime = Date.now() - startTime;

    // Guardar respuesta de LUCI
    const luciMessage = new ChatMessage({
      expedition: expedition._id,
      sender: 'luci',
      senderInfo: {
        name: 'LUCI',
        email: 'luci@strixai.ai'
      },
      content: luciResponse.message,
      messageType: 'text',
      metadata: {
        aiModel: luciResponse.model,
        tokensUsed: luciResponse.tokensUsed,
        processingTime
      },
      aiContext: {
        confidence: luciResponse.confidence,
        retrievedKnowledge: luciResponse.sources
      }
    });

    await luciMessage.save();

    // Timeline
    expedition.timeline.push({
      action: 'chat_message',
      description: 'Cliente envio mensaje en el portal',
      performedBy: 'client'
    });
    await expedition.save();

    res.json({
      success: true,
      data: {
        clientMessage: {
          _id: clientMessage._id,
          sender: 'client',
          content: clientMessage.content,
          createdAt: clientMessage.createdAt
        },
        luciResponse: {
          _id: luciMessage._id,
          sender: 'luci',
          content: luciMessage.content,
          createdAt: luciMessage.createdAt
        }
      }
    });

  } catch (error) {
    logger.error('Error enviando mensaje:', error);
    res.status(500).json({
      success: false,
      error: 'Error al enviar mensaje'
    });
  }
};

/**
 * Subir documento desde portal
 * POST /api/portal/:token/documents
 */
const uploadDocument = async (req, res) => {
  try {
    const { token } = req.params;
    const { documentType } = req.body;

    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: 'No se ha proporcionado archivo'
      });
    }

    // Un tipo que no existe acababa en un ValidationError del modelo (500).
    if (!DOCUMENT_TYPES.includes(documentType)) {
      descartarSubida(req.file);
      return res.status(400).json({ success: false, error: 'Tipo de documento invalido' });
    }

    const { fecha: documentDate, error: errorFecha } = fechaDeDocumento(req.body.documentDate, documentType);
    if (errorFecha) {
      descartarSubida(req.file);
      return res.status(400).json({ success: false, error: errorFecha, code: 'DOCUMENT_DATE' });
    }

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    const esJustificante031 = documentType === TIPO_JUSTIFICANTE_031;
    if (esJustificante031 && !admiteJustificante031(expedition)) {
      descartarSubida(req.file);
      return res.status(409).json({
        success: false,
        error: 'El justificante de pago del modelo 031 solo se sube con pago previo al levante y la declaración ya presentada'
      });
    }

    // Crear documento
    const document = {
      type: documentType,
      ...(documentDate ? { documentDate } : {}),
      fileName: req.file.filename,
      originalName: req.file.originalname,
      filePath: req.file.path,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      uploadedAt: new Date(),
      status: 'pending'
    };

    expedition.documents.push(document);

    // Actualizar checklist
    const checklistItem = expedition.documentChecklist.find(
      item => item.documentType === documentType
    );
    if (checklistItem) {
      checklistItem.received = true;
      checklistItem.documentId = expedition.documents[expedition.documents.length - 1]._id;
    }

    // Timeline
    expedition.timeline.push(esJustificante031 ? {
      // Hito propio: la agente lo necesita para obtener el levante.
      action: 'payment_receipt_uploaded',
      description: 'El cliente sube el justificante de pago del modelo 031: a la espera del levante',
      performedBy: 'client',
      metadata: { documentType, fileName: req.file.originalname, mrn: expedition.declaration.mrn }
    } : {
      action: 'document_uploaded',
      description: `Documento ${documentType} subido por el cliente`,
      performedBy: 'client',
      metadata: { documentType, fileName: req.file.originalname }
    });

    // Actualizar status si corresponde
    const allRequiredReceived = expedition.documentChecklist
      .filter(item => item.required)
      .every(item => item.received);

    if (allRequiredReceived && expedition.status === 'pending_documents') {
      expedition.status = 'documents_received';
      expedition.timeline.push({
        action: 'status_change',
        description: 'Todos los documentos obligatorios recibidos',
        performedBy: 'system'
      });
    }

    await expedition.save();

    // Mensaje en el chat
    const chatMessage = new ChatMessage({
      expedition: expedition._id,
      sender: 'client',
      content: `He subido el documento: ${req.file.originalname}`,
      messageType: 'document_received',
      metadata: {
        documentId: expedition.documents[expedition.documents.length - 1]._id,
        documentType
      }
    });
    await chatMessage.save();

    logger.info(`Documento subido via portal: ${expedition.expeditionId} - ${documentType}`);

    res.json({
      success: true,
      data: {
        document,
        documentChecklist: expedition.documentChecklist,
        status: expedition.status
      }
    });

  } catch (error) {
    logger.error('Error subiendo documento:', error);
    res.status(500).json({
      success: false,
      error: 'Error al subir documento'
    });
  }
};

/** Borra el fichero que multer ya guardo de una subida rechazada. */
function descartarSubida(file) {
  if (!file?.path) return;
  fs.promises.unlink(file.path).catch((e) => logger.warn(`No se pudo borrar la subida rechazada: ${e.message}`));
}

/**
 * H1 definitivo del cliente: la declaracion admitida con la liquidacion de la
 * AEAT y, con pago previo al levante, los datos del modelo 031.
 * GET /api/portal/:token/h1-definitivo
 */
const downloadH1Definitivo = async (req, res) => {
  try {
    const expedition = await Expedition.findByPortalToken(req.params.token);
    if (!expedition) {
      return res.status(404).json({ success: false, error: 'Expediente no encontrado o link expirado' });
    }
    const datos = h1DefinitivoDe(expedition);
    if (!datos) {
      return res.status(409).json({ success: false, error: 'La declaración aún no está admitida por la AEAT' });
    }
    const pdf = await generarH1DefinitivoPdf(datos, { modelo031: pagoTributosDe(expedition).modelo031 });
    // El MRN son letras y digitos: no rompe la cabecera.
    const nombre = `H1_${String(datos.mrn).replace(/[^A-Za-z0-9]/g, '')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(pdf);
  } catch (error) {
    logger.error('Error generando el H1 definitivo del portal:', error);
    res.status(500).json({ success: false, error: 'No se pudo generar el H1 definitivo' });
  }
};

/**
 * Obtener documento
 * GET /api/portal/:token/documents/:docId
 */
const getDocument = async (req, res) => {
  try {
    const { token, docId } = req.params;

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    const document = expedition.documents.id(docId);

    if (!document) {
      return res.status(404).json({
        success: false,
        error: 'Documento no encontrado'
      });
    }

    res.download(document.filePath, document.originalName);

  } catch (error) {
    logger.error('Error descargando documento:', error);
    res.status(500).json({
      success: false,
      error: 'Error al descargar documento'
    });
  }
};

/**
 * Obtener conteo de mensajes no leidos
 * GET /api/portal/:token/unread
 */
const getUnreadCount = async (req, res) => {
  try {
    const { token } = req.params;

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    const count = await ChatMessage.getUnreadCount(expedition._id, 'client');

    res.json({
      success: true,
      data: { unreadCount: count }
    });

  } catch (error) {
    logger.error('Error obteniendo no leidos:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener mensajes no leidos'
    });
  }
};

// ===========================================
// AI ENDPOINTS - LUCI Integration
// ===========================================

/**
 * Chat mejorado con IA contextual
 * POST /api/portal/:token/ai/chat
 */
const aiEnhancedChat = async (req, res) => {
  try {
    const { token } = req.params;
    const { message } = req.body;

    if (!message) {
      return res.status(400).json({
        success: false,
        error: 'message es requerido'
      });
    }

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    // getConversation devuelve lo mas reciente primero; la IA necesita el orden en que
    // se hablo. Se lee antes de guardar el mensaje actual, que va aparte en el prompt.
    const conversationHistory = [...await ChatMessage.getConversation(expedition._id, 10)].reverse();

    // El mensaje del cliente se guarda antes de llamar a la IA: si esta falla, el agente lo ve igual.
    const clientMessage = new ChatMessage({
      expedition: expedition._id,
      sender: 'client',
      senderInfo: {
        name: expedition.client?.companyName,
        email: expedition.client?.contact?.email
      },
      content: message,
      messageType: 'text'
    });
    await clientMessage.save();
    expedition.timeline.push({
      action: 'chat_message',
      description: 'El cliente envió un mensaje en el portal',
      performedBy: 'client'
    });
    await expedition.save();

    // Perfil del cliente
    const clientProfile = {
      companyName: expedition.client?.companyName,
      email: expedition.client?.contact?.email,
      operationHistory: 1, // TODO: Obtener historial real
      experienceLevel: 'estándar'
    };

    const startTime = Date.now();
    const result = await aiService.enhancedPortalChat(
      message,
      expedition,
      conversationHistory,
      clientProfile
    );
    const processingTime = Date.now() - startTime;

    // Guardar respuesta de LUCI
    const luciMessage = new ChatMessage({
      expedition: expedition._id,
      sender: 'luci',
      senderInfo: {
        name: 'LUCI',
        email: 'luci@strixai.ai'
      },
      content: result.response?.message || 'No pude procesar tu mensaje',
      messageType: 'text',
      metadata: {
        aiModel: result.model,
        tokensUsed: result.tokensUsed,
        processingTime,
        intent: result.intent
      },
      aiContext: {
        confidence: result.intentConfidence,
        suggestedActions: result.suggestedActions
      }
    });
    await luciMessage.save();

    res.json({
      success: true,
      data: {
        clientMessage: {
          _id: clientMessage._id,
          content: clientMessage.content,
          createdAt: clientMessage.createdAt
        },
        response: result.response,
        intent: result.intent,
        suggestedActions: result.suggestedActions,
        expeditionInsights: result.expeditionInsights,
        escalationNeeded: result.escalationNeeded,
        followUpQuestions: result.followUpQuestions
      }
    });

  } catch (error) {
    logger.error('Error in AI enhanced chat:', error);
    res.status(500).json({
      success: false,
      error: 'Error al procesar mensaje'
    });
  }
};

/**
 * Detectar FAQ y responder automáticamente
 * POST /api/portal/:token/ai/faq
 */
const aiDetectFAQ = async (req, res) => {
  try {
    const { token } = req.params;
    const { question } = req.body;

    if (!question) {
      return res.status(400).json({
        success: false,
        error: 'question es requerido'
      });
    }

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    const context = {
      operationType: expedition.operationType,
      status: expedition.status
    };

    const result = await aiService.detectAndRespondFAQ(question, context);

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    logger.error('Error detecting FAQ:', error);
    res.status(500).json({
      success: false,
      error: 'Error al procesar pregunta'
    });
  }
};

/**
 * Generar resumen del expediente para cliente
 * GET /api/portal/:token/ai/summary
 */
const aiGetSummary = async (req, res) => {
  try {
    const { token } = req.params;
    const { detailLevel, includeCosts } = req.query;

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    const options = {
      detailLevel: detailLevel || 'normal',
      includeCosts: includeCosts === 'true',
      language: 'es'
    };

    const result = await aiService.generateClientExpeditionSummary(expedition, options);

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    logger.error('Error generating summary:', error);
    res.status(500).json({
      success: false,
      error: 'Error al generar resumen'
    });
  }
};

/**
 * Generar notificación inteligente
 * POST /api/portal/:token/ai/notification
 */
const aiGenerateNotification = async (req, res) => {
  try {
    const { token } = req.params;
    const { event, preferences } = req.body;

    if (!event || !event.type) {
      return res.status(400).json({
        success: false,
        error: 'event con type es requerido'
      });
    }

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    const result = await aiService.generateSmartNotification(
      event,
      expedition,
      preferences || {}
    );

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    logger.error('Error generating notification:', error);
    res.status(500).json({
      success: false,
      error: 'Error al generar notificación'
    });
  }
};

/**
 * Análisis completo del portal para el cliente
 * GET /api/portal/:token/ai/full-analysis
 */
const aiFullAnalysis = async (req, res) => {
  try {
    const { token } = req.params;

    const expedition = await Expedition.findByPortalToken(token);

    if (!expedition) {
      return res.status(404).json({
        success: false,
        error: 'Expediente no encontrado'
      });
    }

    // Obtener perfil del cliente (simplificado)
    const clientProfile = {
      companyName: expedition.client?.companyName,
      email: expedition.client?.contact?.email,
      operationHistory: 1
    };

    const result = await aiService.fullPortalAnalysis(
      expedition,
      clientProfile,
      { detailLevel: 'normal', language: 'es' }
    );

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    logger.error('Error in full portal analysis:', error);
    res.status(500).json({
      success: false,
      error: 'Error al realizar análisis'
    });
  }
};

module.exports = {
  getByToken,
  setPaymentMethod,
  getChatHistory,
  sendMessage,
  uploadDocument,
  getDocument,
  downloadH1Definitivo,
  getUnreadCount,
  // AI endpoints
  aiEnhancedChat,
  aiDetectFAQ,
  aiGetSummary,
  aiGenerateNotification,
  aiFullAnalysis
};
