import React from 'react'
import { useTranslation } from 'react-i18next'

const TIPO = 'technical_sheet'

/** Recuerda la ficha técnica en los productos que la aconsejan, mientras no esté subida (tarjeta ce18d3). */
export default function FichaTecnicaRecomendada({ expedition }) {
  const { t } = useTranslation()
  const aconsejada = (expedition?.documentChecklist || []).some((d) => d.documentType === TIPO && !d.received)
  const subida = (expedition?.documents || []).some((d) => d.type === TIPO)
  if (!aconsejada || subida) return null
  return (
    <p role="note" className="my-3 p-3 text-sm bg-amber-50 border border-amber-200 rounded-lg text-amber-900">
      {t('expeditions.technicalSheetRecommended')}
    </p>
  )
}
