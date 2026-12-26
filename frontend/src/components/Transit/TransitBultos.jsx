import React from 'react'
import { useTranslation } from 'react-i18next'
import { PACKAGE_TYPES } from '../Expeditions/packageTypes'

/** Peso neto y bultos de una partida: la AEAT los exige en el CC015C. */
export default function TransitBultos({ item, numero, onChange }) {
  const { t } = useTranslation()
  const bultos = item.packages || {}
  const cambiar = (campo) => (e) => onChange({ packages: { ...bultos, [campo]: e.target.value } })
  const conocido = !bultos.packageType || PACKAGE_TYPES.some(p => p.code === bultos.packageType)
  const clase = 'border rounded-lg px-3 py-2 text-sm'

  return (
    <>
      <input
        type="number"
        required
        min="0.001"
        step="0.001"
        placeholder="Peso neto (kg)"
        aria-label={`Partida ${numero}: peso neto en kg`}
        value={item.netWeight || ''}
        onChange={(e) => onChange({ netWeight: Number(e.target.value) })}
        className={clase}
      />
      <input
        type="number"
        required
        min="0"
        step="1"
        placeholder="Número de bultos"
        aria-label={`Partida ${numero}: número de bultos`}
        value={bultos.count ?? ''}
        onChange={cambiar('count')}
        className={clase}
      />
      <select
        required
        aria-label={`Partida ${numero}: clase de bulto`}
        value={bultos.packageType || ''}
        onChange={cambiar('packageType')}
        className={clase}
      >
        <option value="">Clase de bulto</option>
        {PACKAGE_TYPES.map(p => <option key={p.code} value={p.code}>{p.code} - {t(p.labelKey)}</option>)}
        {!conocido && <option value={bultos.packageType}>{bultos.packageType}</option>}
      </select>
      <input
        type="text"
        required={bultos.packageType !== 'NE'}
        maxLength={512}
        placeholder="Marcas de los bultos (S/M si no llevan)"
        aria-label={`Partida ${numero}: marcas de los bultos`}
        value={bultos.marks || ''}
        onChange={cambiar('marks')}
        className={clase}
      />
    </>
  )
}
