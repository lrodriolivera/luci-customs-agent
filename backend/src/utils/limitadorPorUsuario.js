/**
 * Limitador de peticiones por usuario (no por IP: una agencia entera sale por
 * la misma). Va siempre DESPUÉS de la autenticación, que pone req.user.
 */
const rateLimit = require('express-rate-limit');
const { makeRateLimitStore } = require('./rateLimitStore');

const VENTANA_MS = 15 * 60 * 1000;

function limitadorPorUsuario({ prefijo, max, mensaje, windowMs = VENTANA_MS }) {
  return rateLimit({
    windowMs,
    max,
    store: makeRateLimitStore(prefijo),
    keyGenerator: (req) => String(req.user?._id || req.ip),
    message: { success: false, error: mensaje },
    standardHeaders: true,
    legacyHeaders: false
  });
}

module.exports = { limitadorPorUsuario };
