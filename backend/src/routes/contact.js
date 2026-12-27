/** POST /api/contact: formulario publico de contacto. */
const express = require('express');
const logger = require('../config/logger');

const router = express.Router();
const MAX = { name: 120, email: 200, company: 200, message: 5000 };
const ENTIDADES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapar = (texto) => texto.replace(/[&<>"']/g, (c) => ENTIDADES[c]);
const enUnaLinea = (texto) => texto.replace(/[\r\n]+/g, ' ');

router.post('/', async (req, res) => {
  const datos = Object.fromEntries(Object.entries(MAX).map(([campo, max]) => {
    const valor = req.body?.[campo];
    return [campo, typeof valor === 'string' ? valor.trim().slice(0, max) : ''];
  }));
  if (!datos.name || !datos.email || !datos.message) {
    return res.status(400).json({ success: false, error: 'Campos obligatorios: nombre, email, mensaje' });
  }
  const { name, email, company, message } = Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, escapar(v)]));

  try {
    const envio = await require('../services/emailService').sendEmail(
      'luci@strixai.ai',
      enUnaLinea(`[LUCI Contact] ${datos.name} - ${datos.company || 'Sin empresa'}`),
      `<h3>Nuevo contacto desde aduanas.strixai.ai</h3>
       <p><strong>Nombre:</strong> ${name}</p>
       <p><strong>Email:</strong> ${email}</p>
       <p><strong>Empresa:</strong> ${company || 'No indicada'}</p>
       <p><strong>Mensaje:</strong></p><p>${message}</p>`
    );
    // sendEmail no lanza si falta configurar el correo: devuelve success:false.
    if (!envio?.success) throw new Error(envio?.reason || envio?.error || 'correo no enviado');
    logger.info('Contact form: enviado');
    return res.json({ success: true, message: 'Mensaje enviado correctamente' });
  } catch (error) {
    logger.error('Contact form error:', error.message);
    return res.status(502).json({ success: false, error: 'No se ha podido enviar el mensaje. Inténtelo de nuevo.' });
  }
});

module.exports = router;
