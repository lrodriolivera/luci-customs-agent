/**
 * Lo que rellena quien declara un H7. La empresa, el MRN, el estado, las fechas
 * y las respuestas de la aduana los pone el servidor. El expediente se enlaza
 * con POST /api/h7/from-expedition, que comprueba de quien es.
 */
const CAMPOS_H7_DEL_DECLARANTE = [
  'trackingNumber', 'carrier', 'operationType', 'country', 'customsOffice', 'destinationCountry', 'customsSystem',
  'documentoPrevio', 'garantiaGRN', 'iossNumber', 'iossAuthorizationRef', 'invoiceRef', 'mandatoRef',
  'ecommercePlatform', 'sender', 'recipient', 'items', 'totals', 'documents'
];

module.exports = { CAMPOS_H7_DEL_DECLARANTE };
