/**
 * Estados del expediente (enum de backend/src/models/Expedition.js): texto,
 * color y grupo del panel. Los comparten la lista, el panel y Circuitos para
 * que ninguno enseñe el código en inglés ni deje estados fuera del recuento.
 */
const GRIS = { badge: 'bg-gray-100 text-gray-800', dot: 'bg-gray-400' }
const AMARILLO = { badge: 'bg-yellow-100 text-yellow-800', dot: 'bg-amber-400' }
const AZUL = { badge: 'bg-blue-100 text-blue-800', dot: 'bg-blue-400' }
const INDIGO = { badge: 'bg-indigo-100 text-indigo-800', dot: 'bg-indigo-400' }
const NARANJA = { badge: 'bg-orange-100 text-orange-800', dot: 'bg-orange-400' }
const VERDE = { badge: 'bg-green-100 text-green-800', dot: 'bg-emerald-400' }
const ROJO = { badge: 'bg-red-100 text-red-800', dot: 'bg-red-400' }

export const ESTADOS_EXPEDIENTE = {
  draft: { clave: 'statusDraft', grupo: 'pending', ...GRIS },
  pending_documents: { clave: 'statusPendingDocs', grupo: 'pending', ...AMARILLO },
  documents_received: { clave: 'statusDocsReceived', grupo: 'pending', ...AZUL },
  documents_incomplete: { clave: 'statusDocsIncomplete', grupo: 'pending', ...AMARILLO },
  on_hold: { clave: 'statusOnHold', grupo: 'pending', ...AMARILLO },
  validating_documents: { clave: 'statusValidating', grupo: 'inProgress', ...AZUL },
  documents_validated: { clave: 'statusDocsValidated', grupo: 'inProgress', ...INDIGO },
  classification_pending: { clave: 'statusClassificationPending', grupo: 'inProgress', ...AMARILLO },
  classification_done: { clave: 'statusClassificationDone', grupo: 'inProgress', ...INDIGO },
  ready_for_declaration: { clave: 'statusDeclarationReady', grupo: 'inProgress', ...INDIGO },
  declaration_draft: { clave: 'statusDeclarationDraft', grupo: 'inProgress', ...GRIS },
  declaration_submitted: { clave: 'statusSubmitted', grupo: 'inProgress', ...NARANJA },
  yellow_channel: { clave: 'statusYellowChannel', grupo: 'inProgress', ...AMARILLO },
  orange_channel: { clave: 'statusOrangeChannel', grupo: 'inProgress', ...NARANJA },
  red_channel: { clave: 'statusRedChannel', grupo: 'inProgress', ...ROJO },
  green_channel: { clave: 'statusGreenChannel', grupo: 'completed', ...VERDE },
  levante: { clave: 'statusLevante', grupo: 'completed', ...VERDE },
  completed: { clave: 'statusCompleted', grupo: 'completed', ...VERDE },
  cancelled: { clave: 'statusCancelled', grupo: 'completed', ...GRIS }
}

/** Texto y colores de un estado; uno desconocido se enseña tal cual. */
export function estadoExpediente(status, t) {
  const estado = ESTADOS_EXPEDIENTE[status]
  if (!estado) return { label: status, ...GRIS }
  return { label: t(`expeditions.${estado.clave}`), badge: estado.badge, dot: estado.dot }
}

/** Reparte { estado: cantidad } en los tres grupos del panel; siempre suman el total. */
export function contarPorGrupo(porEstado = {}) {
  return Object.entries(porEstado).reduce((acc, [estado, cantidad]) => {
    const grupo = ESTADOS_EXPEDIENTE[estado]?.grupo || 'pending'
    return { ...acc, [grupo]: acc[grupo] + cantidad }
  }, { pending: 0, inProgress: 0, completed: 0 })
}

const CLAVES_DECLARACION = {
  draft: 'statusDraft', pending: 'statusPending', submitted: 'statusSubmitted', accepted: 'statusAccepted',
  rejected: 'statusRejected', amendment_required: 'statusAmendmentRequired', amendment_pending: 'statusAmendmentPending',
  correction_required: 'statusCorrectionRequired', submission_error: 'statusSubmissionError'
}

/** Estado de la declaración (enum de declaration.status en Expedition.js). */
export function estadoDeclaracion(status, t) {
  return CLAVES_DECLARACION[status] ? t(`expeditions.${CLAVES_DECLARACION[status]}`) : status
}

const CLAVES_REQUERIMIENTO = {
  pending: 'statusPending', in_progress: 'statusInProcess', awaiting_client: 'statusWaitingClient',
  response_ready: 'statusResponseReady', submitted: 'statusSent', under_review: 'statusUnderReview',
  resolved: 'statusResolved', rejected: 'statusRejected', closed: 'statusClosed',
  appealed: 'statusAppealed'
}

export function estadoRequerimiento(status, t) {
  return CLAVES_REQUERIMIENTO[status] ? t(`requirements.${CLAVES_REQUERIMIENTO[status]}`) : status
}

const CLAVES_H7 = {
  draft: 'statusDraft', validating: 'statusValidating', pending: 'statusPending', submitted: 'statusSent',
  accepted: 'statusAccepted', held: 'statusHeld', rejected: 'statusRejected', released: 'statusRelease',
  delivered: 'statusDelivered', returned: 'statusReturned', cancelled: 'statusCancelled'
}

export function estadoH7(status, t) {
  return CLAVES_H7[status] ? t(`h7.${CLAVES_H7[status]}`) : status
}
