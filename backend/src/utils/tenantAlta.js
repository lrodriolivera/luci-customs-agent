/**
 * Empresa (tenant) con la que se guarda un documento nuevo.
 *
 * Los plazos e inspecciones dados de alta sin expediente se guardaban sin
 * tenantId y, como los listados filtran por empresa, no volvian a verse en
 * ningun sitio aunque LUCI confirmara el alta.
 *
 * - Con expediente: la empresa del expediente. Si quien da el alta es de otra
 *   empresa, falla con el mismo error que si el expediente no existiera.
 * - Sin expediente (o con uno antiguo sin empresa): la empresa del usuario.
 * - Nunca sale del cuerpo de la peticion.
 */
const Expedition = require('../models/Expedition');
const User = require('../models/User');

async function resolverTenantAlta({ expeditionId, userId } = {}) {
  const [expedicion, usuario] = await Promise.all([
    expeditionId ? Expedition.findById(expeditionId).select('tenantId').lean() : null,
    userId ? User.findById(userId).select('tenantId').lean() : null
  ]);

  const tenantExpediente = expedicion?.tenantId || null;
  const tenantUsuario = usuario?.tenantId || null;

  if (tenantExpediente && tenantUsuario && String(tenantExpediente) !== String(tenantUsuario)) {
    const error = new Error('Expediente no encontrado');
    error.status = 404;
    throw error;
  }
  return tenantExpediente || tenantUsuario;
}

module.exports = { resolverTenantAlta };
