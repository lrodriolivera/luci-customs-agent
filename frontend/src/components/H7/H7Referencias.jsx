import React, { useState } from 'react'
import toast from 'react-hot-toast'
import { h7API } from '../../services/api'

const inputClass = 'w-full rounded-md border border-gray-300 px-2 py-1 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500'

// Exentas de la autorización de despacho (guía H7 v3.23, R111).
const CEUTA_O_MELILLA = /^(ES)?(00)?5[56]/

/**
 * Referencias que se declaran en el H7 y que solo conoce la agencia: factura
 * (N380), documento previo del depósito temporal (G4) y, con IOSS o entre
 * particulares, la autorización de despacho (1018). Entre particulares no hay
 * factura. LUCI no las inventa: si faltan, lo dice y no presenta la declaración.
 */
export default function H7Referencias({ declaration, onSaved }) {
  const [valores, setValores] = useState({
    invoiceRef: declaration.invoiceRef || '',
    previo: declaration.documentoPrevio?.referencia || '',
    mandatoRef: declaration.mandatoRef || ''
  })
  const [guardando, setGuardando] = useState(false)
  const editable = declaration.status === 'draft' || declaration.status === 'rejected'
  const entreParticulares = declaration.operationType === 'C2C'
  const pideDespacho = Boolean(declaration.iossNumber) || (entreParticulares && !CEUTA_O_MELILLA.test(declaration.customsOffice || ''))
  const campos = [
    ...(entreParticulares ? [] : [{ clave: 'invoiceRef', nombre: 'Número de factura (N380)', actual: declaration.invoiceRef }]),
    { clave: 'previo', nombre: 'Documento previo G4 (depósito temporal)', actual: declaration.documentoPrevio?.referencia },
    ...(pideDespacho ? [{ clave: 'mandatoRef', nombre: 'Autorización de despacho (documento 1018)', actual: declaration.mandatoRef }] : [])
  ]
  const faltan = campos.filter((c) => !String(c.actual || '').trim())

  const guardar = async (e) => {
    e.preventDefault()
    setGuardando(true)
    const previo = valores.previo.trim()
    try {
      await h7API.update(declaration._id, {
        ...(entreParticulares ? {} : { invoiceRef: valores.invoiceRef.trim() }),
        documentoPrevio: { tipo: previo ? (declaration.documentoPrevio?.tipo || 'N337') : '', referencia: previo },
        ...(pideDespacho ? { mandatoRef: valores.mandatoRef.trim() } : {})
      })
      toast.success('Referencias guardadas')
      if (onSaved) onSaved()
    } catch (err) {
      toast.error(err.response?.data?.message || 'No se pudieron guardar las referencias')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <section className="bg-white rounded-xl border p-5 space-y-3" aria-labelledby="h7-referencias-title">
      <h3 id="h7-referencias-title" className="font-semibold text-gray-700">Referencias que se declaran</h3>
      {editable && faltan.length > 0 && (
        <p role="alert" className="text-sm rounded-lg border border-amber-200 bg-amber-50 text-amber-800 p-3">
          Falta por indicar: {faltan.map((c) => c.nombre).join('; ')}.
        </p>
      )}
      {editable ? (
        <form onSubmit={guardar} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {campos.map((c) => (
            <div key={c.clave}>
              <label htmlFor={`h7-ref-${c.clave}`} className="block text-xs font-medium text-gray-600 mb-1">{c.nombre}</label>
              <input id={`h7-ref-${c.clave}`} className={inputClass} maxLength={70} value={valores[c.clave]}
                onChange={(e) => setValores({ ...valores, [c.clave]: e.target.value })} />
            </div>
          ))}
          <div className="md:col-span-3">
            <button type="submit" disabled={guardando}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50">
              {guardando ? 'Guardando…' : 'Guardar referencias'}
            </button>
          </div>
        </form>
      ) : (
        <dl className="text-sm text-gray-700 space-y-1">
          {campos.map((c) => <div key={c.clave}><dt className="inline text-gray-500">{c.nombre}: </dt><dd className="inline">{c.actual || '-'}</dd></div>)}
        </dl>
      )}
    </section>
  )
}
