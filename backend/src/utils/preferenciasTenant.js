/**
 * Preferencias que se guardan desde Ajustes (Marca, Valores por Defecto y
 * Notificaciones). `security` e `integrations` no entran: LUCI no aplica las
 * primeras y las segundas llevan secretos.
 */
const MAX_LOGO = 400 * 1024; // caracteres del data URL (unos 300 KB de imagen)
const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/; // sin SVG: puede llevar script

const texto = (max) => (v) => typeof v === 'string' && v.trim().length <= max;
const uno = (...valores) => (v) => valores.includes(v);
const booleano = (v) => typeof v === 'boolean';

const REGLAS = {
  branding: {
    logo: (v) => v === null || v === '' || (typeof v === 'string' && v.length <= MAX_LOGO && LOGO.test(v)),
    primaryColor: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
    companyName: texto(70)
  },
  defaults: {
    declarationOffice: (v) => typeof v === 'string' && /^[A-Z]{2}[A-Z0-9]{6}$/.test(v),
    currency: uno('EUR', 'USD', 'GBP'),
    language: uno('es', 'en', 'fr', 'de'),
    timezone: uno('Europe/Madrid', 'Europe/London', 'America/New_York', 'UTC'),
    dateFormat: uno('DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD')
  },
  notifications: {
    emailAlerts: booleano, deadlineReminders: booleano, channelNotifications: booleano, weeklyReport: booleano
  }
};
const NOMBRES = {
  logo: 'el logotipo (PNG, JPG o WebP de hasta 300 KB)', primaryColor: 'el color (#RRGGBB)',
  companyName: 'el nombre comercial (hasta 70 caracteres)'
};

/** Traduce el body a un $set de rutas concretas, o devuelve los errores. */
function cambiosDePreferencias(body) {
  const errores = [];
  const cambios = {};
  for (const [seccion, valores] of Object.entries(body)) {
    const reglas = Object.hasOwn(REGLAS, seccion) ? REGLAS[seccion] : null;
    if (!reglas || !valores || typeof valores !== 'object') {
      errores.push(`Esta sección no se guarda desde aquí: ${seccion}`);
      continue;
    }
    for (const [campo, valor] of Object.entries(valores)) {
      if (!Object.hasOwn(reglas, campo)) errores.push(`Campo no reconocido: ${campo}`);
      else if (!reglas[campo](valor)) errores.push(`No es válido ${NOMBRES[campo] || `el campo ${campo}`}`);
      else cambios[`settings.${seccion}.${campo}`] = typeof valor === 'string' ? valor.trim() : valor;
    }
  }
  return { errores, cambios };
}

module.exports = { cambiosDePreferencias };
