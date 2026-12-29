import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

// A partir de aqui se ofrece un buscador: hay productos con casi doscientos fabricantes.
const OPCIONES_SIN_BUSCADOR = 12

const sinTildes = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const etiqueta = (o) => [o.codigo, o.descripcion, o.derecho].filter(Boolean).join(' · ')

function Familia({ familia, onElegir, saving }) {
  const { t } = useTranslation()
  const id = useId()
  const [busqueda, setBusqueda] = useState('')
  const { opciones, elegido, obligatorio, clave } = familia
  const palabras = sinTildes(busqueda).split(/\s+/).filter(Boolean)
  const coinciden = opciones.filter((o) => palabras.every((p) => sinTildes(`${o.codigo} ${o.descripcion}`).includes(p)))
  // La elegida no desaparece de la lista al buscar otra.
  const visibles = opciones.filter((o) => coinciden.includes(o) || o.codigo === elegido)

  return (
    <div className="mt-2">
      <label htmlFor={`${id}-codigo`} className="block text-xs font-medium text-gray-700">{t(`expeditions.additionalCode.familia.${clave}`)}</label>
      {opciones.length > OPCIONES_SIN_BUSCADOR && (
        <>
          <input
            type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} className="input mt-0.5 w-full text-sm"
            aria-label={`${t('expeditions.additionalCode.search')}: ${t(`expeditions.additionalCode.familia.${clave}`)}`}
            placeholder={t('expeditions.additionalCode.search')}
          />
          {busqueda && (
            <p role="status" className="mt-0.5 text-xs text-gray-600">
              {coinciden.length > 0
                ? t('expeditions.additionalCode.results', { visibles: coinciden.length, total: opciones.length })
                : t('expeditions.additionalCode.none')}
            </p>
          )}
        </>
      )}
      <select id={`${id}-codigo`} value={elegido || ''} onChange={(e) => onElegir(e.target.value)} disabled={saving} className="input mt-0.5 w-full text-sm">
        <option value="">{t(obligatorio ? 'expeditions.additionalCode.required' : 'expeditions.additionalCode.placeholder')}</option>
        {visibles.map((o) => <option key={o.codigo} value={o.codigo}>{etiqueta(o)}</option>)}
      </select>
    </div>
  )
}

/**
 * Códigos adicionales TARIC de una partida (casilla 33): el fabricante en las
 * mercancías con antidumping o antisubvención, el código del que depende el
 * arancel y los de control. También dice qué derecho se liquida y qué falta.
 *
 * @param {{
 *   estado: { elegidos: string[], problemas: string[], avisos: string[], pideBiodiesel: boolean, contenidoBiodiesel: number|null,
 *     familias: { clave: string, obligatorio: boolean, elegido: string|null, opciones: { codigo: string, descripcion: string, derecho: string }[] }[] },
 *   onSave: (eleccion: { codigos: string[], contenidoBiodiesel: number|null }) => void,
 *   saving?: boolean
 * }} props
 */
export default function CodigoAdicionalPartida({ estado, onSave, saving = false }) {
  const { t } = useTranslation()
  const id = useId()
  const { familias, problemas, avisos, pideBiodiesel, contenidoBiodiesel } = estado
  // Solo los que siguen en la lista: uno que ya no corresponde se quita al volver a elegir.
  const codigosCon = (clave, codigo) => [...new Set(familias.map((f) => (f.clave === clave ? codigo : f.elegido)).filter(Boolean))]

  const guardarBiodiesel = (texto) => {
    const valor = texto.trim() === '' ? null : Number(texto.replace(',', '.'))
    if (valor === contenidoBiodiesel || Number.isNaN(valor)) return
    onSave({ codigos: codigosCon(), contenidoBiodiesel: valor })
  }

  const color = problemas.length > 0 ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-gray-50'
  return (
    <section className={`mt-3 rounded-lg border p-3 ${color}`} aria-labelledby={`${id}-titulo`}>
      <h4 id={`${id}-titulo`} className="text-sm font-semibold text-gray-900">{t('expeditions.additionalCode.title')}</h4>
      {problemas.length > 0 && <ul role="alert" className="mt-1 list-disc pl-4 text-xs text-red-700">{problemas.map((p) => <li key={p}>{p}</li>)}</ul>}
      {avisos.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-amber-800">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
      {familias.map((f) => (
        <Familia key={f.clave} familia={f} saving={saving} onElegir={(codigo) => onSave({ codigos: codigosCon(f.clave, codigo), contenidoBiodiesel })} />
      ))}
      {pideBiodiesel && (
        <div className="mt-2">
          <label htmlFor={`${id}-bio`} className="block text-xs font-medium text-gray-700">{t('expeditions.additionalCode.biodiesel')}</label>
          <input
            id={`${id}-bio`} type="text" inputMode="decimal" key={contenidoBiodiesel ?? ''} defaultValue={contenidoBiodiesel ?? ''} disabled={saving}
            onBlur={(e) => guardarBiodiesel(e.target.value)} className="input mt-0.5 w-32 text-sm"
          />
        </div>
      )}
    </section>
  )
}
