/**
 * Avisos de «Detectar Inconsistencias». El servidor da la gravedad como
 * CRITICAL, HIGH, MEDIUM o LOW y el tipo como DATA_MISMATCH...; la pantalla
 * comparaba con `critical` y `warning`, y todo salía como «Info».
 */
const ROJO = { caja: 'border-red-300 bg-red-50', etiqueta: 'bg-red-200 text-red-800' }
const NARANJA = { caja: 'border-orange-300 bg-orange-50', etiqueta: 'bg-orange-200 text-orange-800' }
const AMARILLO = { caja: 'border-yellow-300 bg-yellow-50', etiqueta: 'bg-yellow-200 text-yellow-800' }
const GRIS = { caja: 'border-gray-300 bg-gray-50', etiqueta: 'bg-gray-200 text-gray-800' }

const NIVELES = {
  critical: { orden: 0, clave: 'expeditions.severityCritical', ...ROJO },
  high: { orden: 1, clave: 'expeditions.severityHigh', ...NARANJA },
  medium: { orden: 2, clave: 'expeditions.severityWarning', ...AMARILLO },
  low: { orden: 3, clave: 'expeditions.severityInfo', ...GRIS }
}
const EQUIVALENTES = { warning: 'medium', info: 'low' }

const TIPOS = {
  DATA_MISMATCH: 'expeditions.inconsistencyDataMismatch',
  FORMAT_ERROR: 'expeditions.inconsistencyFormatError',
  LOGIC_ERROR: 'expeditions.inconsistencyLogicError',
  MISSING_DATA: 'expeditions.inconsistencyMissingData',
  QUALITY_ALERT: 'expeditions.inconsistencyQualityAlert'
}

export function nivelInconsistencia(gravedad) {
  const nivel = String(gravedad || '').trim().toLowerCase()
  return NIVELES[EQUIVALENTES[nivel] || nivel] || NIVELES.low
}

/** Título del aviso: el tipo traducido; un código que LUCI no conoce no se enseña. */
export function tipoInconsistencia(tipo, t) {
  const codigo = String(tipo || '').trim()
  if (TIPOS[codigo.toUpperCase()]) return t(TIPOS[codigo.toUpperCase()])
  return codigo && !/^[A-Z_]+$/.test(codigo) ? codigo : t('expeditions.inconsistencyOther')
}

/** Los más graves primero, sin tocar la lista recibida. */
export const porGravedad = (avisos = []) => [...avisos]
  .sort((a, b) => nivelInconsistencia(a.severity).orden - nivelInconsistencia(b.severity).orden)
