import React, { useState } from 'react'
import { transitAPI } from '../../services/api'

// Mismos tipos que el backend (services/transit/incidencias.js).
export const TIPOS_INCIDENCIA = {
  seal_broken: 'Precinto roto o manipulado',
  route_deviation: 'Desvío del itinerario',
  transshipment: 'Transbordo a otro medio de transporte',
  imminent_danger: 'Descarga por peligro inminente',
  accident: 'Accidente u otro incidente',
  vehicle_change: 'Cambio de un elemento del medio de transporte'
}
const ESTADOS = ['released', 'in_transit', 'arrived', 'unloaded', 'control_requested', 'discrepancy', 'enquiry']
const VACIA = { type: '', occurredAt: '', place: '', description: '', customsNotified: false, customsOffice: '', newSeals: '' }
const CLASE = 'w-full border rounded-lg px-3 py-2 text-sm'

/** Incidencias del transporte: precinto roto, desvío, transbordo… Registro interno, no se envía a la aduana. */
export default function IncidenciasTransito({ transit, onHecho }) {
  const [abierto, setAbierto] = useState(false)
  const [datos, setDatos] = useState(VACIA)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  const incidencias = transit.incidents || []
  const puedeRegistrar = ESTADOS.includes(transit.status)
  if (!puedeRegistrar && !incidencias.length) return null

  const cambiar = (campo) => (e) =>
    setDatos((d) => ({ ...d, [campo]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  const guardar = async (e) => {
    e.preventDefault()
    setError('')
    setGuardando(true)
    try {
      // La hora escrita es la del operador; se manda con su zona.
      await transitAPI.recordIncident(transit._id, { ...datos, occurredAt: new Date(datos.occurredAt).toISOString() })
      setDatos(VACIA)
      setAbierto(false)
      onHecho?.()
    } catch (err) {
      setError(err.response?.data?.error || 'No se ha podido registrar la incidencia')
    } finally {
      setGuardando(false)
    }
  }

  const id = (campo) => `incidencia-${transit._id}-${campo}`

  return (
    <section aria-labelledby={id('titulo')} className="p-3 bg-white border rounded-lg space-y-3" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={id('titulo')} className="font-medium text-gray-700">Incidencias del transporte</h4>
        {puedeRegistrar && !abierto && (
          <button type="button" onClick={() => setAbierto(true)} className="px-3 py-1.5 text-sm rounded-lg bg-amber-100 text-amber-900 hover:bg-amber-200">
            Registrar incidencia
          </button>
        )}
      </div>

      {incidencias.length === 0 && !abierto && <p className="text-sm text-gray-500">No hay incidencias registradas.</p>}
      {incidencias.length > 0 && (
        <ul className="space-y-2 text-sm">
          {incidencias.map((i) => (
            <li key={i._id} className="border-l-4 border-amber-400 pl-3">
              <p className="font-medium">{TIPOS_INCIDENCIA[i.type] || i.type}</p>
              <p className="text-gray-600">{new Date(i.occurredAt).toLocaleString('es-ES')} · {i.place}</p>
              <p>{i.description}</p>
              {i.newSeals && <p>Precintos nuevos: <span className="font-mono">{i.newSeals}</span></p>}
              <p className={i.customsNotified ? 'text-green-700' : 'text-red-700'}>
                {i.customsNotified ? `Aduana avisada${i.customsOffice ? `: ${i.customsOffice}` : ''}` : 'Aduana sin avisar'}
              </p>
              {i.recordedByName && <p className="text-xs text-gray-500">Registrada por {i.recordedByName}</p>}
            </li>
          ))}
        </ul>
      )}

      {abierto && (
        <form onSubmit={guardar} className="space-y-3 text-sm">
          <p role="note" className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900">
            LUCI guarda la incidencia, pero no avisa a la aduana.{' '}
            {transit.transitType === 'TIR'
              ? 'En un TIR sigue el procedimiento del Convenio TIR y anótala en el cuaderno.'
              : 'El transportista debe presentar sin demora la mercancía y el MRN ante la aduana más próxima del país donde esté el vehículo. Algunos transbordos y cambios de tractora o de vagón están dispensados (art. 305 del Reglamento de Ejecución (UE) 2015/2447).'}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label htmlFor={id('type')}>Tipo de incidencia</label>
              <select id={id('type')} required value={datos.type} onChange={cambiar('type')} className={CLASE}>
                <option value="">Elige una</option>
                {Object.entries(TIPOS_INCIDENCIA).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={id('occurredAt')}>Fecha y hora (la de este ordenador)</label>
              <input id={id('occurredAt')} type="datetime-local" required value={datos.occurredAt} onChange={cambiar('occurredAt')} className={CLASE} />
            </div>
            <div>
              <label htmlFor={id('place')}>Lugar</label>
              <input id={id('place')} required maxLength={200} value={datos.place} onChange={cambiar('place')} className={CLASE} />
            </div>
            <div>
              <label htmlFor={id('newSeals')}>Precintos nuevos (opcional)</label>
              <input id={id('newSeals')} maxLength={200} value={datos.newSeals} onChange={cambiar('newSeals')} className={CLASE} />
            </div>
          </div>
          <div>
            <label htmlFor={id('description')}>Qué ha pasado</label>
            <textarea id={id('description')} required maxLength={1000} rows={3} value={datos.description} onChange={cambiar('description')} className={CLASE} />
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={datos.customsNotified} onChange={cambiar('customsNotified')} />
            Ya se ha avisado a la aduana
          </label>
          {datos.customsNotified && (
            <div>
              <label htmlFor={id('customsOffice')}>Aduana avisada</label>
              <input id={id('customsOffice')} maxLength={100} value={datos.customsOffice} onChange={cambiar('customsOffice')} className={CLASE} />
            </div>
          )}
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={guardando} className="px-3 py-1.5 rounded-lg bg-luci text-white disabled:opacity-50">
              {guardando ? 'Guardando…' : 'Guardar incidencia'}
            </button>
            <button type="button" onClick={() => { setAbierto(false); setError('') }} className="px-3 py-1.5 rounded-lg border">Cancelar</button>
          </div>
        </form>
      )}
    </section>
  )
}
