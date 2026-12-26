// Misma regla que backend/src/services/declaracionPresentada.js: si cambia una,
// cambia la otra (las dos se prueban con los mismos casos).
const ESTADOS_NO_PRESENTADA = ['rejected', 'submission_error']

/** La declaración consta en la aduana y no se ha anulado. Una simulada no consta. */
export function yaPresentada(expedition) {
  const d = expedition?.declaration
  if (!d || d.cancelledAt || d.aeatResponse?.simulated === true || ESTADOS_NO_PRESENTADA.includes(d.status)) return false
  return Boolean(d.mrn) || d.status === 'submitted'
}
