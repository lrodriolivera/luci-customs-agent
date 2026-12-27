/**
 * Incidencias durante el transporte en transito (tarjeta 552389).
 * Supuestos del art. 305.1 del Reglamento de Ejecucion (UE) 2015/2447.
 * Es un registro interno: LUCI no comunica la incidencia a la aduana.
 */
const TIPOS_INCIDENCIA = Object.freeze({
  seal_broken: 'Precinto roto o manipulado',
  route_deviation: 'Desvío del itinerario',
  transshipment: 'Transbordo a otro medio de transporte',
  imminent_danger: 'Descarga por peligro inminente',
  accident: 'Accidente u otro incidente',
  vehicle_change: 'Cambio de un elemento del medio de transporte'
});

// Con la mercancia ya en camino o llegada: antes no hay transporte que registrar.
const ESTADOS_CON_INCIDENCIAS = Object.freeze([
  'released', 'in_transit', 'arrived', 'unloaded', 'control_requested', 'discrepancy', 'enquiry'
]);

const MAX_TEXTO = 1000;
const texto = (valor, max = MAX_TEXTO) => (typeof valor === 'string' ? valor.trim().slice(0, max) : '');

/**
 * Valida lo que escribe el operador y devuelve la incidencia que se guarda.
 *
 * @param {object} datos
 * @param {{ _id: unknown, name?: string }} usuario
 * @param {Date} [ahora]
 * @returns {object}
 * @throws {Error} con el motivo, si falta algo o no es valido
 */
function construirIncidencia(datos, usuario, ahora = new Date()) {
  const { type, occurredAt, customsNotified } = datos || {};
  if (typeof type !== 'string' || !Object.hasOwn(TIPOS_INCIDENCIA, type)) throw new Error('Indica el tipo de incidencia');
  const place = texto(datos.place, 200);
  const description = texto(datos.description);
  if (!place) throw new Error('Indica el lugar de la incidencia');
  if (!description) throw new Error('Describe la incidencia');
  const fecha = new Date(typeof occurredAt === 'string' ? occurredAt : NaN);
  if (Number.isNaN(fecha.getTime())) throw new Error('Indica la fecha y la hora de la incidencia');
  if (fecha > ahora) throw new Error('La fecha de la incidencia no puede ser futura');
  return {
    type,
    place,
    description,
    occurredAt: fecha,
    customsNotified: customsNotified === true,
    customsOffice: texto(datos.customsOffice, 100),
    newSeals: texto(datos.newSeals, 200),
    recordedAt: ahora,
    recordedBy: usuario._id,
    recordedByName: usuario.name || ''
  };
}

module.exports = { TIPOS_INCIDENCIA, ESTADOS_CON_INCIDENCIAS, construirIncidencia };
