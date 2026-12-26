import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PaintBrushIcon } from '@heroicons/react/24/outline'

const TIPOS = ['image/png', 'image/jpeg', 'image/webp']
const MAX_BYTES = 300 * 1024

/** Logotipo de la empresa: abre el selector de ficheros y enseña la imagen elegida. */
export default function SelectorLogo({ logo, canEdit, onChange }) {
  const { t } = useTranslation()
  const input = useRef(null)
  const [error, setError] = useState(null)

  const elegir = (e) => {
    const fichero = e.target.files?.[0]
    e.target.value = ''
    if (!fichero) return
    if (!TIPOS.includes(fichero.type) || fichero.size > MAX_BYTES) {
      setError(t('settings.logoInvalid'))
      return
    }
    setError(null)
    const lector = new FileReader()
    lector.onload = () => onChange(lector.result)
    lector.onerror = () => setError(t('settings.logoInvalid'))
    lector.readAsDataURL(fichero)
  }

  return (
    <div className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center">
      {logo
        ? <img src={logo} alt={t('settings.companyLogo')} className="h-16 mx-auto object-contain" />
        : <PaintBrushIcon className="h-12 w-12 mx-auto text-gray-400" />}
      <p className="mt-2 text-sm text-gray-500">{t('settings.logoFormats')}</p>
      <input
        ref={input}
        type="file"
        className="hidden"
        accept={TIPOS.join(',')}
        aria-label={t('settings.companyLogo')}
        onChange={elegir}
      />
      {canEdit && (
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="mt-4 px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200"
        >
          {t('settings.selectFile')}
        </button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  )
}
