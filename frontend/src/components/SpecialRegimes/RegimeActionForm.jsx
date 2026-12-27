import React, { useState } from 'react'

const euros = (n) => (n || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })

/**
 * Datos que hacen falta para autorizar (el número que concede la aduana) o para
 * activar (la garantía que cubre los derechos) un régimen especial.
 *
 * @param {{ accion: 'autorizar'|'activar', regime: object, guarantees: object[], onConfirm: (datos: object) => Promise<void>, onClose: () => void }} props
 */
export default function RegimeActionForm({ accion, regime, guarantees, onConfirm, onClose }) {
  const [valor, setValor] = useState('')
  const [enviando, setEnviando] = useState(false)
  const autorizar = accion === 'autorizar'
  const importe = regime.totals?.totalGuaranteed || 0
  const suficientes = guarantees.filter((g) => (g.availableAmount ?? 0) >= importe)

  const enviar = async (e) => {
    e.preventDefault()
    setEnviando(true)
    await onConfirm(autorizar ? { number: valor.trim() } : { guaranteeId: valor })
    setEnviando(false)
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={enviar} role="dialog" aria-modal="true" aria-labelledby="regimen-accion" className="bg-white rounded-lg p-6 w-full max-w-md space-y-4">
        <h2 id="regimen-accion" className="text-lg font-semibold">{autorizar ? 'Autorizar régimen' : 'Activar régimen'} {regime.reference}</h2>
        {autorizar ? (
          <div>
            <label className="label" htmlFor="regimen-numero">Número de autorización de la aduana</label>
            <input id="regimen-numero" className="input" required maxLength={35} value={valor} onChange={(e) => setValor(e.target.value)} />
          </div>
        ) : (
          <div>
            <label className="label" htmlFor="regimen-garantia">Garantía que cubre {euros(importe)}</label>
            <select id="regimen-garantia" className="input" required value={valor} onChange={(e) => setValor(e.target.value)}>
              <option value="">Elige una garantía</option>
              {suficientes.map((g) => <option key={g._id} value={g._id}>{g.grn || g.reference} · disponible {euros(g.availableAmount)}</option>)}
            </select>
            {suficientes.length === 0 && <p className="text-sm text-red-700 mt-1">No hay ninguna garantía activa con saldo suficiente. Dala de alta en Garantías.</p>}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn-primary" disabled={enviando || !valor.trim()}>{autorizar ? 'Guardar autorización' : 'Vincular y activar'}</button>
        </div>
      </form>
    </div>
  )
}
