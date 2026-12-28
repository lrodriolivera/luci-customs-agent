import React from 'react'
import { useTranslation } from 'react-i18next'

const K = 'expeditions.warehouse'
const CAMPOS = [
  ['autorizacionNumero', 50, 'ESCWP02026000001'],
  ['depositoTitular', 17, 'ESB12345674'],
  ['depositoUbicacion', 10, '2801AAAAAA'],
  ['garantiaGRN', 24, '26ESAGL2800000054']
]

/**
 * Datos del depósito aduanero en España (régimen 71), que LUCI presenta como H2.
 *
 * @param {{ datos: object, ubicacion?: string, onDato: (campo: string, valor: string) => void }} props
 *   `ubicacion`: la de las mercancías, que se usa si no se indica la del depósito.
 */
export default function DepositoCampos({ datos = {}, ubicacion, onDato }) {
  const { t } = useTranslation()
  return (
    <fieldset className="sm:col-span-2 grid gap-3 sm:grid-cols-2 rounded-lg border border-gray-200 p-3">
      <legend className="px-1 text-sm font-medium">{t(`${K}.title`)}</legend>
      <p className="sm:col-span-2 text-xs text-gray-600">{t(`${K}.intro`)}</p>
      {CAMPOS.map(([campo, maximo, ejemplo]) => (
        <div key={campo}>
          <label className="label" htmlFor={`h2-${campo}`}>{t(`${K}.${campo}`)}</label>
          <input
            id={`h2-${campo}`} className="input uppercase" autoComplete="off" maxLength={maximo}
            placeholder={(campo === 'depositoUbicacion' && ubicacion) || ejemplo}
            aria-describedby={`h2-${campo}-ayuda`} value={datos[campo] || ''} onChange={(e) => onDato(campo, e.target.value)}
          />
          <p id={`h2-${campo}-ayuda`} className="mt-1 text-xs text-gray-500">{t(`${K}.${campo}Ayuda`)}</p>
        </div>
      ))}
    </fieldset>
  )
}
