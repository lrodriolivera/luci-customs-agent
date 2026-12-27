import React from 'react'

/** Lo que falta para poder enviar el transito, y lo que conviene revisar. */
export default function RevisionTransito({ revision }) {
  const { faltan = [], avisos = [] } = revision || {}
  if (!faltan.length && !avisos.length) return null
  return (
    <div className="space-y-2 text-sm">
      {faltan.length > 0 && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-800">
          <p className="font-medium">No se puede enviar a NCTS. Falta o hay que corregir:</p>
          <ul className="list-disc pl-5">{faltan.map(f => <li key={f}>{f}</li>)}</ul>
        </div>
      )}
      {avisos.length > 0 && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800">
          <p className="font-medium">Revise antes de enviar:</p>
          <ul className="list-disc pl-5">{avisos.map(a => <li key={a}>{a}</li>)}</ul>
        </div>
      )}
    </div>
  )
}
