/**
 * Clasificaciones y consultas del modelo de respaldo, en segundo plano: duran minutos y el proxy corta
 * a los 100 s. En memoria: si el servidor se reinicia, la agente repite.
 */
const crypto = require('crypto');
const logger = require('../config/logger');

const MAX_EN_COLA = 5;
const CADUCIDAD_MS = 30 * 60 * 1000;
const trabajos = new Map();
let ultimo = Promise.resolve();

const enCola = () => [...trabajos.values()].filter((t) => t.estado === 'pendiente').length;

/**
 * Encola una tarea (de una en una: el modelo es compartido).
 * @param {string} propietario usuario que la pide; solo el la puede leer
 * @param {() => Promise<object>} tarea
 * @returns {string|null} identificador, o null si la cola esta llena
 */
function iniciarTrabajo(propietario, tarea) {
  if (enCola() >= MAX_EN_COLA) return null;
  const id = crypto.randomUUID();
  const trabajo = { propietario: String(propietario), estado: 'pendiente' };
  trabajos.set(id, trabajo);
  const acabar = (cambios) => {
    Object.assign(trabajo, cambios);
    setTimeout(() => trabajos.delete(id), CADUCIDAD_MS).unref();
  };
  ultimo = ultimo.then(tarea).then(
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
  return trabajo && trabajo.propietario === String(propietario) ? trabajo : null;
};

/** Manejador GET de un trabajo: 202 mientras trabaja, y despues el resultado o el error. */
const responderTrabajo = (mensajeError) => (req, res) => {
  const trabajo = leerTrabajo(req.params.trabajo, req.user._id);
  if (!trabajo) return res.status(404).json({ success: false, error: 'Petición no encontrada o caducada: vuelve a hacerla' });
  if (trabajo.estado === 'pendiente') return res.status(202).json({ success: true, data: { pendiente: true, trabajo: req.params.trabajo } });
  if (trabajo.estado === 'error') return res.status(502).json({ success: false, error: mensajeError });
  return res.json({ success: true, data: trabajo.datos });
};

module.exports = { iniciarTrabajo, responderTrabajo, MAX_EN_COLA };
