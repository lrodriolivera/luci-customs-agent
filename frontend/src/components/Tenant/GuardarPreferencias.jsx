import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../../services/api'

/** Botón de guardar de las pestañas Marca, Valores por Defecto y Notificaciones. */
export default function GuardarPreferencias({ seccion, valores, canEdit, onSaved }) {
  const { t } = useTranslation()
  const [guardando, setGuardando] = useState(false)
  const [mensaje, setMensaje] = useState(null)

  const guardar = async () => {
    setGuardando(true)
    setMensaje(null)
    try {
      const res = await api.put('/api/tenant/preferences', { [seccion]: valores })
      onSaved(res.data.data)
      setMensaje({ ok: true, texto: t('settings.prefsSaved') })
    } catch (error) {
      setMensaje({ ok: false, texto: error.response?.data?.error || t('settings.prefsSaveError') })
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="border-t pt-4 space-y-3">
      <p className="text-sm text-amber-700">{t('settings.prefsNotAppliedYet')}</p>
      {canEdit && (
        <button
          type="button"
          onClick={guardar}
          disabled={guardando}
          className="px-4 py-2 bg-violet-600 text-white rounded-lg hover:bg-violet-700 disabled:opacity-50"
        >
          {t('settings.prefsSave')}
        </button>
      )}
      {mensaje && (
        <p role={mensaje.ok ? 'status' : 'alert'} className={`text-sm ${mensaje.ok ? 'text-green-700' : 'text-red-700'}`}>
          {mensaje.texto}
        </p>
      )}
    </div>
  )
}
