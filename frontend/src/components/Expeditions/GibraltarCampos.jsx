import React from 'react'
import { useTranslation } from 'react-i18next'

const K = 'expeditions.gibraltar'
const RETORNOS = ['10', '21', '22', '23']

/** Sentido del acuerdo de Gibraltar: «hacia» por el adicional, «desde» por el país del exportador, o null. */
export function sentidoGibraltar(gibraltar, adicional, expedidoEnGibraltar) {
  if (!gibraltar) return null
  if (gibraltar.hacia.includes(String(adicional || '').toUpperCase())) return 'hacia'
  return expedidoEnGibraltar ? 'desde' : null
}

function Campo({ id, etiqueta, ayuda, children }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{etiqueta}</label>
      {children}
      {ayuda && <p className="mt-1 text-xs text-gray-500">{ayuda}</p>}
    </div>
  )
}

function Hacia({ gibraltar, adicional, procedure, datos, onDato }) {
  const { t } = useTranslation()
  const esDeposito = ['5GA', '5GD'].includes(adicional)
  const enGibraltar = Boolean(datos.ubicacionGibraltar)
  const entradaDirecta = enGibraltar && procedure.endsWith('00')
  const entrada = (campo, resto) => (
    <input id={`h1-${campo}`} className="input" autoComplete="off" value={datos[campo] || ''} onChange={(e) => onDato(campo, e.target.value)} {...resto} />
  )
  return (
    <>
      <Campo id="h1-ubicacionGibraltar" etiqueta={t(`${K}.ubicacionGibraltar`)} ayuda={t(`${K}.ubicacionAyuda`)}>
        <select id="h1-ubicacionGibraltar" className="input" value={datos.ubicacionGibraltar || ''} onChange={(e) => onDato('ubicacionGibraltar', e.target.value)}>
          <option value="">{t(`${K}.porTierra`)}</option>
          {gibraltar.aduanas.filter((a) => a.hacia).map((a) => (
            <optgroup key={a.codigo} label={`${a.codigo} – ${a.nombre}`}>
              {gibraltar.ubicaciones.filter((u) => u.codigo.startsWith(a.codigo.slice(4))).map((u) => <option key={u.codigo} value={u.codigo}>{u.nombre} ({u.codigo})</option>)}
            </optgroup>
          ))}
        </select>
      </Campo>
      {entradaDirecta && <Campo id="h1-fechaEntradaGibraltar" etiqueta={t(`${K}.fechaEntradaGibraltar`)}>{entrada('fechaEntradaGibraltar', { type: 'date' })}</Campo>}
      {entradaDirecta && !esDeposito && adicional !== '5GI' && (
        <Campo id="h1-motivoGibraltar" etiqueta={t(`${K}.motivoGibraltar`)}>{entrada('motivoGibraltar', { maxLength: 70 })}</Campo>
      )}
      {adicional === '5GD' && (
        <>
          <Campo id="h1-depositoTipo" etiqueta={t(`${K}.depositoTipo`)}>
            <select id="h1-depositoTipo" className="input" value={datos.depositoTipo || ''} onChange={(e) => onDato('depositoTipo', e.target.value)}>
              <option value="">{t(`${K}.elige`)}</option>
              {gibraltar.depositos.map((c) => <option key={c} value={c}>{c} – {t(`${K}.depositos.${c}`)}</option>)}
            </select>
          </Campo>
          <Campo id="h1-autorizacionNumero" etiqueta={t(`${K}.depositoNumero`)}>{entrada('autorizacionNumero', { maxLength: 50 })}</Campo>
        </>
      )}
      {esDeposito && <Campo id="h1-garantiaGRN" etiqueta={t(`${K}.garantia`)} ayuda={t(`${K}.garantiaAyuda`)}>{entrada('garantiaGRN', { maxLength: 24 })}</Campo>}
    </>
  )
}

function Desde({ gibraltar, procedure, datos, onDato }) {
  const { t } = useTranslation()
  return (
    <>
      {RETORNOS.includes(procedure.slice(2, 4)) && (
        <Campo id="h1-documentoGibraltar" etiqueta={t(`${K}.documentoGibraltar`)}>
          <select id="h1-documentoGibraltar" className="input" value={datos.documentoGibraltar || ''} onChange={(e) => onDato('documentoGibraltar', e.target.value)}>
            <option value="">{t(`${K}.elige`)}</option>
            {gibraltar.documentosDeRetorno.map((c) => <option key={c} value={c}>{c} – {t(`${K}.retornos.${c}`)}</option>)}
          </select>
        </Campo>
      )}
      <Campo id="h1-mrnGibraltar" etiqueta={t(`${K}.mrnGibraltar`)} ayuda={t(`${K}.mrnAyuda`)}>
        <input id="h1-mrnGibraltar" className="input uppercase" maxLength={23} autoComplete="off" value={datos.mrnGibraltar || ''} onChange={(e) => onDato('mrnGibraltar', e.target.value)} />
      </Campo>
    </>
  )
}

/**
 * Datos del acuerdo de Gibraltar en el H1.
 *
 * @param {{ sentido: 'hacia'|'desde', gibraltar: object, adicional: string, procedure: string, datos: object, onDato: (campo: string, valor: string) => void }} props
 */
export default function GibraltarCampos({ sentido, gibraltar, adicional, procedure = '', datos = {}, onDato }) {
  const { t } = useTranslation()
  const aduanas = gibraltar.aduanas.filter((a) => a[sentido]).map((a) => `${a.codigo} (${a.nombre})`).join(', ')
  const Campos = sentido === 'hacia' ? Hacia : Desde
  return (
    <fieldset className="sm:col-span-2 grid gap-3 sm:grid-cols-2 rounded-lg border border-gray-200 p-3">
      <legend className="px-1 text-sm font-medium">{t(`${K}.${sentido}`)}</legend>
      <p className="sm:col-span-2 text-xs text-gray-600">{t(`${K}.${sentido}Ayuda`, { aduanas })}</p>
      <Campos gibraltar={gibraltar} adicional={String(adicional || '').toUpperCase()} procedure={procedure} datos={datos} onDato={onDato} />
    </fieldset>
  )
}
