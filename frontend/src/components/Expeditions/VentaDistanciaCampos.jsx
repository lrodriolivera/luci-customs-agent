import React from 'react'
import { useTranslation } from 'react-i18next'

const K = 'expeditions.distanceSale'
const CODIGOS = ['F48', 'F53']
const CAMPOS = [
  ['idComercial', { maxLength: 70 }], ['refFabricante', { maxLength: 70 }],
  ['gtin', { maxLength: 18, inputMode: 'numeric' }], ['valorIntrinseco', { maxLength: 9, inputMode: 'decimal' }]
]

/** Si el régimen adicional es de ventas a distancia de hasta 150 EUR. */
export const conVentaADistancia = (adicional) => CODIGOS.includes(String(adicional || '').toUpperCase())

/**
 * Datos de las ventas a distancia (F48 y F53): número IOSS del vendedor e
 * identificadores del producto de cada partida.
 *
 * @param {{ adicional: string, datos: object, partidas: Array<{ id: string, numero: number, descripcion: string }>, porPartida: object,
 *   onDato: (campo: string, valor: string) => void, onPartida: (id: string, campo: string, valor: string) => void }} props
 */
export default function VentaDistanciaCampos({ adicional, datos = {}, partidas = [], porPartida = {}, onDato, onPartida }) {
  const { t } = useTranslation()
  return (
    <fieldset className="sm:col-span-2 grid gap-3 rounded-lg border border-gray-200 p-3">
      <legend className="px-1 text-sm font-medium">{t(`${K}.title`)}</legend>
      <p className="text-xs text-gray-600">{t(`${K}.help`)}</p>
      {adicional === 'F48' && (
        <div>
          <label className="label" htmlFor="h1-ioss">{t(`${K}.ioss`)}</label>
          <input
            id="h1-ioss" className="input uppercase" maxLength={12} placeholder="IM1234567890" autoComplete="off"
            value={datos.ioss || ''} onChange={(e) => onDato('ioss', e.target.value)}
          />
        </div>
      )}
      {partidas.map((p) => (
        <fieldset key={p.id} className="grid gap-3 border-t border-gray-100 pt-2 sm:grid-cols-2">
          <legend className="text-sm text-gray-700">{t(`${K}.item`, { numero: p.numero, descripcion: p.descripcion })}</legend>
          {CAMPOS.map(([campo, resto]) => (
            <div key={campo}>
              <label className="label" htmlFor={`h1-${campo}-${p.id}`}>{t(`${K}.${campo}`)}</label>
              <input
                id={`h1-${campo}-${p.id}`} className="input" autoComplete="off" value={porPartida[p.id]?.[campo] || ''}
                onChange={(e) => onPartida(p.id, campo, e.target.value)} {...resto}
              />
            </div>
          ))}
        </fieldset>
      ))}
    </fieldset>
  )
}
