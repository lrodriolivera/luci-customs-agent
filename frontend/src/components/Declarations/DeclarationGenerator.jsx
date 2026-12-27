import React, { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { expeditionsAPI, declarationsAPI, knowledgeAPI } from '../../services/api'
import toast from 'react-hot-toast'
import RevisionIA from './RevisionIA'
import { mensajeErrorGeneracion } from '../../utils/errorGeneracion'
import {
  DocumentTextIcon,
  ArrowDownTrayIcon,
  PaperAirplaneIcon,
  InformationCircleIcon,
  CheckCircleIcon
} from '@heroicons/react/24/outline'

const MAX_EXPEDIENTES = 50
const ESPERA_BUSQUEDA_MS = 300
const TIPO_OPERACION = { H1: 'import', AES: 'export' }

export default function DeclarationGenerator() {
  const { t } = useTranslation()
  const [expeditions, setExpeditions] = useState([])
  const [totalExpeditions, setTotalExpeditions] = useState(0)
  const [busqueda, setBusqueda] = useState('')
  const [selectedExpedition, setSelectedExpedition] = useState(null)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [aeatResult, setAeatResult] = useState(null)
  const [declarationType, setDeclarationType] = useState('H1')

  // Multi-country: read from dashboard country selector
  const [customsCountry, setCustomsCountry] = useState(
    localStorage.getItem('activeCustomsCountry') || 'ES'
  )
  const [options, setOptions] = useState({
    regime: (localStorage.getItem('activeCustomsCountry') || 'ES') === 'NL' ? '4000' : '40',
    additionalProcedure: '000',
    preference: '100'
  })
  const [regimeInfo, setRegimeInfo] = useState(null)
  const [generada, setGenerada] = useState(null)
  // Solo se enseña con el expediente del que salio: al elegir otro, su revision se hacia sobre el que no era.
  const generatedDeclaration = generada && generada.expedicion === selectedExpedition?._id ? generada.datos : null
  // Confirmación de envío a AEAT/DMS con modal propio en vez de confirm() nativo
  // (el nativo bloquea la automatización del navegador y es UX pobre).
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false)

  // Busca en el servidor y solo del tipo que toca: antes se cargaban los 20
  // ultimos de importacion y exportacion juntos, y uno anterior no se podia elegir.
  useEffect(() => {
    let vigente = true
    const texto = busqueda.trim()

    const fetchExpeditions = async () => {
      try {
        const response = await expeditionsAPI.list({
          operationType: TIPO_OPERACION[declarationType],
          limit: MAX_EXPEDIENTES,
          ...(texto ? { search: texto } : {})
        })
        if (!vigente) return
        const datos = response.data.data || response.data
        const lista = datos.expeditions || []
        setExpeditions(lista)
        setTotalExpeditions(datos.pagination?.total ?? lista.length)
      } catch (error) {
        if (!vigente) return
        console.error('Error fetching expeditions:', error)
        toast.error(t('expeditions.loadError'))
      } finally {
        if (vigente) setLoading(false)
      }
    }

    const espera = setTimeout(fetchExpeditions, texto ? ESPERA_BUSQUEDA_MS : 0)
    return () => {
      vigente = false
      clearTimeout(espera)
    }
  }, [declarationType, busqueda])

  // Un expediente de importacion elegido no vale para una AES, ni al reves.
  const cambiarTipo = (tipo) => {
    if (tipo === declarationType) return
    setDeclarationType(tipo)
    setSelectedExpedition(null)
    setGenerada(null)
    setAeatResult(null)
  }

  const elegirExpediente = (exp) => {
    if (exp._id !== selectedExpedition?._id) setAeatResult(null)
    setSelectedExpedition(exp)
  }

  useEffect(() => {
    const fetchRegimeInfo = async () => {
      if (options.regime) {
        try {
          const response = await knowledgeAPI.regimeInfo(options.regime)
          setRegimeInfo(response.data)
        } catch (error) {
          console.error('Error fetching regime info:', error)
        }
      }
    }

    fetchRegimeInfo()
  }, [options.regime])

  const handleGenerate = async () => {
    if (!selectedExpedition) {
      toast.error(t('declarations.selectExpeditionError'))
      return
    }

    setGenerating(true)
    setGenerada(null)

    try {
      // generate-direct usa el modo "expediente existente" cuando recibe
      // expeditionId (string). Se enviaba el objeto 'expedition' completo sin
      // expeditionId, asi que el backend entraba en el modo "formulario directo",
      // intentaba crear un Expedition nuevo sin client.nif/companyName y fallaba
      // con 500 (Expedition validation failed). Enviamos el id y camelCase.
      const response = declarationType === 'H1'
        ? await declarationsAPI.generateH1({
            expeditionId: selectedExpedition._id,
            regime: options.regime,
            additionalProcedure: options.additionalProcedure,
            preference: options.preference
          })
        : await declarationsAPI.generateAES({
            // Sin régimen: las opciones de esta pantalla son las del H1 (40...) y la exportación es siempre 10.
            expeditionId: selectedExpedition._id
          })

      setGenerada({ expedicion: selectedExpedition._id, datos: response.data })
      toast.success(t('declarations.declarationGeneratedType', { type: declarationType }))
    } catch (error) {
      toast.error(mensajeErrorGeneracion(error, t('declarations.errorGenerating'), t))
    } finally {
      setGenerating(false)
    }
  }

  const handleExportXML = async () => {
    if (!selectedExpedition) return

    try {
      const response = await declarationsAPI.exportXML(selectedExpedition._id, declarationType)
      const blob = new Blob([response.data], { type: 'application/xml' })
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${declarationType}_${selectedExpedition.expeditionId}.xml`
      a.click()
      window.URL.revokeObjectURL(url)
      toast.success(t('declarations.xmlDownloaded'))
    } catch (error) {
      toast.error(t('declarations.errorExportXml'))
    }
  }

  // El botón solo abre el modal de confirmación; el envío real ocurre al
  // confirmar en el modal (confirmSubmitToCustoms).
  const handleSubmitToCustoms = () => {
    if (!selectedExpedition) return
    setShowSubmitConfirm(true)
  }

  const confirmSubmitToCustoms = async () => {
    setShowSubmitConfirm(false)
    if (!selectedExpedition) return

    setSubmitting(true)
    setAeatResult(null)
    try {
      const response = isNL
        ? await declarationsAPI.submitV2(selectedExpedition._id)
        : await declarationsAPI.submit(selectedExpedition._id)
      const resultData = response.data?.data || response.data
      setAeatResult(resultData)

      if (resultData.channel === 'green') {
        toast.success(`${t('declarations.greenChannel')} ${resultData.mrn}`)
      } else if (resultData.channel === 'orange') {
        toast(t('declarations.orangeChannel'), { icon: '🟠' })
      } else if (resultData.channel === 'red') {
        toast(t('declarations.redChannel'), { icon: '🔴' })
      } else {
        toast.success(t('declarations.sentToAeatMrn', { mrn: resultData.mrn || t('common.pending') }))
      }
    } catch (error) {
      toast.error(error.response?.data?.error || t('declarations.errorSendAeat'))
    } finally {
      setSubmitting(false)
    }
  }

  const isNL = customsCountry === 'NL'

  const regimesES = [
    { code: '40', label: t('declarations.regime40') },
    { code: '42', label: t('declarations.regime42') },
    { code: '44', label: t('declarations.regime44') },
    { code: '51', label: t('declarations.regime51') },
    { code: '53', label: t('declarations.regime53') },
    { code: '61', label: t('declarations.regime61') },
    { code: '71', label: t('declarations.regime71') }
  ]

  const regimesNL = [
    { code: '4000', label: '4000 - Despacho a libre practica' },
    { code: '4200', label: '4200 - Libre practica con exencion IVA (otro EEMM)' },
    { code: '4400', label: '4400 - Importacion uso final' },
    { code: '5100', label: '5100 - Perfeccionamiento activo' },
    { code: '5300', label: '5300 - Importacion temporal' },
    { code: '6100', label: '6100 - Reimportacion' },
    { code: '7100', label: '7100 - Deposito aduanero' }
  ]

  const regimes = isNL ? regimesNL : regimesES

  const preferences = [
    { code: '100', label: t('declarations.noPreference') },
    { code: '200', label: t('declarations.spg') },
    { code: '300', label: t('declarations.preferentialEur1') },
    { code: '400', label: t('declarations.customsUnionAtr') }
  ]

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('declarations.title')}</h1>
          <p className="text-gray-500 mt-1">
            {t('declarations.subtitle')}
          </p>
        </div>

        {/* Country / Customs System Indicator */}
        <div className={`flex items-center gap-2 px-4 py-2 rounded-lg border ${
          customsCountry === 'NL'
            ? 'bg-orange-50 border-orange-200'
            : 'bg-blue-50 border-blue-200'
        }`}>
          <span className="text-lg">{customsCountry === 'NL' ? '\u{1F1F3}\u{1F1F1}' : '\u{1F1EA}\u{1F1F8}'}</span>
          <div className="text-sm">
            <span className={`font-medium ${customsCountry === 'NL' ? 'text-orange-700' : 'text-blue-700'}`}>
              {customsCountry === 'NL'
                ? (declarationType === 'H7' ? 'Paises Bajos - DECO' : 'Paises Bajos - DMS 4.0')
                : 'Espana - AEAT'
              }
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Declaration Type */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">{t('declarations.declarationType')}</h2>
            <div className="flex gap-4">
              <button
                onClick={() => cambiarTipo('H1')}
                className={`flex-1 p-4 rounded-xl border-2 transition-colors ${
                  declarationType === 'H1'
                    ? 'border-luci bg-luci-light'
                    : 'border-gray-200 hover:border-gray-300'
                }`}
              >
                <span className="text-2xl mb-2 block">📥</span>
                <span className="font-medium">{isNL ? 'DMS 4.0 Import' : t('declarations.h1Import')}</span>
                <p className="text-sm text-gray-500 mt-1">{isNL ? 'Declaracion de importacion via DMS 4.0 (Douane)' : t('declarations.h1Description')}</p>
              </button>
              <button
                onClick={() => cambiarTipo('AES')}
                className={`flex-1 p-4 rounded-xl border-2 transition-colors ${
                  declarationType === 'AES'
                    ? 'border-luci bg-luci-light'
                    : 'border-gray-200 hover:border-gray-300'
                }`}
              >
                <span className="text-2xl mb-2 block">📤</span>
                <span className="font-medium">{t('declarations.aesExport')}</span>
                <p className="text-sm text-gray-500 mt-1">{t('declarations.aesDescription')}</p>
              </button>
            </div>
          </div>

          {/* Expedition Selection */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">{t('declarations.selectExpedition')}</h2>
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder={t('expeditions.searchPlaceholder')}
              aria-label={t('expeditions.searchPlaceholder')}
              className="input mb-3"
            />

            {loading ? (
              <div className="flex justify-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-luci"></div>
              </div>
            ) : expeditions.length === 0 ? (
              <p className="text-gray-500 text-center py-8">
                {t(busqueda.trim() ? 'declarations.noExpeditionsMatch' : 'declarations.noExpeditionsAvailable')}
              </p>
            ) : (
              <>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {expeditions.filter(exp => {
                  const opType = (exp.operationType || '').toLowerCase()
                  if (declarationType === 'H1') return opType === 'import'
                  if (declarationType === 'AES') return opType === 'export'
                  return true
                }).map((exp) => (
                  <div
                    key={exp._id}
                    onClick={() => elegirExpediente(exp)}
                    className={`p-4 rounded-lg border-2 cursor-pointer transition-colors ${
                      selectedExpedition?._id === exp._id
                        ? 'border-luci bg-luci-light'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium">{exp.expeditionId}</p>
                        <p className="text-sm text-gray-500">{exp.client?.companyName}</p>
                      </div>
                      <span className={`badge ${exp.operationType === 'import' || exp.operationType === 'IMPORT' ? 'bg-blue-100 text-blue-800' : 'bg-green-100 text-green-800'}`}>
                        {exp.operationType === 'import' || exp.operationType === 'IMPORT' ? t('common.import') : t('common.export')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              {totalExpeditions > expeditions.length && (
                <p className="mt-2 text-xs text-gray-500">
                  {t('common.paginationSummary', { desde: 1, hasta: expeditions.length, total: totalExpeditions })}
                </p>
              )}
              </>
            )}
          </div>

          {/* Options */}
          {selectedExpedition && declarationType === 'H1' && (
            <div className="card">
              <h2 className="text-lg font-semibold mb-4">{t('declarations.declarationOptions')}</h2>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="label">{t('declarations.customsRegime')}</label>
                  <select
                    value={options.regime}
                    onChange={(e) => setOptions({ ...options, regime: e.target.value })}
                    className="input"
                  >
                    {regimes.map(r => (
                      <option key={r.code} value={r.code}>{r.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">{t('declarations.additionalProcedure')}</label>
                  <input
                    type="text"
                    value={options.additionalProcedure}
                    onChange={(e) => setOptions({ ...options, additionalProcedure: e.target.value })}
                    className="input"
                    maxLength={3}
                  />
                </div>
                <div>
                  <label className="label">{t('declarations.preference')}</label>
                  <select
                    value={options.preference}
                    onChange={(e) => setOptions({ ...options, preference: e.target.value })}
                    className="input"
                  >
                    {preferences.map(p => (
                      <option key={p.code} value={p.code}>{p.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Generate Button */}
          <div className="flex gap-4">
            <button
              onClick={handleGenerate}
              disabled={!selectedExpedition || generating}
              className="btn-primary flex items-center gap-2"
            >
              {generating ? (
                <>
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                  {t('declarations.generating')}
                </>
              ) : (
                <>
                  <DocumentTextIcon className="w-5 h-5" />
                  {isNL ? `Generar DMS 4.0 ${declarationType}` : `${t('declarations.generate')} ${declarationType}`}
                </>
              )}
            </button>

            {/* Country system badge */}
            <span className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium ${
              isNL ? 'bg-orange-100 text-orange-700' : 'bg-blue-100 text-blue-700'
            }`}>
              {isNL ? '\u{1F1F3}\u{1F1F1} DMS 4.0' : '\u{1F1EA}\u{1F1F8} AEAT'}
            </span>

            {generatedDeclaration && (
              <>
                <button
                  onClick={handleExportXML}
                  className="btn-success flex items-center gap-2"
                >
                  <ArrowDownTrayIcon className="w-5 h-5" />
                  {t('declarations.downloadXml')}
                </button>
                <button
                  onClick={handleSubmitToCustoms}
                  disabled={submitting}
                  className="bg-orange-500 hover:bg-orange-600 text-white px-4 py-2 rounded-lg font-medium transition-colors flex items-center gap-2 disabled:opacity-50"
                >
                  {submitting ? (
                    <>
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                      {isNL ? 'Enviando a DMS...' : t('declarations.sendingToAeat')}
                    </>
                  ) : (
                    <>
                      <PaperAirplaneIcon className="w-5 h-5" />
                      {isNL ? 'Enviar a DMS 4.0' : t('declarations.sendToAeat')}
                    </>
                  )}
                </button>
              </>
            )}
          </div>

          {/* AEAT Result */}
          {aeatResult && (
            <div className={`card border-2 ${
              aeatResult.channel === 'green' ? 'border-green-300 bg-green-50' :
              aeatResult.channel === 'orange' ? 'border-orange-300 bg-orange-50' :
              aeatResult.channel === 'red' ? 'border-red-300 bg-red-50' :
              'border-blue-300 bg-blue-50'
            }`}>
              <h3 className="font-semibold mb-2">{isNL ? 'Respuesta DMS 4.0' : t('declarations.aeatResponse')}</h3>
              <div className="grid grid-cols-2 gap-2 text-sm">
                {aeatResult.mrn && <div><span className="text-gray-600">{t('declarations.mrn')}:</span> <span className="font-mono font-medium">{aeatResult.mrn}</span></div>}
                {aeatResult.channel && <div><span className="text-gray-600">{t('declarations.channel')}:</span> <span className="font-medium uppercase">{aeatResult.channel}</span></div>}
              </div>
            </div>
          )}

          {/* Generated Result */}
          {generatedDeclaration && (
            <div className="card">
              <div className="flex items-center gap-2 mb-4">
                <CheckCircleIcon className="w-6 h-6 text-green-500" />
                <h2 className="text-lg font-semibold">{t('declarations.generated')}</h2>
              </div>

              {generatedDeclaration.data?.faltan?.length > 0 && (
                <div className="mb-4 p-3 bg-yellow-50 rounded-lg text-sm text-yellow-800">
                  <p className="font-medium mb-1">Datos que faltan para presentarla. Complétalos en el expediente:</p>
                  <ul className="list-disc list-inside">
                    {generatedDeclaration.data.faltan.map((dato) => <li key={dato}>{dato}</li>)}
                  </ul>
                </div>
              )}

              {selectedExpedition && generatedDeclaration.data?.declaration && (
                <RevisionIA
                  expeditionId={selectedExpedition._id}
                  tipo={generatedDeclaration.data.declaration.type}
                  version={generatedDeclaration.data.declaration.declarationDate}
                />
              )}

              {generatedDeclaration.warnings?.length > 0 && (
                <div className="mb-4 p-3 bg-yellow-50 rounded-lg text-sm">
                  <p className="font-medium text-yellow-800 mb-1">{t('declarations.warningsLabel')}</p>
                  <ul className="list-disc list-inside text-yellow-700">
                    {generatedDeclaration.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {generatedDeclaration.recommendations?.length > 0 && (
                <div className="mb-4 p-3 bg-blue-50 rounded-lg text-sm">
                  <p className="font-medium text-blue-800 mb-1">{t('declarations.recommendations')}:</p>
                  <ul className="list-disc list-inside text-blue-700">
                    {generatedDeclaration.recommendations.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}

              {generatedDeclaration.declaration_data && (
                <div className="bg-gray-50 p-4 rounded-lg">
                  <pre className="text-xs overflow-x-auto">
                    {JSON.stringify(generatedDeclaration.declaration_data, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sidebar - Regime Info */}
        <div className="space-y-6">
          {/* El régimen elegido es de importación: en una AES no se explica. */}
          {declarationType === 'H1' && regimeInfo && !regimeInfo.error && (
            <div className="card">
              <h3 className="font-semibold text-gray-900 mb-3">
                {t('declarations.regime')} {regimeInfo.code}: {regimeInfo.name}
              </h3>
              <p className="text-sm text-gray-600 mb-4">{regimeInfo.description}</p>

              <div className="space-y-3">
                <div>
                  <p className="text-xs font-medium text-gray-500 uppercase">{t('declarations.requirements')}</p>
                  <ul className="text-sm text-gray-700 mt-1 space-y-1">
                    {regimeInfo.requirements?.map((req, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="text-luci">-</span>
                        {req}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <p className="text-xs font-medium text-gray-500 uppercase">{t('declarations.vat')}</p>
                  <p className="text-sm text-gray-700 mt-1">{regimeInfo.vat}</p>
                </div>

                <div>
                  <p className="text-xs font-medium text-gray-500 uppercase">{t('declarations.typicalUse')}</p>
                  <p className="text-sm text-gray-700 mt-1">{regimeInfo.typical_use}</p>
                </div>
              </div>
            </div>
          )}

          <div className="card">
            <h3 className="font-semibold text-gray-900 mb-3">
              <InformationCircleIcon className="w-5 h-5 inline mr-1 text-luci" />
              {/* El panel informativo mostraba siempre "Sobre H1" aunque el tipo
                  seleccionado fuera AES. Se adapta al tipo activo. */}
              {declarationType === 'AES'
                ? t('declarations.aboutAES', 'Sobre AES')
                : t('declarations.aboutH1')}
            </h3>
            <p className="text-sm text-gray-600">
              {declarationType === 'AES'
                ? t('declarations.aesInfo', 'El sistema AES (Automated Export System) es el formato de declaracion de exportacion de la UE. Sustituye al antiguo DUA de exportacion para las salidas de mercancia fuera del territorio aduanero de la Union.')
                : t('declarations.h1Info')}
            </p>
          </div>

          <div className="card bg-yellow-50 border-yellow-200">
            <h3 className="font-semibold text-yellow-800 mb-2">{t('declarations.important')}</h3>
            <p className="text-sm text-yellow-700">
              {t('declarations.h1Disclaimer')}
            </p>
          </div>
        </div>
      </div>

      {/* Modal de confirmación de envío (sustituye al confirm() nativo) */}
      {showSubmitConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowSubmitConfirm(false)}
        >
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-gray-900 mb-2">
              {t('declarations.confirmSubmitTitle', 'Confirmar envío')}
            </h3>
            <p className="text-sm text-gray-600 mb-6">
              {t('declarations.confirmSubmitBody', {
                type: declarationType,
                system: isNL ? 'DMS 4.0' : 'AEAT',
                defaultValue: `¿Enviar ${declarationType} a ${isNL ? 'DMS 4.0' : 'AEAT'}? Esta acción presenta la declaración ante el sistema aduanero.`
              })}
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowSubmitConfirm(false)}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200"
              >
                {t('common.cancel', 'Cancelar')}
              </button>
              <button
                onClick={confirmSubmitToCustoms}
                className="px-4 py-2 text-sm font-medium text-white bg-luci rounded-lg hover:opacity-90"
              >
                {isNL ? 'Enviar a DMS 4.0' : t('declarations.sendToAeat')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
