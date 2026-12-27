import React from 'react'

/**
 * Motivo por el que la AEAT no admitió la declaración. Se queda en pantalla
 * hasta que el agente lo cierra: el aviso emergente dura unos segundos y no
 * daba tiempo a leer el código del error (UAT por IA, 27/12/2026).
 *
 * @param {{ mensaje: string, errores?: { motivo?: string, codigo?: string, valor?: string, observaciones?: string }[], onCerrar: () => void }} props
 */
export default function RechazoAeat({ mensaje, errores, onCerrar }) {
  const lista = (Array.isArray(errores) ? errores : []).filter((e) => e?.observaciones || e?.motivo || e?.codigo)
  if (!mensaje && lista.length === 0) return null
  return (
    <div role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 break-words">
      <div className="flex items-start justify-between gap-4">
        <p className="font-medium">
          {lista.length > 0
            ? 'La AEAT no ha admitido la declaración. Corrige lo que indica y vuelve a presentarla:'
            : 'La declaración no consta como presentada:'}
        </p>
        <button type="button" onClick={onCerrar} className="text-red-700 hover:text-red-900 underline">
          Cerrar
        </button>
      </div>
      {lista.length > 0 ? (
        <ul className="mt-2 list-disc pl-5 space-y-1">
          {lista.map((e, i) => (
            <li key={`${e.motivo || e.codigo}-${i}`}>
              <strong>Error {e.motivo || e.codigo}.</strong> {e.observaciones}
              {e.valor && <span className="block text-red-700">Dato enviado: {e.valor}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-2">{mensaje}</p>}
    </div>
  )
}
