/**
 * Lista con lo último que se ha creado o cambiado siempre a la vista: si no
 * está en la página cargada (orden por fecha, filtros), va el primero.
 *
 * @param {object[]} lista página cargada
 * @param {object|null} reciente registro devuelto al guardar
 * @param {number} page
 */
export function conReciente(lista, reciente, page) {
  if (!reciente?._id || page !== 1 || lista.some((x) => x._id === reciente._id)) return lista
  return [reciente, ...lista]
}
