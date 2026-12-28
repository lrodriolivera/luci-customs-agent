const express = require('express');
const router = express.Router();
const { ChatMessage, Expedition } = require('../models');
const { auth } = require('../middleware/auth');
const aiService = require('../services/aiService');
const logger = require('../config/logger');
const { ensureSameTenant, filtroTenant } = require('../utils/tenantGuard');
const { iniciarTrabajo, responderTrabajo, conPlazo } = require('../services/trabajosRespaldo');

// Todas las rutas requieren autenticacion
router.use(auth);

/**
 * Obtener historial global de chats del usuario
 * GET /api/chat/history
 */
router.get('/history', async (req, res) => {
  try {
    const { limit = 50, before } = req.query;

    // F7: antes la query iba vacia y devolvia los mensajes de TODOS los tenants.
    const query = filtroTenant(req.user);
    if (before) {
      query.createdAt = { $lt: new Date(before) };
    }

    const messages = await ChatMessage.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .populate('expedition', 'expeditionId');

    res.json({
      success: true,
      data: { messages: messages.reverse() }
    });
  } catch (error) {
    logger.error('Error obteniendo historial de chat:', error);
    res.status(500).json({
      success: false,
      error: 'Error al obtener historial de chat'
    });
  }
});

/**
 * Obtener historial de chat de un expediente
 * GET /api/chat/:expeditionId
 */
router.get('/:expeditionId', async (req, res) => {
  try {
    const { expeditionId } = req.params;
    const { limit = 50, before } = req.query;

    const expedition = await Expedition.findById(expeditionId);
    if (!ensureSameTenant(expedition, req, res)) return;

    const messages = await ChatMessage.getConversation(
      expedition._id,
      parseInt(limit),
      before ? new Date(before) : null
    );

    // Marcar como leidos para el agente
    await ChatMessage.markAsRead(expedition._id, 'agent');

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
});

// Va ANTES de POST '/:expeditionId': ese comodin captura cualquier primer
// segmento, y con '/ask-luci' declarado despues Express lo resolvia contra el,
// buscando un expediente con id "ask-luci". Preguntar a LUCI sin expediente
// devolvia "Error al enviar mensaje" en produccion.
/**
 * Preguntar a LUCI (sin contexto de expediente)
 * POST /api/chat/ask-luci
 *
 * Si la IA principal falla y hay modelo de respaldo, responde 202 con un
 * `trabajo` que se consulta en GET /api/chat/ask-luci/:trabajo.
 * Con LLM_LOCAL_ANTES_DE_BEDROCK=1 el orden es Anthropic, modelo local y Bedrock.
 */
router.post('/ask-luci', async (req, res) => {
  try {
    const { question, language, history } = req.body;

    if (typeof question !== 'string' || question.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'La pregunta no puede estar vacia'
      });
    }

    const startTime = Date.now();
    const peticion = [question, language || 'es', Array.isArray(history) ? history : []];
    const localPrimero = Boolean(aiService.localAntesDeBedrock);
    let response;
    try {
      const principal = localPrimero ? aiService.askLuci(...peticion, { sinBedrock: true }) : aiService.askLuci(...peticion);
      response = await (aiService.modeloRespaldo ? conPlazo(principal) : principal);
    } catch (error) {
      if (!aiService.modeloRespaldo) throw error;
      logger.warn(`LUCI: la IA principal fallo (${error.message}); se encola el modelo de respaldo`);
      const trabajo = iniciarTrabajo(req.user._id, async () => {
        const { message, sources, model } = await aiService.askLuciConRespaldo(...peticion).catch((fallo) => {
          if (!localPrimero) throw fallo;
          logger.warn(`LUCI: el modelo local fallo (${fallo.message}); se usa Bedrock`);
          return aiService.askLuci(...peticion);
        });
        return { question, answer: message, sources, model, processingTime: Date.now() - startTime };
      });
      if (trabajo) return res.status(202).json({ success: true, data: { pendiente: true, trabajo } });
      if (!localPrimero) {
        return res.status(503).json({ success: false, error: 'El modelo de respaldo está ocupado. Inténtalo dentro de unos minutos.' });
      }
      logger.warn('LUCI: el modelo local esta ocupado; se usa Bedrock');
      response = await conPlazo(aiService.askLuci(...peticion));
    }
    const processingTime = Date.now() - startTime;

    res.json({
      success: true,
      data: {
        question,
        answer: response.message,
        sources: response.sources,
        confidence: response.confidence,
        model: response.model,
        processingTime
      }
    });

  } catch (error) {
    logger.error('Error preguntando a LUCI:', error);
    res.status(500).json({
      success: false,
      error: 'Error al procesar pregunta'
    });
  }
});

/**
 * Respuesta del modelo de respaldo en segundo plano
 * GET /api/chat/ask-luci/:trabajo
 */
router.get('/ask-luci/:trabajo', responderTrabajo('El modelo de respaldo no pudo responder'));

/**
 * Enviar mensaje como agente
 * POST /api/chat/:expeditionId
 */
router.post('/:expeditionId', async (req, res) => {
  try {
    const { expeditionId } = req.params;
    const { content, useAI, language } = req.body;

    const expedition = await Expedition.findById(expeditionId);
    if (!ensureSameTenant(expedition, req, res)) return;

    // Guardar mensaje del agente
    const agentMessage = new ChatMessage({
      expedition: expedition._id,
      sender: 'agent',
      senderInfo: {
        name: req.user.name,
        email: req.user.email,
        userId: req.user._id
      },
      content,
      messageType: 'text'
    });

    await agentMessage.save();

    let luciMessage = null;

    // Si se solicita respuesta de LUCI
    if (useAI) {
      const startTime = Date.now();
      const luciResponse = await aiService.generateChatResponse(
        content,
        expedition,
        await ChatMessage.getConversation(expedition._id, 10),
        'agent',
        language || 'es'
      );
      const processingTime = Date.now() - startTime;

      luciMessage = new ChatMessage({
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
    }

    res.json({
      success: true,
      data: {
        agentMessage,
        luciMessage
      }
    });

  } catch (error) {
    logger.error('Error enviando mensaje:', error);
    res.status(500).json({
      success: false,
      error: 'Error al enviar mensaje'
    });
  }
});

/**
 * Obtener conteo de no leidos por expediente
 * GET /api/chat/:expeditionId/unread
 */
router.get('/:expeditionId/unread', async (req, res) => {
  try {
    const { expeditionId } = req.params;

    const expedition = await Expedition.findById(expeditionId);
    if (!ensureSameTenant(expedition, req, res)) return;

    const count = await ChatMessage.getUnreadCount(expedition._id, 'agent');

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
});

module.exports = router;
