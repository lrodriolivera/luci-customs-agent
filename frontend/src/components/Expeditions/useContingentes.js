import { useEffect, useState } from 'react'
import { expeditionsAPI } from '../../services/api'

/**
 * Contingentes y salvaguardias por partida: { [goodId]: estado }. Se vuelve a
 * pedir cuando cambia algo de lo que depende. Si la consulta falla no se enseña
 * nada: el servidor lo comprueba igualmente al presentar.
 */
export function useContingentes(id, expedition) {
  const [porPartida, setPorPartida] = useState({})
  const huella = expedition && expedition.operationType !== 'export'
    ? JSON.stringify([
      expedition.declaration?.regime, expedition.declaration?.preference, expedition.declaration?.additionalProcedure,
      (expedition.goods || []).map((g) => [g._id, g.taricCode, g.originCountry, g.documentosC44, g.contingente, g.netWeight, g.invoiceValue])
    ])
    : null

  useEffect(() => {
    if (!huella) return undefined
    let vigente = true
    Promise.resolve(expeditionsAPI.getContingentes?.(id))
      .then((r) => { if (vigente) setPorPartida(Object.fromEntries((r?.data?.data || []).map((p) => [p.goodId, p]))) })
      .catch(() => { if (vigente) setPorPartida({}) })
    return () => { vigente = false }
  }, [id, huella])

  return porPartida
}
