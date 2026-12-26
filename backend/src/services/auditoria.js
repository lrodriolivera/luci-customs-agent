/**
 * Auditoria de la organizacion, guardada en MongoDB (coleccion auditlogs).
 *
 * Antes el panel leia un array en memoria con solo las acciones de
 * administracion: salia vacio y se perdia al reiniciar.
 */
const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');
const Expedition = require('../models/Expedition');
const auditService = require('./auditService');
const { ambitoTenant, isSuperAdmin } = require('../utils/tenantGuard');
const { escapeRegex } = require('../utils/escapeRegex');
const { MODULOS, textoModulo, textoAccion, textoDescripcion } = require('./auditoriaTextos');

const DIAS_ESTADISTICAS = 7;
const MAX_ESTADISTICAS = 20000;
const MAX_PAGINA = 1000;
const ACCIONES_DE_ACCESO = ['login', 'login_failed', 'logout', 'register', 'password_changed', 'cognito_session'];
const ACCION_POR_METODO = { POST: 'CREATE', PUT: 'UPDATE', PATCH: 'UPDATE', DELETE: 'DELETE' };
const TEXTO_ACCION = { CREATE: 'Alta o acción en', UPDATE: 'Cambio en', DELETE: 'Borrado en', SUBMIT: 'Envío en' };
// Peticiones POST que solo consultan o preguntan a la IA: no cambian nada. Va
// ruta a ruta: excluir el modulo entero dejaba sin rastro escrituras como
// aplicar un codigo TARIC, borrar un informe o cambiar el objetivo de un KPI.
const CONSULTAS = [
  /^chat(\/[^/]+)?$/,
  /^calculation\/(duties|vat|total|validate-duty)$/,
  /^classification\/(suggest|validate|calculate-duties)$/,
  /^classification\/ai\/(improve-with-feedback|suggest-from-history|cross-validate|full-analysis)$/,
  /^ml\/(predict-channel|predict-channel\/batch|fraud\/analyze|fraud\/quick-check|classify|recommendations|auto-response|auto-response\/preview)$/,
  /^analytics\/(query|reports\/preview|predictions\/[^/]+|ai\/[^/]+)$/,
  /^regulations\/(analyze|analyze-classification|query)$/,
  /^special-regimes\/(calculate-duties|ai\/advise|ai\/validate-yield)$/
];
// Estas dos guardan el resultado en el expediente cuando se les indica uno.
const GUARDAN_CON_EXPEDIENTE = new Set(['calculation/total', 'classification/suggest']);

/** ¿La peticion solo consulta? `ruta` va sin /api/, sin parametros y sin barra final. */
function esConsulta(req, ruta) {
  if (req.method !== 'POST' || !CONSULTAS.some((patron) => patron.test(ruta))) return false;
  return !(GUARDAN_CON_EXPEDIENTE.has(ruta) && req.body?.expeditionId);
}

/** Entradas que puede ver el usuario: las de su empresa, o todas el super admin. */
function ambito(user) {
  const tenantId = ambitoTenant(user);
  if (isSuperAdmin(user)) return {};
  if (!tenantId || !mongoose.Types.ObjectId.isValid(String(tenantId))) return { _id: null };
  return { tenantId: new mongoose.Types.ObjectId(String(tenantId)) };
}

const moduloDe = (e) => e.metadata?.module
  || (ACCIONES_DE_ACCESO.includes(e.action) ? 'auth' : (e.resource === 'User' ? 'users' : e.resource));

/** Referencia (EXP-...) de los expedientes que aparecen en las entradas. */
async function referenciasDeExpedientes(user, entradas) {
  const ids = [...new Set(entradas.map((e) => String(e.resourceId || '')).filter((id) => /^[a-f0-9]{24}$/i.test(id)))];
  if (ids.length === 0) return {};
  const expedientes = await Expedition.find({ $and: [ambito(user), { _id: { $in: ids } }] }).select('expeditionId').lean();
  return Object.fromEntries(expedientes.map((x) => [String(x._id), x.expeditionId]));
}

const paraPanel = (e, referencias = {}) => ({
  id: String(e._id),
  timestamp: new Date(e.timestamp).toISOString(),
  userId: e.userId ? String(e.userId) : null,
  userName: e.userEmail || e.metadata?.email || 'Sistema',
  tenantId: e.tenantId ? String(e.tenantId) : null,
  action: String(e.action).toUpperCase(),
  actionLabel: textoAccion(e.action),
  module: moduloDe(e),
  moduleLabel: textoModulo(moduloDe(e)),
  description: textoDescripcion({
    descripcion: e.metadata?.description || e.errorMessage || '',
    accion: e.action,
    modulo: moduloDe(e),
    referencia: referencias[String(e.resourceId)]
  }),
  ip: e.ip || null,
  details: auditService.scrub(e.metadata?.details || {})
});

