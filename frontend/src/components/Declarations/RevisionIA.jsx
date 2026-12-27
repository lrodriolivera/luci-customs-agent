import React, { useEffect, useState } from 'react'
import { declarationsAPI } from '../../services/api'

/**
 * Revisión con IA de una declaración ya generada. Solo da avisos: no cambia
 * ningún dato, y si la IA no responde la declaración sigue siendo válida.
 * `version` (LRN o fecha) lanza una revisión nueva al volver a generar.
 */
export default function RevisionIA({ expeditionId, tipo, version }) {
  const [estado, setEstado] = useState('revisando')
  const [avisos, setAvisos] = useState([])

  useEffect(() => {
    let vigente = true
    setEstado('revisando')
    setAvisos([])
    declarationsAPI.aiValidate(expeditionId, tipo)
      .then((respuesta) => {
        if (!vigente) return
        const datos = respuesta.data?.data
        if (!datos || datos.analysisFailed) return setEstado('sin-ia')
        setAvisos([...(datos.errors || []), ...(datos.warnings || [])].map((a) => a?.message).filter(Boolean))
        setEstado('lista')
      })
      .catch(() => { if (vigente) setEstado('sin-ia') })
    return () => { vigente = false }
  }, [expeditionId, tipo, version])

  return (
    <div role="status" className={`mb-4 p-3 rounded-lg text-sm ${estado === 'lista' && avisos.length === 0 ? 'bg-green-50 text-green-800' : 'bg-yellow-50 text-yellow-800'}`}>
      <p className="font-medium">Revisión con IA</p>
      {estado === 'revisando' && <p>Revisando la declaración… Puedes seguir trabajando.</p>}
      {estado === 'sin-ia' && <p>La IA no está disponible y no ha revisado esta declaración. Se ha generado con los datos del expediente: revísala antes de presentarla.</p>}
      {estado === 'lista' && avisos.length === 0 && <p>La IA no ha encontrado nada que señalar. Revísala igualmente antes de presentarla.</p>}
      {estado === 'lista' && avisos.length > 0 && (
        <>
          <p>La IA no ha cambiado ningún dato. Comprueba estos puntos:</p>
          <ul className="list-disc list-inside">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>
        </>
      )}
    </div>
  )
}
