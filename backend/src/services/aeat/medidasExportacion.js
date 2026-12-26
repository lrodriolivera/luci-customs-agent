/**
 * Medidas del Arancel Integrado que afectan a una EXPORTACION.
 *
 * La AEAT devuelve juntas las medidas de entrada y de salida del codigo para el
 * pais consultado. En un expediente de exportacion LUCI ensenaba el arancel, el
 * IVA y las inspecciones «a la importacion» como si aplicasen (UAT 26/12/2026,
 * AES-22, 23 y 24).
 *
 * Tipos de medida de la Union que se declaran en la exportacion: los del fichero
 * «Export measures» del TARIC de la Comision (CIRCABC, diciembre de 2026).
 * https://circabc.europa.eu/ui/group/0e5f18c2-4b2f-42e9-aed4-dfe50ae1263b
 */

const TIPOS_UE_EXPORTACION = new Set([
  '109', '278', '467', '473', '476', '478', '479', '482', '483', '484', '485',
  '706', '708', '709', '715', '716', '717', '718', '719', '725', '735', '736',
  '737', '738', '740', '749', '751', '765', '766', '767', '768', '777', '780', '781'
]);

// Real Decreto 330/2008, arts. 1 y 2: el control de seguridad de los productos
// (COM) y el de RoHS/RAEE (ROS) son previos a la importacion.
// https://www.boe.es/eli/es/rd/2008/02/29/330/con
// Los codigos I.. son los impuestos especiales a la importacion.
const NACIONALES_SOLO_IMPORTACION = /^(COM|ROS|I[A-Z0-9]{2})-/;

const afectaALaExportacion = (medida) => {
  const codigo = String(medida.codigo || '');
  const descripcion = String(medida.descripcion || '').toLowerCase();
  if (medida.tipo === 'iva' || medida.tipo === 'igic') return false;
  if (medida.tipo === 'ue') return TIPOS_UE_EXPORTACION.has(codigo.slice(0, 3));
  // «Inspección SOIVRE a la expotación»: la errata es de la propia AEAT.
  if (/expor?taci[oó]n/.test(descripcion)) return true;
  if (/importaci[oó]n|introducci[oó]n|tr[aá]nsito/.test(descripcion)) return false;
  return !NACIONALES_SOLO_IMPORTACION.test(codigo);
};

/**
 * @param {object} resultado - consulta del Arancel Integrado para el destino
 * @returns {object} el resultado con solo las medidas de exportacion y cuantas
 *   se han apartado por ser de importacion
 */
function soloExportacion(resultado) {
  const todas = resultado.medidas || [];
  const medidas = todas.filter(afectaALaExportacion);
  return { ...resultado, operacion: 'export', medidas, medidasDeImportacion: todas.length - medidas.length };
}

module.exports = { soloExportacion, afectaALaExportacion };
