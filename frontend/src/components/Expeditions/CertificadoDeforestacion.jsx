import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

/** «20261230» -> «30/12/2026». */
const fechaLegible = (f) => String(f || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$3/$2/$1')
const limpiar = (numero) => numero.replace(/[\s-]/g, '').toUpperCase()

/**
 * Certificado de deforestación (Reglamento (UE) 2023/1115) de una partida: la
 * agente elige la situación de la mercancía y LUCI pone el código en la casilla
 * 44. Si hay varias declaraciones de diligencia debida se añaden una a una.
 *
 * @param {{
 *   exigencia: { desde?: string, vigente: boolean, cumplida: boolean, problemas: string[], avisos: string[],
 *     puestos: string[],
 *     certificados: { tipo: string, nombre: string, explicacion: string, numero?: string, numeroFijo?: string }[] },
 *   documentos?: { tipo: string, referencia?: string }[],
 *   onSave?: (documentos: object[]) => void,
 *   saving?: boolean
 * }} props
 */
export default function CertificadoDeforestacion({ exigencia, documentos = [], onSave, saving = false }) {
  const { t } = useTranslation()
  const [tipo, setTipo] = useState('')
  const [numero, setNumero] = useState('')
  const id = useId()
  const { certificados, vigente, cumplida, problemas, avisos } = exigencia
  const elegido = certificados.find((c) => c.tipo === tipo)
  const pideNumero = !!elegido?.numero && !elegido.numeroFijo
  const referencia = elegido?.numeroFijo || limpiar(numero)

  const anadir = () => {
    onSave([...documentos, { tipo, ...(elegido.numero ? { referencia } : {}) }])
    setTipo('')
    setNumero('')
  }

  const puestos = exigencia.puestos || []
  const quitar = (indice) => onSave(documentos.filter((_, i) => i !== indice))

  const falta = vigente && !cumplida
  const color = cumplida ? 'border-green-200 bg-green-50' : falta ? 'border-red-300 bg-red-50' : 'border-amber-200 bg-amber-50'

  return (
    <section className={`mt-3 rounded-lg border p-3 ${color}`} aria-labelledby={`${id}-titulo`}>
      <h4 id={`${id}-titulo`} className="text-sm font-semibold text-gray-900">{t('expeditions.deforestation.title')}</h4>
      <p role="status" className="mt-0.5 text-xs text-gray-700">
        {cumplida
          ? t('expeditions.deforestation.done')
          : t(vigente ? 'expeditions.deforestation.required' : 'expeditions.deforestation.upcoming', { fecha: fechaLegible(exigencia.desde) })}
      </p>
      {documentos.length > 0 && problemas.length > 0 && (
        <ul role="alert" className="mt-1 list-disc pl-4 text-xs text-red-700">{problemas.map((p) => <li key={p}>{p}</li>)}</ul>
      )}
      {avisos.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-amber-800">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>}

      {onSave && puestos.length > 0 && (
        <ul className="mt-1 space-y-1 text-xs text-gray-800">
          {documentos.map((d, i) => puestos.includes(d.tipo) && (
            <li key={`${d.tipo}-${d.referencia || ''}-${i}`} className="flex items-center gap-2">
              <span className="font-mono">{d.tipo}{d.referencia ? ` · ${d.referencia}` : ''}</span>
              <button type="button" onClick={() => quitar(i)} disabled={saving} className="text-red-700 underline hover:text-red-900">
                {t('expeditions.c44.remove', { tipo: d.tipo })}
              </button>
            </li>
          ))}
        </ul>
      )}
      {onSave && (
        <div className="mt-2 space-y-2">
          <label htmlFor={`${id}-tipo`} className="block text-xs font-medium text-gray-700">
            {t(cumplida ? 'expeditions.deforestation.addAnother' : 'expeditions.deforestation.choose')}
          </label>
          <select id={`${id}-tipo`} value={tipo} onChange={(e) => setTipo(e.target.value)} className="input w-full text-sm">
            <option value="">{t('expeditions.deforestation.placeholder')}</option>
            {certificados.map((c) => <option key={c.tipo} value={c.tipo}>{c.tipo} · {c.nombre}</option>)}
          </select>
          {elegido && (
            <>
              <p className="text-xs text-gray-700">{elegido.explicacion}</p>
              {elegido.numeroFijo && <p className="text-xs text-gray-700">{elegido.numero}</p>}
              {pideNumero && (
                <label className="block text-xs text-gray-700">
                  {elegido.numero}
                  <input value={numero} onChange={(e) => setNumero(e.target.value)} maxLength={70} className="input mt-0.5 w-full font-mono" />
                </label>
              )}
              <button type="button" onClick={anadir} disabled={saving || (pideNumero && !referencia)} className="btn-secondary text-sm">
                {t('expeditions.deforestation.add', { tipo })}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  )
}
