import React, { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { specialRegimesAPI } from '../../services/api'
import { REGIME_CONFIG, STATUS_CONFIG } from './SpecialRegimeManager'

const euros = (v) => (v || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
const fecha = (v) => (v ? new Date(v).toLocaleDateString('es-ES') : '-')

/** Detalle de un régimen especial: plazos, mercancías y de dónde sale cada importe. */
export default function SpecialRegimeDetail() {
  const { t } = useTranslation()
  const { id } = useParams()
  const [regime, setRegime] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let vigente = true
    setRegime(null)
    setError(null)
    specialRegimesAPI.get(id)
      .then((res) => vigente && setRegime(res.data?.data))
      .catch((e) => vigente && setError(e.response?.data?.error || t('specialRegimes.detail.loadError')))
    return () => { vigente = false }
  }, [id])

  const volver = <Link to="/special-regimes" className="text-sm text-blue-600 hover:text-blue-700">{t('specialRegimes.detail.back')}</Link>
  if (error) return <div className="space-y-4">{volver}<p role="alert" className="text-red-700">{error}</p></div>
  if (!regime) return <p className="text-gray-500">{t('specialRegimes.detail.loading')}</p>

  const datos = [
    [t('specialRegimes.regimeType'), `${regime.regimeCode} - ${REGIME_CONFIG[regime.regimeCode]?.name || ''}`],
    [t('specialRegimes.detail.status'), STATUS_CONFIG[regime.status]?.label || regime.status],
    [t('specialRegimes.declarantName'), regime.declarant?.name || '-'],
    [t('specialRegimes.declarantEori'), regime.declarant?.eori || '-'],
    [t('specialRegimes.entryCustoms'), regime.entryCustomsOffice?.code || '-'],
    [t('specialRegimes.detail.authorization'), regime.authorization?.number || '-'],
    [t('specialRegimes.detail.start'), fecha(regime.startDate)],
    [t('specialRegimes.detail.deadline'), fecha(regime.deadlineDate)]
  ]
  const totales = [
    [t('specialRegimes.detail.customsValue'), regime.totals?.customsValue],
    [t('specialRegimes.detail.duty'), regime.totals?.suspendedDuties],
    [t('specialRegimes.detail.vat'), regime.totals?.suspendedVAT],
    [t('specialRegimes.totalWithVat'), regime.totals?.totalGuaranteed]
  ]

  return (
    <div className="space-y-6">
      {volver}
      <h1 className="text-2xl font-bold text-gray-900">{regime.reference}</h1>

      <dl className="bg-white rounded-lg border p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
        {datos.map(([nombre, valor]) => (
          <div key={nombre}><dt className="text-gray-500">{nombre}</dt><dd className="font-medium">{valor}</dd></div>
        ))}
      </dl>

      <section className="bg-white rounded-lg border overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-500">
            <tr>
              <th className="px-4 py-3">{t('specialRegimes.detail.goods')}</th>
              <th className="px-4 py-3">TARIC</th>
              <th className="px-4 py-3">{t('specialRegimes.detail.customsValue')}</th>
              <th className="px-4 py-3">{t('specialRegimes.detail.duty')}</th>
              <th className="px-4 py-3">{t('specialRegimes.detail.vat')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {regime.goods?.map((g, i) => {
              const d = g.suspendedDuties || {}
              return (
                <tr key={g._id || i}>
                  <td className="px-4 py-3">{g.description}</td>
                  <td className="px-4 py-3 font-mono">{g.taricCode}</td>
                  <td className="px-4 py-3">{euros(g.customsValue)}</td>
                  {d.pending ? (
                    <td className="px-4 py-3 text-amber-800" colSpan={2}>{d.note}</td>
                  ) : (
                    <>
                      <td className="px-4 py-3">{euros(d.tariff)}{typeof d.tariffRate === 'number' && ` (${d.tariffRate.toLocaleString('es-ES')} %)`}</td>
                      <td className="px-4 py-3">{euros(d.vat)}{typeof d.vatRate === 'number' && ` (${d.vatRate} %)`}</td>
                    </>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      <dl className="bg-white rounded-lg border p-4 grid grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
        {totales.map(([nombre, valor]) => (
          <div key={nombre}><dt className="text-gray-500">{nombre}</dt><dd className="text-lg font-semibold">{euros(valor)}</dd></div>
        ))}
      </dl>
    </div>
  )
}
