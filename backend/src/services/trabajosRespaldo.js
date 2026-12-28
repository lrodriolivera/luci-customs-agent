/**
 * Clasificaciones y consultas del modelo de respaldo, en segundo plano: duran minutos y el proxy corta
 * a los 100 s. En memoria: si el servidor se reinicia, la agente repite.
 */
const crypto = require('crypto');
const logger = require('../config/logger');

const MAX_EN_COLA = 6;
const MAX_POR_USUARIO = 2;
// La pantalla pregunta cada 10 s: si nadie pregunta en este tiempo, ya no espera nadie.
const ABANDONO_MS = 3 * 60 * 1000;
// La pantalla corta a los 90 s: la IA principal tiene que rendirse antes.
const PLAZO_PRINCIPAL_MS = 75 * 1000;
const CADUCIDAD_MS = 30 * 60 * 1000;
const trabajos = new Map();
let ultimo = Promise.resolve();

const pendientes = () => [...trabajos.values()].filter((t) => t.estado === 'pendiente');

/**
 * Encola una tarea (de una en una: el modelo es compartido).
 * @param {string} propietario usuario que la pide; solo el la puede leer
 * @param {() => Promise<object>} tarea
 * @returns {string|null} identificador, o null si la cola o el cupo del usuario estan llenos
 */
function iniciarTrabajo(propietario, tarea) {
  const cola = pendientes();
  if (cola.length >= MAX_EN_COLA || cola.filter((t) => t.propietario === String(propietario)).length >= MAX_POR_USUARIO) return null;
  const id = crypto.randomUUID();
  const trabajo = { propietario: String(propietario), estado: 'pendiente', visto: Date.now() };
  trabajos.set(id, trabajo);
  const acabar = (cambios) => {
    Object.assign(trabajo, cambios);
    setTimeout(() => trabajos.delete(id), CADUCIDAD_MS).unref();
  };
  ultimo = ultimo.then(() => {
    if (Date.now() - trabajo.visto > ABANDONO_MS) throw new Error('nadie esperaba ya la respuesta');
    return tarea();
  }).then(
    (datos) => acabar({ estado: 'hecho', datos }),
    (error) => {
      logger.error(`Tarea del modelo de respaldo fallida: ${error.message}`);
      acabar({ estado: 'error' });
    }
  );
  return id;
}

const leerTrabajo = (id, propietario) => {
  const trabajo = trabajos.get(id);
  if (!trabajo || trabajo.propietario !== String(propietario)) return null;
  trabajo.visto = Date.now();
  return trabajo;
};

/** La IA principal, con un plazo que deja sitio al respaldo antes de que la pantalla corte. */
async function conPlazo(promesa, ms = PLAZO_PRINCIPAL_MS) {
  let reloj;
  const limite = new Promise((_, rechazar) => {
    reloj = setTimeout(() => rechazar(new Error(`sin respuesta en ${ms / 1000} s`)), ms);
  });
  try {
    return await Promise.race([promesa, limite]);
  } finally {
    clearTimeout(reloj);
  }
}

/**
 * Manejador GET de un trabajo: 202 mientras trabaja, y despues el resultado o el error.
 * @param {string} mensajeError
 * @param {(req: object) => string} [propietarioDe] - por defecto, el usuario de la sesion
 */
const responderTrabajo = (mensajeError, propietarioDe = (req) => req.user._id) => (req, res) => {
  const trabajo = leerTrabajo(req.params.trabajo, propietarioDe(req));
  if (!trabajo) return res.status(404).json({ success: false, error: 'Petición no encontrada o caducada: vuelve a hacerla' });
  if (trabajo.estado === 'pendiente') return res.status(202).json({ success: true, data: { pendiente: true, trabajo: req.params.trabajo } });
  if (trabajo.estado === 'error') return res.status(502).json({ success: false, error: mensajeError });
  return res.json({ success: true, data: trabajo.datos });
};

module.exports = { iniciarTrabajo, responderTrabajo, conPlazo, MAX_POR_USUARIO };
