import { useEffect, useState } from 'react'
import { expeditionsAPI } from '../../services/api'

/**
 * Códigos adicionales TARIC y antidumping por partida: { [goodId]: estado }. Se vuelve a
 * pedir cuando cambia algo de lo que depende. Si la consulta falla no se enseña
 * nada: el servidor lo comprueba igualmente al presentar.
 */
export function useCodigosAdicionales(id, expedition) {
  const [porPartida, setPorPartida] = useState({})
  const huella = expedition && expedition.operationType !== 'export'
    ? JSON.stringify([
      expedition.declaration?.regime, expedition.declaration?.preference, expedition.declaration?.additionalProcedure,
      (expedition.goods || []).map((g) => [g._id, g.taricCode, g.originCountry, g.documentosC44, g.contingente, g.dutyRate, g.netWeight, g.invoiceValue,
        g.supplementaryUnits, g.codigosAdicionalesTaric, g.contenidoBiodiesel])
    ])
    : null

  useEffect(() => {
    if (!huella) return undefined
    let vigente = true
    Promise.resolve(expeditionsAPI.getCodigosAdicionales?.(id))
      .then((r) => { if (vigente) setPorPartida(Object.fromEntries((r?.data?.data || []).map((p) => [p.goodId, p]))) })
      .catch(() => { if (vigente) setPorPartida({}) })
    return () => { vigente = false }
  }, [id, huella])

  return porPartida
}
