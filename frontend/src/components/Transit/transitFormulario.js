/** Paso entre el transito guardado (modelo) y el formulario de alta y edicion. */

export const partidaVacia = (itemNumber) => ({
  itemNumber,
  description: '',
  taricCode: '',
  grossWeight: 0,
  netWeight: 0,
  packages: { count: '', packageType: '', marks: '' },
  prevDocType: 'N337',
  prevDocRef: ''
})

export const precintoVacio = () => ({ number: '', sealType: 'customs', affixedBy: '' })

export const formularioVacio = () => ({
  reference: '',
  transitType: 'T1',
  principal: { eori: '', name: '', address: { street: '', city: '', postalCode: '', country: 'ES' } },
  departureOffice: { code: '', name: '', country: 'ES' },
  destinationOffice: { code: '', name: '', country: '' },
  locationAuthorisationNumber: '',
  placeOfLoading: { country: 'ES', location: '' },
  transport: { mode: '3', vehicleId: '', nationality: '' },
  containerNumber: '',
  seals: [precintoVacio()],
  guarantee: { type: '1', grn: '', amount: '' },
  route: { countries: [] },
  // 'D' = predeclaracion: se presenta antes que la mercancia (CC170C despues).
  additionalDeclarationType: 'A',
  // `prevDocType` / `prevDocRef` son campos de formulario: al guardar se
  // convierten en `previousDocuments` (el formato del modelo).
  goodsItems: [partidaVacia(1)]
})

/** Un borrador guardado, en el formulario para corregirlo. */
export function transitoAFormulario(transit) {
  const vacio = formularioVacio()
  const transporte = transit.transport || {}
  const partidas = (transit.goodsItems || []).map((g, i) => ({
    ...partidaVacia(i + 1),
    ...g,
    packages: { ...partidaVacia(i + 1).packages, ...(g.packages || {}) },
    prevDocType: g.previousDocuments?.[0]?.type || 'N337',
    prevDocRef: g.previousDocuments?.[0]?.reference || ''
  }))
  return {
    ...vacio,
    reference: transit.reference || '',
    transitType: transit.transitType || 'T1',
    additionalDeclarationType: transit.additionalDeclarationType || 'A',
    locationAuthorisationNumber: transit.locationAuthorisationNumber || '',
    placeOfLoading: { ...vacio.placeOfLoading, ...(transit.placeOfLoading || {}) },
    principal: { ...vacio.principal, ...(transit.principal || {}) },
    departureOffice: { ...vacio.departureOffice, ...(transit.departureOffice || {}) },
    destinationOffice: { ...vacio.destinationOffice, ...(transit.destinationOffice || {}) },
    guarantee: { ...vacio.guarantee, ...(transit.guarantee || {}) },
    route: transit.route || vacio.route,
    transport: { ...vacio.transport, ...transporte, vehicleId: transporte.identityAtDeparture?.identification || '' },
    containerNumber: transporte.containers?.[0]?.number || '',
    seals: transporte.seals?.length ? transporte.seals : vacio.seals,
    goodsItems: partidas.length ? partidas : vacio.goodsItems
  }
}

const numeroO = (v) => (v === '' || v === null || v === undefined ? undefined : Number(v))

function partidaAModelo({ prevDocType, prevDocRef, previousDocuments, ...g }, idx) {
  const partida = { ...g, packages: { ...(g.packages || {}), count: numeroO(g.packages?.count) } }
  const tipo = prevDocType?.trim()
  const referencia = prevDocRef?.trim()
  // Sin tipo o sin referencia no se manda la clave: un documento a medias no
  // cumple la regla de la AEAT y quedaria guardado como si lo hubiera.
  if (!tipo || !referencia) return partida
  // El resto de documentos previos que tuviera la partida se conserva.
  const [primero, ...otros] = previousDocuments || []
  return {
    ...partida,
    previousDocuments: [{ ...(primero || {}), type: tipo, reference: referencia, goodsItemNumber: String(idx + 1) }, ...otros]
  }
}

/**
 * El modelo guarda precintos y contenedores en `transport`; en la raiz Mongoose
 * los descartaba sin avisar y el transito se presentaba sin ellos.
 */
export function formularioATransito({ seals, containerNumber, ...resto }) {
  const precintos = (seals || []).filter(s => s.number?.trim())
  const contenedor = (containerNumber || '').replace(/[\s-]/g, '').toUpperCase()
  const [, ...otros] = resto.transport?.containers || []
  return {
    ...resto,
    guarantee: { ...resto.guarantee, amount: numeroO(resto.guarantee?.amount) },
    goodsItems: (resto.goodsItems || []).map(partidaAModelo),
    transport: {
      ...resto.transport,
      seals: precintos,
      sealCount: precintos.length,
      containers: contenedor ? [{ ...(resto.transport?.containers?.[0] || {}), number: contenedor }, ...otros] : otros
    }
  }
}
