import { useId } from 'react'
import { useTranslation } from 'react-i18next'

const FUERA = 'fuera'
const claveDe = (c) => `${c.numeroOrden}|${c.medida}`
const cantidad = (n) => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 0 })

/**
 * Contingente arancelario de una partida: la agente elige el número de orden o
 * confirma que declara fuera de él. También dice lo que falta para presentar
 * (certificado de exportación, país de fusión del acero…).
 *
 * @param {{
 *   estado: { obligatorio: boolean, puedeQuedarFuera: boolean, problemas: string[], avisos: string[],
 *     eleccion: { numeroOrden: string|null, medida: string|null, fueraDeContingente: boolean }|null,
 *     candidatos: { numeroOrden: string, medida: string, derecho: string, preferencia: string, origenNombre?: string,
 *       saldo: { disponible: number|null, unidad: string|null, agotado: string|null, consultado?: string }|null }[] },
 *   onSave: (eleccion: object) => void,
 *   saving?: boolean
 * }} props
 */
export default function ContingentePartida({ estado, onSave, saving = false }) {
  const { t } = useTranslation()
  const id = useId()
  const { candidatos, eleccion, problemas, avisos, obligatorio, puedeQuedarFuera } = estado
  const elegido = candidatos.find((c) => c.numeroOrden === eleccion?.numeroOrden && c.medida === eleccion?.medida)
  const valor = elegido ? claveDe(elegido) : eleccion?.fueraDeContingente ? FUERA : ''

  const elegir = (clave) => {
    if (clave === FUERA) return onSave({ fueraDeContingente: true })
    const c = candidatos.find((x) => claveDe(x) === clave)
    return onSave(c ? { numeroOrden: c.numeroOrden, medida: c.medida } : {})
  }

  const saldo = elegido?.saldo
  const color = problemas.length > 0 ? 'border-red-300 bg-red-50' : elegido ? 'border-green-200 bg-green-50' : 'border-gray-200 bg-gray-50'

  return (
    <section className={`mt-3 rounded-lg border p-3 ${color}`} aria-labelledby={`${id}-titulo`}>
      <h4 id={`${id}-titulo`} className="text-sm font-semibold text-gray-900">{t('expeditions.quota.title')}</h4>
      {problemas.length > 0 && <ul role="alert" className="mt-1 list-disc pl-4 text-xs text-red-700">{problemas.map((p) => <li key={p}>{p}</li>)}</ul>}
      {avisos.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-amber-800">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
      {candidatos.length > 0 && (
        <>
          <label htmlFor={`${id}-orden`} className="mt-2 block text-xs font-medium text-gray-700">{t('expeditions.quota.choose')}</label>
          <select id={`${id}-orden`} value={valor} onChange={(e) => elegir(e.target.value)} disabled={saving} className="input mt-0.5 w-full text-sm">
            <option value="">{t(obligatorio ? 'expeditions.quota.placeholderRequired' : 'expeditions.quota.placeholder')}</option>
            {candidatos.map((c) => (
              <option key={claveDe(c)} value={claveDe(c)}>
                {t('expeditions.quota.option', { orden: c.numeroOrden, derecho: c.derecho, preferencia: c.preferencia, origen: c.origenNombre || '' })}
              </option>
            ))}
            {puedeQuedarFuera && <option value={FUERA}>{t('expeditions.quota.outside')}</option>}
          </select>
        </>
      )}
      {saldo && saldo.disponible !== null && (
        <p className="mt-1 text-xs text-gray-700">
          {t('expeditions.quota.balance', {
            cantidad: cantidad(saldo.disponible), unidad: saldo.unidad || '',
            fecha: saldo.consultado ? new Date(saldo.consultado).toLocaleDateString('es-ES') : '—'
          })}
        </p>
      )}
    </section>
  )
}
