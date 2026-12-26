/**
 * Textos en español de la auditoria. En la base se guardan codigos (CREATE,
 * expeditions...) y la direccion interna; en pantalla se dice que se hizo.
 */

const MODULOS = {
  auth: 'Acceso', users: 'Usuarios', settings: 'Configuración', admin: 'Administración',
  expeditions: 'Expedientes', Expedition: 'Expedientes', declarations: 'Declaraciones', h7: 'Declaraciones H7',
  transit: 'Tránsitos', ens: 'Declaraciones sumarias (ENS)', pue: 'Solicitudes PUE SOIVRE', manifest: 'Manifiestos',
  docs: 'Documentos', documents: 'Documentos', certificates: 'Certificados', guarantees: 'Garantías',
  payments: 'Pagos', deadlines: 'Plazos', inspections: 'Inspecciones', requirements: 'Requerimientos',
  'special-regimes': 'Regímenes especiales', oea: 'OEA', excise: 'Impuestos especiales', quotas: 'Contingentes',
  preferences: 'Preferencias', rules: 'Motor de Reglas', calculation: 'Calculadora', classification: 'Clasificación',
  paraduanero: 'Controles paraduaneros', regulations: 'Normativa', knowledge: 'Base de conocimiento',
  analytics: 'Analítica', reports: 'Informes', dashboard: 'Panel', ml: 'ML Insights', chat: 'Asistente',
  queries: 'Consultas', communications: 'Comunicaciones', email: 'Correo', contact: 'Contacto', portal: 'Portal del cliente',
  'aeat-real': 'AEAT', aeat: 'AEAT', integrations: 'Integraciones', workflows: 'Flujos de trabajo', channels: 'Canales',
  tenant: 'Empresa', tenants: 'Empresas', gdpr: 'Protección de datos', audit: 'Auditoría', v1: 'API pública'
};

const ACCIONES = {
  LOGIN: 'Entrada', LOGIN_FAILED: 'Entrada fallida', LOGOUT: 'Salida', REGISTER: 'Registro',
  PASSWORD_CHANGED: 'Cambio de contraseña', PASSWORD_RESET: 'Restablecer contraseña', COGNITO_SESSION: 'Entrada',
  CREATE: 'Alta o acción', UPDATE: 'Cambio', DELETE: 'Borrado', SUBMIT: 'Envío', EXPORT: 'Exportación',
  CONFIG_CHANGE: 'Cambio de configuración', USER_CREATE: 'Alta de usuario', USER_UPDATE: 'Cambio de usuario',
  USER_DELETE: 'Baja de usuario', ADMIN_DISABLE_USER: 'Baja de usuario',
  GDPR_EXPORT: 'Exportación de datos personales', GDPR_DELETE_ACCOUNT: 'Borrado de la cuenta'
};

// Descripciones guardadas por registrarEscrituras: «Cambio en /expeditions/656…»
const CON_DIRECCION = /^(?:Alta o acción|Cambio|Borrado|Envío) en \//;

const textoModulo = (modulo) => MODULOS[modulo] || 'Otro módulo';
const textoAccion = (accion) => ACCIONES[String(accion).toUpperCase()] || 'Otra acción';

/** Que se hizo y, si se sabe, en que expediente. */
function textoDescripcion({ descripcion, accion, modulo, referencia }) {
  if (descripcion && !CON_DIRECCION.test(descripcion)) return descripcion;
  if (!descripcion) return '';
  return `${textoAccion(accion)} en ${textoModulo(modulo)}${referencia ? `: ${referencia}` : ''}`;
}

module.exports = { MODULOS, textoModulo, textoAccion, textoDescripcion };
