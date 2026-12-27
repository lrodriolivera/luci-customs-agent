/**
 * Expedientes que puede ver un usuario: los de su empresa y, si no es admin,
 * solo los que tiene asignados o ha creado. Lo comparten la lista de
 * expedientes y el panel para que las cifras de una y otro cuadren.
 */
const { filtroTenantOPlataforma } = require('./tenantGuard');

function filtroExpedientesVisibles(user) {
  const filtro = filtroTenantOPlataforma(user);
  if (user?.role === 'admin') return filtro;
  return { ...filtro, $or: [{ assignedTo: user?._id }, { createdBy: user?._id }] };
}

module.exports = { filtroExpedientesVisibles };
