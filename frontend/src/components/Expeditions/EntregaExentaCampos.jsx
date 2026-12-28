import React from 'react'
import { useTranslation } from 'react-i18next'

const REGIMENES = ['42', '63']

/** Si el régimen (cuatro cifras) es el de entrega exenta de IVA a otro Estado miembro. */
export const conEntregaExenta = (procedure) => REGIMENES.includes(String(procedure || '').slice(0, 2))

/** Nombre del país en el idioma de la pantalla; el código si el navegador no lo conoce. */
function nombreDePais(codigo, idioma) {
  // El valenciano no tiene código propio en el navegador: se usa el catalán.
  try { return new Intl.DisplayNames([idioma === 'va' ? 'ca' : idioma || 'es'], { type: 'region' }).of(codigo) } catch { return codigo }
}

/**
 * Datos de los regímenes 42 y 63: país de destino y números de IVA del
 * importador (FR1) o su representante fiscal (FR3) y del cliente (FR2), que
 * puede ser distinto en cada partida.
 *
 * @param {{ datos: object, clientes: object, partidas: Array<{ id: string, numero: number, descripcion: string }>,
 *   estados: string[], regiones: Object<string, Object<string, string>>, onDato: (campo: string, valor: string) => void, onCliente: (id: string, valor: string) => void }} props
 */
export default function EntregaExentaCampos({ datos = {}, clientes = {}, partidas = [], estados = [], regiones = {}, onDato, onCliente }) {
  const { t, i18n } = useTranslation()
  const regionesDelPais = regiones[datos.paisDestino]
  const iva = (campo, ejemplo) => (
    <div>
      <label className="label" htmlFor={`h1-${campo}`}>{t(`expeditions.exemptSupply.${campo}`)}</label>
      <input
        id={`h1-${campo}`} className="input uppercase" maxLength={20} placeholder={ejemplo} autoComplete="off"
        value={datos[campo] || ''} onChange={(e) => onDato(campo, e.target.value)}
      />
    </div>
  )
  return (
    <fieldset className="sm:col-span-2 grid gap-3 sm:grid-cols-2 rounded-lg border border-gray-200 p-3">
      <legend className="px-1 text-sm font-medium">{t('expeditions.exemptSupply.title')}</legend>
      <p className="sm:col-span-2 text-xs text-gray-600">{t('expeditions.exemptSupply.help')}</p>
      {iva('ivaImportador', 'ESB12345674')}
      {iva('ivaRepresentanteFiscal', 'ESB12345674')}
      <div>
        <label className="label" htmlFor="h1-paisDestino">{t('expeditions.exemptSupply.paisDestino')}</label>
        <select id="h1-paisDestino" className="input" value={datos.paisDestino || ''} onChange={(e) => { onDato('paisDestino', e.target.value); onDato('regionDestino', '') }}>
          <option value="">{t('expeditions.exemptSupply.choose')}</option>
          {estados.map((codigo) => <option key={codigo} value={codigo}>{`${codigo} – ${nombreDePais(codigo, i18n?.language)}`}</option>)}
        </select>
      </div>
      {regionesDelPais && (
        <div>
          <label className="label" htmlFor="h1-regionDestino">{t('expeditions.exemptSupply.regionDestino')}</label>
          <select id="h1-regionDestino" className="input" value={datos.regionDestino || ''} onChange={(e) => onDato('regionDestino', e.target.value)}>
            <option value="">{t('expeditions.exemptSupply.chooseRegion')}</option>
            {Object.entries(regionesDelPais).sort((a, b) => a[1].localeCompare(b[1])).map(([codigo, nombre]) => <option key={codigo} value={codigo}>{`${codigo} – ${nombre}`}</option>)}
          </select>
        </div>
      )}
      {iva('ivaCliente', 'FR12345678901')}
      {partidas.length > 1 && (
        <details className="sm:col-span-2">
          <summary className="cursor-pointer text-sm font-medium">{t('expeditions.exemptSupply.perItem')}</summary>
          <p className="mt-1 text-xs text-gray-500">{t('expeditions.exemptSupply.perItemHelp')}</p>
          <div className="mt-2 grid gap-2">
            {partidas.map((p) => (
              <div key={p.id}>
                <label className="label" htmlFor={`h1-iva-${p.id}`}>{t('expeditions.exemptSupply.item', { numero: p.numero, descripcion: p.descripcion })}</label>
                <input
                  id={`h1-iva-${p.id}`} className="input uppercase" maxLength={20} placeholder={datos.ivaCliente || ''} autoComplete="off"
                  value={clientes[p.id] || ''} onChange={(e) => onCliente(p.id, e.target.value)}
                />
              </div>
            ))}
          </div>
        </details>
      )}
    </fieldset>
  )
}
