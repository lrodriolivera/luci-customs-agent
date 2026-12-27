import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import { declarationsAPI } from '../../services/api'
import { yaPresentada } from '../../utils/declaracionPresentada'

// El servidor exige un motivo de al menos cinco caracteres.
const MOTIVO_MINIMO = 5

/**
 * «Marcar como anulada por la aduana»: una declaración activada no se anula por
 * servicio web, la anula la aduana a petición de la agencia. Aquí se registra
 * esa anulación (no se envía nada) para poder generar otra declaración.
 *
 * @param {{ expedition: object, onMarcada?: () => void }} props
 */
export default function AnuladaPorLaAduana({ expedition, onMarcada }) {
  const { t } = useTranslation()
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [confirmado, setConfirmado] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const decl = expedition?.declaration || {}

  if (decl.cancelledAt && decl.mrn) {
    return (
      <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        {t('expeditions.customsCancel.done', { mrn: decl.mrn, date: new Date(decl.cancelledAt).toLocaleDateString('es-ES') })}
      </p>
    )
  }
  // Una predeclaración sin activar se anula de verdad ante la AEAT.
  const sinActivar = decl.predeclaracion && !decl.predeclaracion.activadaEn && decl.predeclaracion.modo === 'Operador'
  if (!yaPresentada(expedition) || sinActivar) return null

  const cerrar = () => { setAbierto(false); setMotivo(''); setConfirmado(false); setError(null) }
  const enviar = async (e) => {
    e.preventDefault()
    setEnviando(true)
    setError(null)
    try {
      await declarationsAPI.markCancelledByCustoms(expedition._id, motivo.trim())
      toast.success(t('expeditions.customsCancel.success'))
      cerrar()
      onMarcada?.()
    } catch (err) {
      setError(err.response?.data?.error || t('expeditions.customsCancel.error'))
    } finally {
      setEnviando(false)
    }
  }

  if (!abierto) {
    return (
      <button type="button" className="btn-secondary mt-3 text-sm text-red-700" onClick={() => setAbierto(true)}>
        {t('expeditions.customsCancel.button')}
      </button>
    )
  }
  return (
    <form role="dialog" aria-label={t('expeditions.customsCancel.button')} onSubmit={enviar} className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
      <p className="text-red-900">{t('expeditions.customsCancel.explanation', { mrn: decl.mrn || '—' })}</p>
      <label className="label mt-2" htmlFor="motivo-anulacion-aduana">{t('expeditions.customsCancel.reason')}</label>
      <textarea id="motivo-anulacion-aduana" className="input" rows={2} maxLength={512} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      <label className="mt-2 flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} />
        <span>{t('expeditions.customsCancel.confirm')}</span>
      </label>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" className="btn-secondary" disabled={enviando} onClick={cerrar}>{t('common.cancel')}</button>
        <button type="submit" className="btn-danger" disabled={enviando || !confirmado || motivo.trim().length < MOTIVO_MINIMO}>
          {t('expeditions.customsCancel.submit')}
        </button>
      </div>
    </form>
  )
}
