/**
 * Cuando la declaracion de un expediente consta en la aduana. La pantalla usa
 * la misma regla: frontend/src/utils/declaracionPresentada.js (si cambia una,
 * cambia la otra; las dos se prueban con los mismos casos).
 */

// Con estos estados la aduana no tiene la declaracion: se puede corregir y volver a presentar.
const ESTADOS_NO_PRESENTADA = ['rejected', 'submission_error'];

/**
 * La declaracion consta en la aduana (con MRN o enviada) y no se ha anulado.
 * Una respuesta simulada no es una presentacion: no bloquea.
 */
function yaPresentada(expedition) {
  const d = expedition?.declaration;
  if (!d || d.cancelledAt || d.aeatResponse?.simulated === true || ESTADOS_NO_PRESENTADA.includes(d.status)) return false;
  return Boolean(d.mrn) || d.status === 'submitted';
}

module.exports = { yaPresentada };
