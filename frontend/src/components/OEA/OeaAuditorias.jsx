import React, { useState } from 'react'
import toast from 'react-hot-toast'
import { CalendarDaysIcon, DocumentTextIcon } from '@heroicons/react/24/outline'
import { oeaAPI } from '../../services/api'

const TIPOS = { internal: 'Interna', external: 'Externa', aeat: 'De la AEAT', renewal: 'De renovación' }
const TIPOS_FRASE = { internal: 'interna', external: 'externa', aeat: 'de la AEAT', renewal: 'de renovación' }
const RESULTADOS = { passed: 'Superada', passed_with_conditions: 'Superada con condiciones', failed: 'No superada' }
const CUMPLIMIENTO = { compliant: 'Conforme', warning: 'Con avisos', non_compliant: 'No conforme' }
const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-ES') : 'Sin fecha')

/**
 * Botones «Ver Historial» y «Programar Auditoría» de una certificación OEA.
 * Una auditoría programada es una auditoría con resultado pendiente.
 *
 * @param {{ oea: object, onGuardado: () => void }} props
 */
export default function OeaAuditorias({ oea, onGuardado }) {
  const [panel, setPanel] = useState(null)
  const [form, setForm] = useState({ date: '', type: 'internal' })
  const [guardando, setGuardando] = useState(false)
  const alternar = (nombre) => setPanel((actual) => (actual === nombre ? null : nombre))
  const auditorias = [...(oea.audits || [])].sort((a, b) => new Date(b.date) - new Date(a.date))
  const registros = oea.compliance?.records || []

  const programar = async (e) => {
    e.preventDefault()
    setGuardando(true)
    try {
      await oeaAPI.addAudit(oea._id, { ...form, result: 'pending' })
      toast.success('Auditoría programada')
      setPanel(null)
      await onGuardado()
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo programar la auditoría')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <>
      <button type="button" aria-expanded={panel === 'historial'} onClick={() => alternar('historial')} className="btn-secondary text-sm flex items-center gap-1">
        <DocumentTextIcon className="w-4 h-4" />
        Ver Historial
      </button>
      <button type="button" aria-expanded={panel === 'programar'} onClick={() => alternar('programar')} className="btn-secondary text-sm flex items-center gap-1">
        <CalendarDaysIcon className="w-4 h-4" />
        Programar Auditoría
      </button>

      {panel === 'historial' && (
        <div className="w-full bg-gray-50 rounded-lg p-3 text-sm">
          {auditorias.length === 0 && registros.length === 0 && <p className="text-gray-600">Todavía no hay auditorías ni revisiones de cumplimiento.</p>}
          <ul className="space-y-1">
            {auditorias.map((a) => (
              <li key={a._id || `${a.date}-${a.type}`}>
                {fecha(a.date)} · Auditoría {TIPOS_FRASE[a.type]} · {RESULTADOS[a.result] || 'Pendiente'}
                {a.notes && <span className="text-gray-600"> · {a.notes}</span>}
              </li>
            ))}
            {registros.map((r) => (
              <li key={r._id || `${r.period?.year}-${r.period?.quarter}`}>
                {r.period?.year}{r.period?.quarter ? `, trimestre ${r.period.quarter}` : ''} · Cumplimiento: {CUMPLIMIENTO[r.status] || 'Sin valorar'}
              </li>
            ))}
          </ul>
        </div>
      )}

      {panel === 'programar' && (
        <form onSubmit={programar} className="w-full bg-gray-50 rounded-lg p-3 flex flex-wrap items-end gap-3">
          <div>
            <label className="label" htmlFor={`auditoria-fecha-${oea._id}`}>Fecha de la auditoría</label>
            <input id={`auditoria-fecha-${oea._id}`} type="date" required className="input" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
          </div>
          <div>
            <label className="label" htmlFor={`auditoria-tipo-${oea._id}`}>Tipo</label>
            <select id={`auditoria-tipo-${oea._id}`} className="input" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
              {Object.entries(TIPOS).map(([valor, texto]) => <option key={valor} value={valor}>{texto}</option>)}
            </select>
          </div>
          <button type="submit" disabled={guardando} className="btn-primary text-sm">{guardando ? 'Guardando…' : 'Guardar auditoría'}</button>
        </form>
      )}
    </>
  )
}
