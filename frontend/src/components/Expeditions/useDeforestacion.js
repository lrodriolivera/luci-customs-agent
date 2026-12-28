import { useEffect, useState } from 'react'
import { expeditionsAPI } from '../../services/api'

/**
 * Exigencia del certificado de deforestación por partida: { [goodId]: exigencia }.
 * Se vuelve a pedir cuando cambia algo de lo que depende. Si la consulta falla no
 * se enseña nada: el servidor lo comprueba igualmente al presentar.
 */
export function useDeforestacion(id, expedition) {
  const [porPartida, setPorPartida] = useState({})
  const huella = expedition
    ? JSON.stringify([
      expedition.operationType, expedition.declaration?.regime, expedition.consignee?.address?.country,
      (expedition.goods || []).map((g) => [g._id, g.taricCode, g.originCountry, g.documentosC44])
    ])
    : null

  useEffect(() => {
    if (!huella) return undefined
    let vigente = true
    Promise.resolve(expeditionsAPI.getDeforestacion?.(id))
      .then((r) => { if (vigente) setPorPartida(Object.fromEntries((r?.data?.data || []).map((p) => [p.goodId, p]))) })
      .catch(() => { if (vigente) setPorPartida({}) })
    return () => { vigente = false }
  }, [id, huella])

  return porPartida
}
