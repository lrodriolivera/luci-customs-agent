const mongoose = require('mongoose');

/**
 * Medida del TARIC que decide si una partida puede (o debe) pedir un contingente
 * y que paga fuera de el: contingentes (122, 123, 143, 146, 147), derechos
 * adicionales (695, 696), derecho de terceros paises (103), antidumping y
 * antisubvencion (551-555) y las demas medidas que llevan codigo adicional.
 * Copia del fichero oficial de la Comision Europea: se sustituye entera en cada
 * carga. El saldo de cada contingente esta en `TariffQuota`.
 */
const TaricQuotaMeasureSchema = new mongoose.Schema({
  codigo: { type: String, required: true },
  prefijo: { type: String, required: true },
  codigoAdicional: String,
  orden: String,
  tipo: { type: String, required: true },
  // Pais (ISO) o grupo de paises (1011 = todos).
  origen: { type: String, required: true },
  origenNombre: String,
  baseLegal: String,
  desde: String, // «20261201»
  hasta: String,
  derecho: String,
  porcentaje: { type: Number, default: null }, // null si el derecho no es un porcentaje
  // Hay que presentar uno de los certificados de cada grupo para usar el contingente.
  certificados: [{ _id: false, grupo: String, codigos: [String] }],
  excluidos: [String],
  lote: { type: String, required: true, index: true }
}, { timestamps: false });

TaricQuotaMeasureSchema.index({ prefijo: 1, origen: 1 });

module.exports = mongoose.model('TaricQuotaMeasure', TaricQuotaMeasureSchema);