const filtroModulo = (modulo) => {
  if (modulo === 'auth') return { action: { $in: ACCIONES_DE_ACCESO } };
  if (modulo === 'users') return { $or: [{ 'metadata.module': 'users' }, { resource: 'User', action: { $nin: ACCIONES_DE_ACCESO } }] };
  return { $or: [{ 'metadata.module': modulo }, { resource: modulo }] };
};

const numero = (valor, defecto, max) => {
  const n = Number.parseInt(valor, 10);
  return n >= 0 ? Math.min(n, max) : defecto;
};

async function listar(user, { module: modulo, action, userId, startDate, endDate, limit, offset } = {}) {
  const condiciones = [ambito(user)];
  if (modulo) condiciones.push(filtroModulo(String(modulo)));
  if (action) condiciones.push({ action: { $regex: `(^|_)${escapeRegex(String(action))}$`, $options: 'i' } });
  if (userId) condiciones.push({ userId: mongoose.Types.ObjectId.isValid(String(userId)) ? String(userId) : null });
  if (startDate) condiciones.push({ timestamp: { $gte: new Date(startDate) } });
  if (endDate) condiciones.push({ timestamp: { $lte: new Date(endDate) } });
  const q = { $and: condiciones };
  const pagina = { limit: numero(limit, 50, MAX_PAGINA) || 50, offset: numero(offset, 0, Number.MAX_SAFE_INTEGER) };
  const [entradas, total] = await Promise.all([
    AuditLog.find(q).sort({ timestamp: -1, _id: -1 }).skip(pagina.offset).limit(pagina.limit).lean(),
    AuditLog.countDocuments(q)
  ]);
  const referencias = await referenciasDeExpedientes(user, entradas);
  return { logs: entradas.map((e) => paraPanel(e, referencias)), total, ...pagina };
}

const contarPor = (lista, clave) => lista.reduce((acc, e) => ({ ...acc, [clave(e)]: (acc[clave(e)] || 0) + 1 }), {});

async function estadisticas(user) {
  const filtro = ambito(user);
  const desde = new Date(Date.now() - DIAS_ESTADISTICAS * 24 * 3600 * 1000);
  const reciente = { ...filtro, timestamp: { $gte: desde } };
  const [totalLogs, last7Days, entradas] = await Promise.all([
    AuditLog.countDocuments(filtro),
    AuditLog.countDocuments(reciente),
    AuditLog.find(reciente).sort({ timestamp: -1 }).limit(MAX_ESTADISTICAS).lean()
  ]);
  const recientes = entradas.map((e) => paraPanel(e));
  return {
    totalLogs,
    last7Days,
    byModule: contarPor(recientes, (l) => l.module),
    moduleLabels: MODULOS,
    byAction: contarPor(recientes, (l) => l.action),
    byUser: contarPor(recientes, (l) => l.userName),
    byDay: contarPor(recientes, (l) => l.timestamp.split('T')[0])
  };
}

async function actividad(user) {
  const filtro = ambito(user);
  const [last24h, totalLogs] = await Promise.all([
    AuditLog.countDocuments({ ...filtro, timestamp: { $gte: new Date(Date.now() - 24 * 3600 * 1000) } }),
    AuditLog.countDocuments(filtro)
  ]);
  return { last24h, totalLogs };
}

/** Accion de administracion. `details` pasa por scrub: nunca guarda contraseñas. */
const registrarAdmin = (req, action, modulo, description, details = {}) => auditService.log({
  req, action, resource: modulo, metadata: { module: modulo, description, details: auditService.scrub(details) }
});

/**
 * Deja constancia de cada escritura correcta de un usuario identificado: quien,
 * que recurso y cuando. Nunca guarda el cuerpo de la peticion. Los
 * controladores que ya llaman a req.audit no se duplican.
 */
function registrarEscrituras(req, res, next) {
  const accion = ACCION_POR_METODO[req.method];
  if (!accion) return next();
  const auditar = req.audit;
  let yaRegistrada = false;
  if (auditar) req.audit = (opts) => { yaRegistrada = true; return auditar(opts); };
  res.on('finish', () => {
    if (yaRegistrada || res.statusCode >= 400 || !req.user) return;
    const ruta = String(req.originalUrl || '').split('?')[0].replace(/^\/api\//, '');
    const partes = ruta.split('/').filter(Boolean);
    // /api/admin/* registra sus acciones con mas detalle (registrarAdmin).
    if (!partes.length || partes[0] === 'admin' || esConsulta(req, partes.join('/'))) return;
    const action = partes.includes('submit') ? 'SUBMIT' : accion;
    auditService.log({
      req,
      action,
      resource: partes[0],
      resourceId: partes.find((p) => /^[a-f0-9]{24}$/i.test(p)),
      metadata: { module: partes[0], description: `${TEXTO_ACCION[action]} /${ruta}` }
    });
  });
  return next();
}

module.exports = { listar, estadisticas, actividad, registrarAdmin, registrarEscrituras };
