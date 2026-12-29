import React, { useState, useEffect } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { expeditionsAPI, documentsAPI, declarationsAPI } from '../../services/api'
import toast from 'react-hot-toast'
import RevisionIA from '../Declarations/RevisionIA'
import { mensajeErrorGeneracion } from '../../utils/errorGeneracion'
import {
  ArrowLeftIcon,
  DocumentArrowUpIcon,
  DocumentTextIcon,
  PaperAirplaneIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  ClockIcon,
  CloudArrowUpIcon,
  ClipboardDocumentIcon,
  LinkIcon,
  SparklesIcon,
  XMarkIcon,
  ArrowPathIcon,
  ShieldExclamationIcon,
  MagnifyingGlassIcon,
  LightBulbIcon,
  ExclamationTriangleIcon
} from '@heroicons/react/24/outline'
import RequirementManager from '../Requirements/RequirementManager'
import ChannelStatus from '../Channels/ChannelStatus'
import ParaduaneroManager from '../Paraduanero/ParaduaneroManager'
import { hrefSeguro } from '../../utils/url'
import { formatearImporte } from '../../utils/importe'
import { autorEvento, textoEvento } from '../../utils/historialExpediente'
import GoodsEditor from './GoodsEditor'
import PartiesCard from './PartiesCard'
import EnviarPago031 from './EnviarPago031'
import MedidasAeat, { preferenciaElegida } from '../Classification/MedidasAeat'
import DocumentosC44 from './DocumentosC44'
import CertificadoDeforestacion from './CertificadoDeforestacion'
import { useDeforestacion } from './useDeforestacion'
import ContingentePartida from './ContingentePartida'
import { useContingentes } from './useContingentes'
import CodigoAdicionalPartida from './CodigoAdicionalPartida'
import { useCodigosAdicionales } from './useCodigosAdicionales'
import ImpuestoEspecial, { opcionesImpuestoEspecial } from './ImpuestoEspecial'
import { propuestasC44, esDeOtraOperacion, DEFORESTACION } from './propuestasC44'
import H1Preview from './H1Preview'
import GroupageCard, { isMaritime } from './GroupageCard'
import AeatSumariaLinks from './AeatSumariaLinks'
import RepresentationCard from './RepresentationCard'
import H1DataCard from './H1DataCard'
import ModoPresentacionH1 from './ModoPresentacionH1'
import FaltanParaPresentar from './FaltanParaPresentar'
import RechazoAeat from './RechazoAeat'
import AnuladaPorLaAduana from './AnuladaPorLaAduana'
import { yaPresentada } from '../../utils/declaracionPresentada'
import AesDatosSalida from './AesDatosSalida'
import AesResultadoSalida from './AesResultadoSalida'
import { estadoDeclaracion, estadoExpediente } from '../../constants/estadosExpediente'
import { infoCanal } from '../../utils/canalAeat'
import { nivelInconsistencia, porGravedad, tipoInconsistencia } from '../../utils/inconsistencias'
import DocumentUploader from './DocumentUploader'
import FichaTecnicaRecomendada from './FichaTecnicaRecomendada'
import DocumentReader from './DocumentReader'
import { avisosMercanciaPeligrosa } from '../../utils/avisosMercanciaPeligrosa'

// Hasta este numero de partidas, el detalle consulta la AEAT solo al abrirse.
const MAX_PARTIDAS_CONSULTA_AUTOMATICA = 10

const ICONOS_ESTADO = {
  documents_received: DocumentTextIcon, ready_for_declaration: DocumentTextIcon, declaration_draft: DocumentTextIcon,
  validating_documents: ExclamationCircleIcon, orange_channel: ExclamationCircleIcon, red_channel: ExclamationCircleIcon,
  documents_validated: CheckCircleIcon, declaration_submitted: CheckCircleIcon, green_channel: CheckCircleIcon,
  levante: CheckCircleIcon, completed: CheckCircleIcon
}

// Con la declaracion ya presentada, la mercancia del expediente es la que
// consta ante la AEAT: no se edita desde aqui.
const STATUSES_GOODS_LOCKED = [
  'declaration_submitted', 'green_channel', 'yellow_channel', 'orange_channel', 'red_channel',
  'levante', 'completed', 'cancelled'
]

// ==================== Expedition AI Panel Component ====================
function ExpeditionAIPanel({ expedition, onClose, onRefresh }) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState('documents')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [results, setResults] = useState({
    documents: null,
    risk: null,
    inconsistencies: null,
    full: null
  })

  const tabs = [
    { id: 'documents', label: t('expeditions.suggestDocs'), icon: DocumentTextIcon },
    { id: 'risk', label: t('expeditions.analyzeRisk'), icon: ShieldExclamationIcon },
    { id: 'inconsistencies', label: t('expeditions.detectInconsistencies'), icon: MagnifyingGlassIcon },
    { id: 'full', label: t('expeditions.fullAnalysis'), icon: SparklesIcon }
  ]

  const runAnalysis = async (type) => {
    try {
      setLoading(true)
      setError(null)
      let res

      switch (type) {
        case 'documents':
          res = await expeditionsAPI.aiSuggestDocuments(expedition._id)
          break
        case 'risk':
          res = await expeditionsAPI.aiAnalyzeRisk(expedition._id)
          break
        case 'inconsistencies':
          res = await expeditionsAPI.aiDetectInconsistencies(expedition._id)
          break
        case 'full':
          res = await expeditionsAPI.aiFullAnalysis(expedition._id)
          break
      }

      if (res.data.success) {
        setResults(prev => ({ ...prev, [type]: res.data.data }))
      }
    } catch (err) {
      const cortado = err.code === 'ECONNABORTED' || [504, 524].includes(err.response?.status)
      setError(cortado ? t('expeditions.analysisTimeout') : err.response?.data?.error || `Error en el análisis: ${tabs.find((tab) => tab.id === type)?.label || type}`)
    } finally {
      setLoading(false)
    }
  }

  const renderDocumentSuggestions = (data) => {
    if (!data) return null
    // suggestMissingDocuments (backend) devuelve missingRequired/recommended;
    // el panel leia requiredDocuments/recommendedDocuments, que no existen en la
    // respuesta real, asi que la pestaña salia vacia pese a un analisis correcto.
    // Leemos el nombre real con fallback al antiguo, como en renderRiskAnalysis.
    const requiredDocs = data.missingRequired || data.requiredDocuments || []
    const recommendedDocs = data.recommended || data.recommendedDocuments || []
    return (
      <div className="space-y-4">
        {/* Required Documents */}
        {requiredDocs.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4">
            <h4 className="font-medium text-red-800 mb-3 flex items-center gap-2">
              <ExclamationTriangleIcon className="w-5 h-5" />
              {t('expeditions.requiredMandatoryDocs')}
            </h4>
            <ul className="space-y-2">
              {requiredDocs.map((doc, idx) => (
                <li key={idx} className="flex items-start gap-2 text-sm">
                  <span className="text-red-600">•</span>
                  <div>
                    <p className="font-medium text-red-700">{doc.name || doc.type || doc.documentType}</p>
                    {doc.reason && <p className="text-red-600 text-xs">{doc.reason}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Recommended Documents */}
        {recommendedDocs.length > 0 && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
            <h4 className="font-medium text-yellow-800 mb-3 flex items-center gap-2">
              <LightBulbIcon className="w-5 h-5" />
              {t('expeditions.recommendedDocs')}
            </h4>
            <ul className="space-y-2">
              {recommendedDocs.map((doc, idx) => (
                <li key={idx} className="flex items-start gap-2 text-sm">
                  <span className="text-yellow-600">•</span>
                  <div>
                    <p className="font-medium text-yellow-700">{doc.name || doc.type || doc.documentType}</p>
                    {doc.benefit && <p className="text-yellow-600 text-xs">{doc.benefit}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Current Documents Status */}
        {data.currentStatus && (
          <div className="bg-white border rounded-lg p-4">
            <h4 className="font-medium text-gray-700 mb-3">{t('expeditions.currentStatus')}</h4>
            <div className="grid grid-cols-3 gap-4 text-center">
              <div>
                <p className="text-2xl font-bold text-green-600">{data.currentStatus.complete || 0}</p>
                <p className="text-xs text-gray-500">{t('expeditions.complete')}</p>
              </div>
              <div>
                <p className="text-2xl font-bold text-yellow-600">{data.currentStatus.pending || 0}</p>
                <p className="text-xs text-gray-500">{t('expeditions.pendingDocsLabel')}</p>
              </div>
              <div>
                <p className="text-2xl font-bold text-red-600">{data.currentStatus.missing || 0}</p>
                <p className="text-xs text-gray-500">{t('expeditions.missing')}</p>
              </div>
            </div>
          </div>
        )}

        {data.summary && <p className="text-sm text-gray-600">{data.summary}</p>}
      </div>
    )
  }

  const renderRiskAnalysis = (data) => {
    if (!data) return null
    const nivel = String(data.overallRiskLevel || data.riskLevel || '').toLowerCase()
    // CRITICAL no casaba con ninguna rama y se pintaba en verde como «Riesgo Bajo».
    const nivelRiesgo = nivel === 'critical' ? 'high' : nivel
    return (
      <div className="space-y-4">
        {/* Overall Risk Level */}
        {/* El backend devuelve overallRiskLevel en MAYUSCULAS (LOW/MEDIUM/HIGH).
            Se leia `riskLevel` en minusculas, un campo que no existe: todo
            expediente salia como "Riesgo Bajo" aunque el analisis dijera otra
            cosa. */}
        <div className={`p-4 rounded-lg ${
          nivelRiesgo === 'high' ? 'bg-red-50 border border-red-200' :
          nivelRiesgo === 'medium' ? 'bg-yellow-50 border border-yellow-200' :
          'bg-green-50 border border-green-200'
        }`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldExclamationIcon className={`w-6 h-6 ${
                nivelRiesgo === 'high' ? 'text-red-600' :
                nivelRiesgo === 'medium' ? 'text-yellow-600' :
                'text-green-600'
              }`} />
              <span className={`font-medium ${
                nivelRiesgo === 'high' ? 'text-red-800' :
                nivelRiesgo === 'medium' ? 'text-yellow-800' :
                'text-green-800'
              }`}>
                {t('expeditions.riskLabel')} {nivelRiesgo === 'high' ? t('expeditions.riskHigh') : nivelRiesgo === 'medium' ? t('expeditions.riskMedium') : t('expeditions.riskLow')}
              </span>
            </div>
            {(data.overallRiskScore ?? data.score) != null && (
              <span className="text-2xl font-bold">{data.overallRiskScore ?? data.score}/100</span>
            )}
          </div>
          {data.summary && <p className="mt-2 text-sm text-gray-600">{data.summary}</p>}
        </div>

        {/* Risk Factors */}
        {data.riskFactors && data.riskFactors.length > 0 && (
          <div className="bg-white border rounded-lg p-4">
            <h4 className="font-medium text-gray-700 mb-3">{t('expeditions.riskFactors')}</h4>
            <div className="space-y-2">
              {data.riskFactors.map((factor, idx) => (
                <div key={idx} className={`p-2 rounded ${
                  factor.severity === 'high' ? 'bg-red-50' :
                  factor.severity === 'medium' ? 'bg-yellow-50' :
                  'bg-gray-50'
                }`}>
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-sm">{factor.factor || factor.name}</span>
                    <span className={`px-2 py-0.5 text-xs rounded ${
                      factor.severity === 'high' ? 'bg-red-200 text-red-800' :
                      factor.severity === 'medium' ? 'bg-yellow-200 text-yellow-800' :
                      'bg-gray-200 text-gray-800'
                    }`}>
                      {factor.severity === 'high' ? t('expeditions.riskHigh') : factor.severity === 'medium' ? t('expeditions.riskMedium') : t('expeditions.riskLow')}
                    </span>
                  </div>
                  {factor.description && <p className="text-xs text-gray-600 mt-1">{factor.description}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Channel Prediction */}
        {data.channelPrediction && (() => {
          // El backend devuelve { green, orange, red, mostLikely } con
          // porcentajes enteros. Se leia `channel` y `probability`, que no
          // existen: al no casar ninguna rama caia siempre en el else y
          // pintaba ROJO — incluso cuando la prediccion era verde.
          const canal = String(data.channelPrediction.mostLikely || '').toLowerCase()
          const porcentaje = data.channelPrediction[canal]
          return (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <h4 className="font-medium text-blue-800 mb-2">{t('expeditions.channelPrediction')}</h4>
              <div className="flex items-center gap-4">
                <span className={`px-3 py-1 rounded-full text-sm font-bold ${
                  canal === 'green' ? 'bg-green-200 text-green-800' :
                  canal === 'orange' ? 'bg-orange-200 text-orange-800' :
                  canal === 'red' ? 'bg-red-200 text-red-800' :
                  'bg-gray-200 text-gray-800'
                }`}>
                  {canal === 'green' ? t('expeditions.channelGreen') :
                   canal === 'orange' ? t('expeditions.channelOrange') :
                   canal === 'red' ? t('expeditions.channelRed') : '—'}
                </span>
                {typeof porcentaje === 'number' && (
                  <span className="text-sm text-gray-600">
                    {porcentaje}% {t('expeditions.probability')}
                  </span>
                )}
              </div>
            </div>
          )
        })()}

        {/* Recommendations */}
        {data.recommendations && data.recommendations.length > 0 && (
          <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-4">
            <h4 className="font-medium text-indigo-800 mb-2">{t('expeditions.recommendations')}</h4>
            <ul className="space-y-1 text-sm text-indigo-700">
              {data.recommendations.map((rec, idx) => (
                <li key={idx}>• {rec}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    )
  }

  const renderInconsistencies = (data) => {
    if (!data) return null
    return (
      <div className="space-y-4">
        {/* Summary */}
        <div className={`p-4 rounded-lg ${
          data.hasInconsistencies ? 'bg-yellow-50 border border-yellow-200' : 'bg-green-50 border border-green-200'
        }`}>
          <div className="flex items-center gap-2">
            {data.hasInconsistencies ? (
              <ExclamationTriangleIcon className="w-6 h-6 text-yellow-600" />
            ) : (
              <CheckCircleIcon className="w-6 h-6 text-green-600" />
            )}
            <span className={`font-medium ${data.hasInconsistencies ? 'text-yellow-800' : 'text-green-800'}`}>
              {data.hasInconsistencies
                ? t('expeditions.inconsistenciesDetected', { count: data.inconsistencies?.length || 0 })
                : t('expeditions.noInconsistencies')}
            </span>
          </div>
        </div>

        {/* Inconsistencies List */}
        {data.inconsistencies && data.inconsistencies.length > 0 && (
          <div className="space-y-3">
            {porGravedad(data.inconsistencies).map((inc, idx) => (
              <div key={idx} className={`border rounded-lg p-4 ${nivelInconsistencia(inc.severity).caja}`}>
                <div className="flex items-start justify-between mb-2">
                  <span className="font-medium text-sm">{tipoInconsistencia(inc.type, t)}</span>
                  <span className={`px-2 py-0.5 text-xs rounded ${nivelInconsistencia(inc.severity).etiqueta}`}>
                    {t(nivelInconsistencia(inc.severity).clave)}
                  </span>
                </div>
                <p className="text-sm text-gray-600">{inc.description || inc.message}</p>
                {(inc.recommendation || inc.suggestion) && (
                  <p className="text-xs text-blue-600 mt-2">
                    <span className="font-medium">{t('expeditions.suggestion')}:</span> {inc.recommendation || inc.suggestion}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  const renderFullAnalysis = (data) => {
    if (!data) return null
    return (
      <div className="space-y-4">
        {/* Overall Score */}
        <div className={`p-4 rounded-lg ${
          data.overallScore >= 80 ? 'bg-green-50 border border-green-200' :
          data.overallScore >= 60 ? 'bg-yellow-50 border border-yellow-200' :
          'bg-red-50 border border-red-200'
        }`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <SparklesIcon className="w-6 h-6 text-luci" />
              <span className="font-medium">{t('expeditions.luciFullAnalysis')}</span>
            </div>
            <div className="text-right">
              <span className={`text-2xl font-bold ${
                data.overallScore >= 80 ? 'text-green-600' :
                data.overallScore >= 60 ? 'text-yellow-600' :
                'text-red-600'
              }`}>
                {data.overallScore || 0}/100
              </span>
              <p className="text-xs text-gray-500">{t('expeditions.score')}</p>
            </div>
          </div>
          {data.summary && <p className="mt-3 text-sm text-gray-600">{data.summary}</p>}
        </div>

        {/* Section Scores */}
        {data.sections && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {Object.entries(data.sections).map(([key, section]) => (
              <div key={key} className="bg-white border rounded-lg p-3 text-center">
                <p className={`text-xl font-bold ${
                  section.score >= 80 ? 'text-green-600' :
                  section.score >= 60 ? 'text-yellow-600' :
                  'text-red-600'
                }`}>
                  {section.score || 0}
                </p>
                <p className="text-xs text-gray-500 mt-1">{section.label || key}</p>
              </div>
            ))}
          </div>
        )}

        {/* Critical Issues */}
        {data.criticalIssues && data.criticalIssues.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4">
            <h4 className="font-medium text-red-800 mb-2">{t('expeditions.criticalIssues')}</h4>
            <ul className="space-y-1 text-sm text-red-700">
              {data.criticalIssues.map((issue, idx) => (
                <li key={idx}>• {issue}</li>
              ))}
            </ul>
          </div>
        )}

        {/* TARIC Suggestions */}
        {data.taricSuggestions && data.taricSuggestions.length > 0 && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
            <h4 className="font-medium text-blue-800 mb-2">{t('expeditions.taricSuggestions')}</h4>
            <div className="space-y-2">
              {data.taricSuggestions.map((sug, idx) => (
                <div key={idx} className="flex items-center justify-between p-2 bg-white rounded border">
                  <div>
                    <p className="font-mono text-sm font-medium">{sug.taricCode}</p>
                    <p className="text-xs text-gray-500">{sug.description}</p>
                  </div>
                  <span className="text-sm font-medium text-blue-600">{(sug.confidence * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Action Items */}
        {data.actionItems && data.actionItems.length > 0 && (
          <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-4">
            <h4 className="font-medium text-indigo-800 mb-3">{t('expeditions.recommendedActions')}</h4>
            <div className="space-y-2">
              {data.actionItems.map((item, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <span className={`flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-medium ${
                    item.priority === 'high' ? 'bg-red-200 text-red-800' :
                    item.priority === 'medium' ? 'bg-yellow-200 text-yellow-800' :
                    'bg-blue-200 text-blue-800'
                  }`}>
                    {idx + 1}
                  </span>
                  <div>
                    <p className="text-sm font-medium text-gray-700">{item.action}</p>
                    {item.reason && <p className="text-xs text-gray-500">{item.reason}</p>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  const renderContent = () => {
    const currentResult = results[activeTab]

    if (!currentResult) {
      return (
        <div className="text-center py-8">
          <SparklesIcon className="w-12 h-12 mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500 mb-4">
            {activeTab === 'documents' && t('expeditions.getDocSuggestions')}
            {activeTab === 'risk' && t('expeditions.analyzeRiskDesc')}
            {activeTab === 'inconsistencies' && t('expeditions.detectInconsistenciesDesc')}
            {activeTab === 'full' && t('expeditions.runFullAnalysis')}
          </p>
          <button
            onClick={() => runAnalysis(activeTab)}
            disabled={loading}
            className="px-6 py-2 bg-luci text-white rounded-lg hover:bg-luci-dark disabled:opacity-50"
          >
            {loading ? t('expeditions.analyzing') : t('expeditions.runAnalysis')}
          </button>
        </div>
      )
    }

    // Un análisis que no terminó no es un expediente sin problemas ni de riesgo bajo.
    if (currentResult.analysisFailed) {
      return <p role="alert" className="p-4 rounded-lg bg-yellow-50 border border-yellow-200 text-yellow-800">{t('expeditions.analysisIncomplete')}</p>
    }

    switch (activeTab) {
      case 'documents':
        return renderDocumentSuggestions(currentResult)
      case 'risk':
        return renderRiskAnalysis(currentResult)
      case 'inconsistencies':
        return renderInconsistencies(currentResult)
      case 'full':
        return renderFullAnalysis(currentResult)
      default:
        return null
    }
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-4 border-b flex items-center justify-between bg-gradient-to-r from-luci to-luci-dark text-white">
          <div className="flex items-center gap-2">
            <SparklesIcon className="w-6 h-6" />
            <div>
              <h2 className="font-bold">{t('expeditions.aiAnalysisTitle')}</h2>
              <p className="text-sm text-white/80">{expedition.expeditionId}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-white/20 rounded">
            <XMarkIcon className="w-6 h-6" />
          </button>
        </div>

        {/* Tabs */}
        <div className="border-b bg-gray-50">
          <div className="flex overflow-x-auto">
            {tabs.map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                  activeTab === tab.id
                    ? 'border-luci text-luci bg-white'
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                <tab.icon className="w-4 h-4" />
                {tab.label}
                {results[tab.id] && (
                  <CheckCircleIcon className="w-4 h-4 text-green-500" />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
              {error}
              <button onClick={() => setError(null)} className="ml-2 underline">{t('common.close')}</button>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <ArrowPathIcon className="w-8 h-8 animate-spin text-luci" />
              <span className="ml-2 text-gray-500">{t('expeditions.analyzingWithAI')}</span>
            </div>
          ) : (
            <>
              {results[activeTab]?.respaldoLocal && (
                <p role="note" className="mb-4 p-3 text-sm bg-amber-50 border border-amber-200 rounded-lg text-amber-900">
                  {t('expeditions.analysisByFallback')}
                </p>
              )}
              {renderContent()}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t bg-gray-50 flex justify-between">
          <button
            onClick={onClose}
            className="px-4 py-2 border rounded-lg hover:bg-gray-100"
          >
            {t('common.close')}
          </button>
          {results[activeTab] && (
            <button
              onClick={() => runAnalysis(activeTab)}
              disabled={loading}
              className="px-4 py-2 text-luci border border-luci rounded-lg hover:bg-luci hover:text-white disabled:opacity-50"
            >
              {t('expeditions.updateAnalysis')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function ExpeditionDetail() {
  const { t } = useTranslation()
  const { id } = useParams()
  const navigate = useNavigate()
  const [expedition, setExpedition] = useState(null)
  const [checklist, setChecklist] = useState(null)
  const [loading, setLoading] = useState(true)
  const [generatingH1, setGeneratingH1] = useState(false)
  const [h1Result, setH1Result] = useState(null)
  const [submittingToAEAT, setSubmittingToAEAT] = useState(false)
  const [aeatResult, setAeatResult] = useState(null)
  const [modoPresentacion, setModoPresentacion] = useState('')
  // Datos que faltan para presentar (422 con `faltan`): se listan en vez de un toast largo.
  const [faltanPresentar, setFaltanPresentar] = useState(null)
  const [rechazoAeat, setRechazoAeat] = useState(null)
  const [portalLink, setPortalLink] = useState(null)
  const [showPortalModal, setShowPortalModal] = useState(false)
  const [showAIPanel, setShowAIPanel] = useState(false)
  const [editingGoodsIndex, setEditingGoodsIndex] = useState(null)
  const [savingGoods, setSavingGoods] = useState(false)
  const [applyingAeat, setApplyingAeat] = useState(null)
  const [savingC44, setSavingC44] = useState(null)
  const [savingParties, setSavingParties] = useState(false)
  const [savingIiee, setSavingIiee] = useState(null)
  // Ultima consulta al Arancel Integrado por partida: sus documentos se
  // proponen para la casilla 44.
  const [medidasAeatPorPartida, setMedidasAeatPorPartida] = useState({})
  const deforestacion = useDeforestacion(id, expedition)
  const contingentes = useContingentes(id, expedition)
  const [savingContingente, setSavingContingente] = useState(null)
  const codigosAdicionales = useCodigosAdicionales(id, expedition)
  const [savingCodigoAdicional, setSavingCodigoAdicional] = useState(null)
  const [savingTransport, setSavingTransport] = useState(false)
  // Documento recien subido que LUCI debe leer en cuanto aparezca en la lista.
  const [documentToRead, setDocumentToRead] = useState(null)
  const [verifyingSummary, setVerifyingSummary] = useState(false)
  const [summaryVerification, setSummaryVerification] = useState(null)

  useEffect(() => {
    const fetchData = async () => {
      try {
        const expResponse = await expeditionsAPI.get(id)
        // Handle backend response format: { success, data: {...} }
        const expeditionData = expResponse.data?.data || expResponse.data
        setExpedition(expeditionData)

        // Try to get checklist, but don't fail if it doesn't exist
        try {
          const checklistResponse = await expeditionsAPI.getChecklist(id)
          const checklistData = checklistResponse.data?.data || checklistResponse.data
          setChecklist(checklistData)
        } catch (checklistError) {
          console.log('Checklist not available')
          setChecklist(null)
        }
      } catch (error) {
        console.error('Error loading expedition:', error)
        toast.error(t('expeditions.loadError'))
        navigate('/expeditions')
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [id, navigate, t])

  const reloadExpedition = async () => {
    const expResponse = await expeditionsAPI.get(id)
    setExpedition(expResponse.data?.data || expResponse.data)
  }

  const handleSaveGoods = async (index, changes) => {
    setSavingGoods(true)
    try {
      // Se envia la lista completa: el backend sustituye `goods` entero, asi
      // que cada partida conserva sus demas campos y su _id.
      const goods = expedition.goods.map((item, i) => (i === index ? { ...item, ...changes } : item))
      const response = await expeditionsAPI.update(id, { goods })
      setExpedition(response.data?.data || response.data)
      setEditingGoodsIndex(null)
      toast.success(t('expeditions.editGoodsSaved'))
    } catch (error) {
      toast.error(error.response?.data?.error || t('expeditions.editGoodsError'))
    } finally {
      setSavingGoods(false)
    }
  }

  // «Usar los datos de la AEAT»: el servidor vuelve a consultar la AEAT y
  // guarda en la partida su arancel e IVA (no se envian desde aqui).
  const handleApplyAeatRates = async (goodId, medida, grupo) => {
    setApplyingAeat(goodId)
    try {
      const response = await expeditionsAPI.applyAeatRates(id, goodId, medida, ...(grupo ? [grupo] : []))
      setExpedition(response.data?.data || response.data)
      toast.success(t('expeditions.aeatRatesApplied'))
    } catch (error) {
      toast.error(error.response?.data?.error || t('expeditions.aeatRatesError'))
    } finally {
      setApplyingAeat(null)
    }
  }

  // Impuesto especial: el servidor toma tipo y unidad de la AEAT.
  const handleImpuestoEspecial = async (goodId, datos) => {
    setSavingIiee(goodId)
    try {
      const response = datos
        ? await expeditionsAPI.setImpuestoEspecial(id, goodId, datos)
        : await expeditionsAPI.removeImpuestoEspecial(id, goodId)
      setExpedition(response.data?.data || response.data)
      toast.success(t(datos ? 'expeditions.excise.saved' : 'expeditions.excise.removed'))
    } catch (error) {
      toast.error(error.response?.data?.error || t('expeditions.excise.error'))
    } finally {
      setSavingIiee(null)
    }
  }

  const handleSaveContingente = async (goodId, eleccion) => {
    setSavingContingente(goodId)
    try {
      const response = await expeditionsAPI.setContingente(id, goodId, eleccion)
      setExpedition(response.data?.data || response.data)
    } catch (error) {
      toast.error(error.response?.data?.error || t('expeditions.quota.error'))
    } finally {
      setSavingContingente(null)
    }
  }

  const handleSaveCodigosAdicionales = async (goodId, eleccion) => {
    setSavingCodigoAdicional(goodId)
    try {
      const response = await expeditionsAPI.setCodigosAdicionales(id, goodId, eleccion)
      setExpedition(response.data?.data || response.data)
    } catch (error) {
      toast.error(error.response?.data?.error || t('expeditions.additionalCode.error'))
    } finally {
      setSavingCodigoAdicional(null)
    }
  }

  const handleSaveDocumentosC44 = async (goodId, documentos) => {
    setSavingC44(goodId)
    try {
      const response = await expeditionsAPI.setDocumentosC44(id, goodId, documentos)
      setExpedition(response.data?.data || response.data)
      toast.success(t('expeditions.c44.saved'))
    } catch (error) {
      toast.error(error.response?.data?.error || t('expeditions.c44.error'))
    } finally {
      setSavingC44(null)
    }
  }

  // Documentos que se proponen para la casilla 44 de una partida: los
  // certificados que exigio la AEAT al presentar (por organismo) y los que
  // piden las medidas del Arancel Integrado consultado.
  const certificadosAeat = (() => {
    const r = expedition?.declaration?.aeatResponse || {}
    return (r.consulta?.certificados && !Array.isArray(r.consulta.certificados) ? r.consulta.certificados : null) || r.certificados || null
  })()

  const sugerenciasC44 = (item) => {
    const r = expedition?.declaration?.aeatResponse || {}
    const certificados = (r.consulta?.certificados && !Array.isArray(r.consulta.certificados) ? r.consulta.certificados : null) || r.certificados
    const deLaAeat = (certificados?.partidas || [])
      .filter((p) => Number(p.numero) === Number(item.itemNumber))
      .flatMap((p) => (p.organismos || []).flatMap((o) => (o.medidas || []).flatMap((m) =>
        (m.documentos || []).map((codigo) => ({ tipo: codigo, descripcion: `${o.nombre || o.organismo} (${m.medida})`, fuente: 'aeat' })))))
    const esExportacion = expedition?.operationType === 'export'
    const delArancel = (medidasAeatPorPartida[item._id]?.medidas || []).filter((m) => !esDeOtraOperacion(m, esExportacion) && !(deforestacion[item._id] && DEFORESTACION.test(m.codigo))).flatMap((m) =>
      (m.documentos || []).map((d) => ({ tipo: d.codigo, descripcion: d.descripcion, medida: m.codigo, fuente: 'arancel' })))
    return [...deLaAeat, ...delArancel]
  }

  // Se parte del expediente recien leido para no pisar cambios de otras tarjetas.
  const handleSaveParties = async ({ client, exporter, consignee }) => {
    setSavingParties(true)
    try {
      const actual = await expeditionsAPI.get(id).then((r) => r.data?.data || r.data).catch(() => expedition)
      const response = await expeditionsAPI.update(id, {
        client: { ...(actual?.client || {}), ...client },
        exporter: { ...(actual?.exporter || {}), ...exporter },
        ...(consignee ? { consignee: { ...(actual?.consignee || {}), ...consignee } } : {})
      })
      setExpedition(response.data?.data || response.data)
      toast.success(t('expeditions.parties.saved'))
    } catch (error) {
      toast.error(error.response?.data?.error || t('expeditions.parties.error'))
      throw error
    } finally {
      setSavingParties(false)
    }
  }

  const handleSaveGroupage = async (changes) => {
    setSavingTransport(true)
    try {
      // El backend sustituye `transport` entero: se envia completo para no
      // perder transportista, contenedores ni el resto de datos. Se parte del
      // expediente recien leido: otra tarjeta (p. ej. la nacionalidad del buque
      // en «Datos para presentar el H1») puede haberlo cambiado despues de abrir
      // la pagina, y la copia de entonces lo borraba (UAT 16/Nov/2026).
      const actual = await expeditionsAPI.get(id).then((r) => r.data?.data || r.data).catch(() => expedition)
      const transport = { ...(actual?.transport || expedition.transport), ...changes }
      const response = await expeditionsAPI.update(id, { transport })
      setExpedition(response.data?.data || response.data)
      setSummaryVerification(null)
      toast.success(t('groupage.saved'))
    } catch (error) {
      toast.error(error.response?.data?.error || t('groupage.saveError'))
    } finally {
      setSavingTransport(false)
    }
  }

  const handleVerifySummary = async () => {
    setVerifyingSummary(true)
    try {
      const response = await declarationsAPI.verifySummaryDeclaration(id)
      setSummaryVerification(response.data?.data || null)
      await reloadExpedition()
    } catch (error) {
      toast.error(error.response?.data?.error || t('groupage.verifyError'))
    } finally {
      setVerifyingSummary(false)
    }
  }

  const handleDocumentUploaded = async (document, leer) => {
    if (document?._id && leer) setDocumentToRead(document._id)
    try {
      await reloadExpedition()
      const checklistResponse = await expeditionsAPI.getChecklist(id)
      setChecklist(checklistResponse.data?.data || checklistResponse.data)
    } catch {
      // El documento ya esta subido; si falla el refresco basta con recargar.
      toast.error(t('expeditions.loadError'))
    }
  }

  // Recarga el expediente (p. ej. para ver el envio del 031 en el historial).
  const refrescarExpediente = async () => {
    try {
      const response = await expeditionsAPI.get(id)
      setExpedition(response.data?.data || response.data)
    } catch (_) {
      // El envio ya se hizo; si falla el refresco basta con recargar.
    }
  }

  const handleSendPortalLink = async () => {
    let clientEmail = expedition?.client?.contact?.email
    if (!clientEmail) {
      clientEmail = window.prompt('Email del cliente para enviar el link del portal:')
      if (!clientEmail) return
    }
    try {
      const response = await expeditionsAPI.sendPortalLink(id, clientEmail)
      const data = response.data?.data || response.data
      const url = data?.portalUrl || response.data?.portalUrl
      setPortalLink(url)
      setShowPortalModal(true)
      toast.success(t('expeditions.portalGenerated'))
    } catch (error) {
      toast.error(error.response?.data?.error || t('expeditions.portalError'))
    }
  }

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text)
    toast.success(t('expeditions.linkCopied'))
  }

  const handleGenerateH1 = async () => {
    setGeneratingH1(true)
    setH1Result(null)
    try {
      const response = await declarationsAPI.generateH1({
        expeditionId: id,
        regime: expedition.declaration?.regime || '40',
        preference: expedition.declaration?.preference || '100'
      })
      // Handle backend response format
      const resultData = response.data?.data || response.data
      setH1Result(resultData)

      // Refresh expedition to get updated declaration
      const expResponse = await expeditionsAPI.get(id)
      const expeditionData = expResponse.data?.data || expResponse.data
      setExpedition(expeditionData)

      toast.success(t('expeditions.h1GeneratedSuccess'))
    } catch (error) {
      console.error('H1 generation error:', error)
      toast.error(mensajeErrorGeneracion(error, t('expeditions.h1GenerateError'), t))
    } finally {
      setGeneratingH1(false)
    }
  }

  const handleExportXML = async () => {
    try {
      const response = await declarationsAPI.exportXML(id, 'H1')
      const blob = new Blob([response.data], { type: 'application/xml' })
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `H1_${expedition.expeditionId}.xml`
      a.click()
      toast.success(t('expeditions.xmlDownloaded'))
    } catch (error) {
      toast.error(t('expeditions.xmlExportError'))
    }
  }

  const handleSubmitToAEAT = async (opciones = {}) => {
    if (!expedition.declaration?.xmlContent) {
      toast.error(t('expeditions.generateFirstH1'))
      return
    }

    setSubmittingToAEAT(true)
    setAeatResult(null)
    setFaltanPresentar(null)
    setRechazoAeat(null)
    try {
      const modo = expedition.declaration?.type === 'AES' ? '' : modoPresentacion
      const response = opciones.confirmarDiferenciasAeat
        ? await declarationsAPI.submit(id, modo, opciones)
        : await declarationsAPI.submit(id, modo)
      const resultData = response.data?.data || response.data
      setAeatResult(resultData)

      // Refresh expedition
      const expResponse = await expeditionsAPI.get(id)
      const expeditionData = expResponse.data?.data || expResponse.data
      setExpedition(expeditionData)

      // Show toast based on channel
      if (modoPresentacion && !resultData.channel) {
        toast.success(t('expeditions.predeclarationToast', { number: resultData.mrn }))
      } else if (resultData.channel === 'green') {
        toast.success(t('expeditions.greenChannelToast', { mrn: resultData.mrn }))
      } else if (resultData.channel === 'orange') {
        toast(t('expeditions.orangeChannelToast'), { icon: '🟠' })
      } else if (resultData.channel === 'red') {
        toast(t('expeditions.redChannelToast'), { icon: '🔴' })
      } else if (resultData.channel === 'yellow') {
        toast(t('expeditions.yellowChannelToast'), { icon: '🟡' })
      } else {
        // Sin circuito asignado no se supone ninguno.
        toast(t('expeditions.noChannelToast'))
      }
    } catch (error) {
      const datos = error.response?.data
      // El arancel o el IVA de alguna partida no coincide con la AEAT: se
      // pregunta antes de presentar (se puede corregir con «Usar los datos de
      // la AEAT» en la partida).
      if (error.response?.status === 409 && datos?.code === 'ARANCEL_AEAT_DISTINTO') {
        const lista = (datos.diferencias || []).map((d) => t('expeditions.aeatDifference', {
          partida: d.partida, campo: t(`expeditions.aeatField_${d.campo}`), expediente: d.expediente, aeat: d.aeat
        })).join('\n')
        if (window.confirm(`${t('expeditions.aeatDifferencesConfirm')}\n\n${lista}`)) {
          setSubmittingToAEAT(false)
          return handleSubmitToAEAT({ confirmarDiferenciasAeat: true })
        }
        toast.error(t('expeditions.aeatDifferencesCancelled'))
        return
      }
      if (error.response?.status === 422 && Array.isArray(datos?.faltan) && datos.faltan.length > 0) {
        const tipo = expedition.declaration?.type || 'H1'
        setFaltanPresentar({ tipo, faltan: datos.faltan })
        toast.error(`Faltan datos para presentar el ${tipo}. Revisa la lista.`)
        return
      }
      console.error('AEAT submission error:', error)
      if (datos?.aeatResponse) setRechazoAeat({ mensaje: datos.error, errores: datos.aeatResponse.errores })
      toast.error(datos?.error || t('expeditions.aeatSubmitError'))
    } finally {
      setSubmittingToAEAT(false)
    }
  }

  const getStatusBadge = (status) => {
    const { label, badge } = estadoExpediente(status, t)
    const Icon = ICONOS_ESTADO[status] || ClockIcon
    return (
      <span className={`px-2 py-1 rounded-full text-xs font-medium ${badge} flex items-center gap-1`}>
        <Icon className="w-4 h-4" />
        {label}
      </span>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-luci"></div>
      </div>
    )
  }

  // La tarjeta de la declaracion servia solo para el H1: en exportacion decia
  // «H1», «despacho a libre practica» y preferencia arancelaria.
  const esAes = expedition?.operationType === 'export' || (expedition?.declaration?.type === 'AES' && !h1Result)
  const canEditGoods = !STATUSES_GOODS_LOCKED.includes(expedition?.status)
  const peligrosas = avisosMercanciaPeligrosa((expedition?.documents || [])
    .map((d) => ({ id: d._id, type: d.type, name: d.originalName, extraction: d.extractedData })))

  // Nombre del tipo de documento; si no hay traduccion se muestra el codigo.
  const etiquetaTipoDocumento = (tipo) => {
    if (!tipo) return ''
    const clave = `expeditions.docType.${tipo}`
    const texto = t(clave)
    return texto === clave ? tipo : texto
  }

  if (!expedition) {
    return null
  }

  // Presentada y sin anular: generarla otra vez borraria su MRN (el backend lo impide con la misma regla).
  const presentada = yaPresentada(expedition)
  // Solo el régimen 10 es exportación definitiva; los demás se enseñan sin nombre.
  // Los guardados antes con un régimen de importación (40) se presentan con el 10.
  const regimenGuardado = h1Result?.declaration?.regime || expedition.declaration?.regime || ''
  const codigoAes = /^[123]\d/.test(regimenGuardado) ? regimenGuardado : '10'
  const regimenAes = codigoAes.startsWith('10') ? `${codigoAes} - ${t('expeditions.permanentExport')}` : codigoAes

  return (
    <div className="space-y-6">
      {/* Header */}
      {/* En pantallas estrechas los botones bajan a su propia fila y se
          reparten en varias lineas: en una sola desbordaban la pantalla. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-4 min-w-0">
          <button
            onClick={() => navigate('/expeditions')}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors shrink-0"
          >
            <ArrowLeftIcon className="w-5 h-5 text-gray-600" />
          </button>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-gray-900 break-words">{expedition.expeditionId}</h1>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span className={`px-2 py-1 rounded-full text-xs font-medium ${expedition.operationType === 'import' ? 'bg-blue-100 text-blue-800' : 'bg-green-100 text-green-800'}`}>
                {expedition.operationType === 'import' ? t('common.import') : t('common.export')}
              </span>
              {getStatusBadge(expedition.status)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setShowAIPanel(true)}
            className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-luci to-luci-dark text-white rounded-lg hover:opacity-90"
          >
            <SparklesIcon className="w-5 h-5" />
            {t('expeditions.aiAnalysis')}
          </button>
          <button
            onClick={handleSendPortalLink}
            className="btn-secondary flex items-center gap-2"
          >
            <PaperAirplaneIcon className="w-5 h-5" />
            {t('expeditions.sendPortal')}
          </button>
          <EnviarPago031 expedition={expedition} onSent={refrescarExpediente} />
          {expedition.operationType === 'import' && (
            <button
              onClick={handleGenerateH1}
              disabled={generatingH1 || presentada}
              title={presentada ? t('expeditions.alreadySubmitted', { mrn: expedition.declaration?.mrn || '—' }) : undefined}
              className="btn-primary flex items-center gap-2"
            >
              <DocumentTextIcon className="w-5 h-5" />
              {generatingH1 ? t('expeditions.generatingH1') : t('expeditions.generateH1')}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Info */}
        <div className="lg:col-span-2 space-y-6">
          {/* Importador y exportador, editables mientras el expediente admita cambios. */}
          <PartiesCard expedition={expedition} onSave={canEditGoods ? handleSaveParties : undefined} isSaving={savingParties} />

          {canEditGoods && <RepresentationCard expedition={expedition} onSaved={setExpedition} />}

          {/* Datos que exige el H1 adaptado al CAU y lo que falta para presentarlo */}
          {/* Tras presentar ya no se editan los datos, pero sigue haciendo falta consultar el estado en la AEAT. */}
          {(canEditGoods || expedition.declaration?.mrn) && expedition.operationType !== 'export' && (
            <H1DataCard expedition={expedition} soloEstado={!canEditGoods} onCambio={reloadExpedition} />
          )}

          {(isMaritime(expedition) || expedition.transport?.loadType || expedition.operationType === 'import') && canEditGoods && (
            <GroupageCard
              expedition={expedition}
              isSaving={savingTransport}
              onSave={handleSaveGroupage}
              isVerifying={verifyingSummary}
              onVerify={handleVerifySummary}
              verification={summaryVerification}
            />
          )}

          {/* LUCI no puede consultar la Sede de la AEAT por el agente (pide su
              certificado digital): se le deja el enlace que necesita, visible
              en cualquier modo de transporte para no ocultar los otros dos. */}
          <AeatSumariaLinks expedition={expedition} />

          {/* Goods */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">{t('expeditions.goods')} ({expedition.goods?.length || 0} {t('expeditions.items').toLowerCase()})</h2>
            <div className="space-y-4">
              {expedition.goods?.map((item, index) => (
                <div key={index} className="p-4 bg-gray-50 rounded-xl">
                  <div className="flex items-start justify-between mb-2">
                    <h3 className="font-medium">{t('expeditions.itemNumber', { number: index + 1 })}</h3>
                    <div className="flex items-center gap-3">
                      <span className="text-sm text-gray-500">
                        {item.taricCode || t('expeditions.noTaric')}
                      </span>
                      {canEditGoods && editingGoodsIndex !== index && (
                        <button
                          type="button"
                          onClick={() => setEditingGoodsIndex(index)}
                          className="text-sm text-primary-600 hover:text-primary-800 font-medium"
                        >
                          {t('common.edit')}
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-gray-700 mb-3">{item.description}</p>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
                    <div>
                      <p className="text-gray-500">{t('expeditions.origin')}</p>
                      <p className="font-medium">{item.originCountry}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">{t('expeditions.packagesLabel')}</p>
                      <p className="font-medium">
                        {item.packages?.quantity
                          ? `${item.packages.quantity} ${item.packages.type || ''}`.trim()
                          : t('expeditions.packagesMissing')}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500">{t('expeditions.netWeightLabel')}</p>
                      <p className="font-medium">{item.netWeight || '-'} kg</p>
                    </div>
                    <div>
                      <p className="text-gray-500">{t('expeditions.grossWeightLabel')}</p>
                      <p className="font-medium">{item.grossWeight || '-'} kg</p>
                    </div>
                    <div>
                      <p className="text-gray-500">{t('expeditions.value')}</p>
                      <p className="font-medium">{formatearImporte(item.invoiceValue, item.currency)}</p>
                    </div>
                  </div>
                  {/* Capa nacional espanola de la partida (IVA, impuestos
                      especiales, controles) segun la AEAT, contrastada con el
                      arancel y el IVA del expediente. */}
                  {/* En exportacion el servidor deja solo las medidas de salida
                      para el pais de destino, sin arancel ni IVA. */}
                  {/^\d{10}$/.test(item.taricCode || '') && (
                    <MedidasAeat
                      key={`${item.taricCode}-${item.originCountry}-${expedition.consignee?.address?.country || ''}`}
                      code={item.taricCode}
                      origin={item.originCountry}
                      operation={expedition.operationType}
                      destination={expedition.consignee?.address?.country}
                      compare={{ dutyRate: item.dutyRate, vatRate: item.vatRate, preferenciaElegida: preferenciaElegida(expedition.declaration, item) }}
                      onApply={canEditGoods && item._id ? (medida, grupo) => handleApplyAeatRates(item._id, medida, grupo) : undefined}
                      applying={applyingAeat === item._id}
                      onLoaded={(datos) => setMedidasAeatPorPartida((prev) => ({ ...prev, [item._id]: datos }))}
                      autoLoad={(expedition.goods?.length || 0) <= MAX_PARTIDAS_CONSULTA_AUTOMATICA && (expedition.operationType !== 'export' || /^[A-Z]{2}$/i.test(expedition.consignee?.address?.country || ''))}
                      className="mt-3"
                    />
                  )}
                  {/^\d{10}$/.test(item.taricCode || '') && (
                    <ImpuestoEspecial
                      impuesto={item.impuestoEspecial}
                      opciones={opcionesImpuestoEspecial(medidasAeatPorPartida[item._id])}
                      onSave={canEditGoods && item._id ? (datos) => handleImpuestoEspecial(item._id, datos) : undefined}
                      onRemove={canEditGoods && item._id ? () => handleImpuestoEspecial(item._id, null) : undefined}
                      saving={savingIiee === item._id}
                    />
                  )}
                  {canEditGoods && contingentes[item._id] && (
                    <ContingentePartida
                      estado={contingentes[item._id]}
                      onSave={(eleccion) => handleSaveContingente(item._id, eleccion)}
                      saving={savingContingente === item._id}
                    />
                  )}
                  {canEditGoods && codigosAdicionales[item._id] && (
                    <CodigoAdicionalPartida
                      estado={codigosAdicionales[item._id]}
                      onSave={(eleccion) => handleSaveCodigosAdicionales(item._id, eleccion)}
                      saving={savingCodigoAdicional === item._id}
                    />
                  )}
                  {canEditGoods && deforestacion[item._id] && (
                    <CertificadoDeforestacion
                      exigencia={deforestacion[item._id]}
                      documentos={item.documentosC44 || []}
                      onSave={item._id ? (documentos) => handleSaveDocumentosC44(item._id, documentos) : undefined}
                      saving={savingC44 === item._id}
                    />
                  )}
                  {/^\d{10}$/.test(item.taricCode || '') && (
                    <DocumentosC44
                      documentos={item.documentosC44 || []}
                      sugerencias={sugerenciasC44(item)}
                      {...propuestasC44(medidasAeatPorPartida[item._id], item, certificadosAeat, expedition.operationType === 'export', !!deforestacion[item._id])}
                      esExportacion={expedition.operationType === 'export'}
                      onSave={canEditGoods && item._id ? (documentos) => handleSaveDocumentosC44(item._id, documentos) : undefined}
                      saving={savingC44 === item._id}
                    />
                  )}
                  {editingGoodsIndex === index && (
                    <GoodsEditor
                      item={item}
                      index={index}
                      isSaving={savingGoods}
                      unidadSuplementaria={medidasAeatPorPartida[item._id]?.unidadSuplementaria}
                      onSave={(changes) => handleSaveGoods(index, changes)}
                      onCancel={() => setEditingGoodsIndex(null)}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Documents */}
          <div className="card">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">{t('expeditions.documents')}</h2>
              <span className="text-sm text-gray-500">
                {expedition.documents?.length || 0} {t('expeditions.uploaded')}
              </span>
            </div>

            {expedition.documents?.length > 0 ? (
              <div className="space-y-2">
                {expedition.documents.map((doc, index) => (
                  <div key={doc._id || index} className="p-3 bg-gray-50 rounded-lg">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <DocumentTextIcon className="w-5 h-5 text-gray-400" />
                        <div>
                          <p className="font-medium text-sm">{doc.originalName}</p>
                          {/* El backend guarda el tipo en `type`; `documentType` no existe. */}
                          <p className="text-xs text-gray-500">{etiquetaTipoDocumento(doc.type || doc.documentType)}</p>
                        </div>
                      </div>
                      {/* El backend guarda el estado en `status`, en minusculas.
                          Comparar `validationStatus === 'VALIDATED'` fallaba por
                          partida doble —campo y caso— y todo documento validado
                          aparecia como pendiente. */}
                      <span className={`badge ${doc.status === 'validated' ? 'badge-completed' : 'badge-pending'}`}>
                        {doc.status === 'validated' ? t('expeditions.validated') : t('expeditions.pendingValidation')}
                      </span>
                    </div>
                    {doc._id && (
                      <DocumentReader
                        expeditionId={id}
                        document={doc}
                        mercanciaPeligrosa={peligrosas[doc._id]}
                        autoRead={documentToRead === doc._id}
                        canApply={canEditGoods}
                        canDelete={canEditGoods}
                        onDeleted={(actualizado) => (actualizado ? setExpedition(actualizado) : reloadExpedition())}
                        onApplied={(actualizado) => setExpedition(actualizado)}
                        onRead={() => setDocumentToRead(null)}
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-8 text-gray-500">
                <DocumentArrowUpIcon className="w-12 h-12 mx-auto mb-3 text-gray-300" />
                <p>{t('expeditions.noDocuments')}</p>
                <p className="text-sm">{t('expeditions.clientCanUpload')}</p>
              </div>
            )}

            <FichaTecnicaRecomendada expedition={expedition} />
            <DocumentUploader expeditionId={id} onUploaded={handleDocumentUploaded} />
          </div>

          {/* La vista previa va en la columna ancha: en la lateral (unos 310 px)
              los datos del H1 se partian en varias lineas y no se podian revisar. */}
          <H1Preview h1Data={h1Result?.h1Data || expedition.declaration?.h1Data} />
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Checklist */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">{t('expeditions.documentChecklist')}</h2>
            {checklist?.checklist ? (
              <div className="space-y-2">
                {checklist.checklist.map((item, index) => (
                  <div
                    key={index}
                    className={`flex items-center gap-2 p-2 rounded-lg text-sm ${
                      item.uploaded ? 'bg-green-50 text-green-700' : 'bg-gray-50 text-gray-600'
                    }`}
                  >
                    {item.uploaded ? (
                      <CheckCircleIcon className="w-5 h-5 text-green-500" />
                    ) : (
                      <div className="w-5 h-5 border-2 border-gray-300 rounded-full" />
                    )}
                    <span>{item.name}</span>
                    {item.required && !item.uploaded && (
                      <span className="text-xs text-red-500 ml-auto">{t('expeditions.required')}</span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-500 text-sm">{t('expeditions.loadingChecklist')}</p>
            )}
          </div>

          {/* Transport Info */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">{t('expeditions.transport')}</h2>
            <div className="space-y-3">
              <div>
                <p className="text-sm text-gray-500">{t('expeditions.modeLabel')}</p>
                {/* Prueba e2e 17/11/2026: salia «Maritime» sin traducir. */}
                <p className="font-medium">{t(`expeditions.${expedition.transportMode}`, expedition.transportMode)}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">{t('expeditions.incoterm')}</p>
                <p className="font-medium">{expedition.incoterm?.code} {expedition.incoterm?.place}</p>
              </div>
              {expedition.transport?.documentNumber && (
                <div>
                  <p className="text-sm text-gray-500">{t('expeditions.transportDoc')}</p>
                  <p className="font-medium">{expedition.transport.documentNumber}</p>
                </div>
              )}
              {expedition.transport?.containers?.length > 0 && (
                <div>
                  <p className="text-sm text-gray-500">{t('docReading.field.containers')}</p>
                  <ul className="font-medium">
                    {expedition.transport.containers.map((c, i) => (
                      <li key={i}>{c.number || '—'}{c.sealNumber ? ` · ${t('expeditions.seals')}: ${c.sealNumber}` : ''}</li>
                    ))}
                  </ul>
                </div>
              )}
              {expedition.transport?.carrier && (
                <div>
                  <p className="text-sm text-gray-500">{t('expeditions.carrier')}</p>
                  <p className="font-medium">{expedition.transport.carrier}</p>
                </div>
              )}
            </div>
          </div>

          {/* H1 Generation Result */}
          {(h1Result || expedition.declaration?.xmlContent) && (
            <div className="card border-2 border-green-200 bg-green-50">
              <h2 className="text-lg font-semibold mb-4 text-green-800">{t(esAes ? 'expeditions.aesGenerated' : 'expeditions.h1Generated')}</h2>

              <div className="space-y-3 text-sm">
                <div>
                  <p className="text-gray-500">{t('expeditions.lrn')}</p>
                  <p className="font-medium font-mono text-xs">{h1Result?.declaration?.lrn || expedition.declaration?.lrn}</p>
                </div>
                <div>
                  <p className="text-gray-500">{t('expeditions.declarationType')}</p>
                  <p className="font-medium">{t(esAes ? 'declarations.aesExport' : 'expeditions.h1Import')}</p>
                </div>
                <div>
                  <p className="text-gray-500">{t('expeditions.customsOffice')}</p>
                  <p className="font-medium">{h1Result?.declaration?.customsOffice || expedition.declaration?.customsOffice}</p>
                </div>
                <div>
                  <p className="text-gray-500">{t('expeditions.regime')}</p>
                  <p className="font-medium">{esAes ? regimenAes : `${h1Result?.declaration?.regime || expedition.declaration?.regime || '40'} - ${t('expeditions.freeCirculation')}`}</p>
                </div>
                {!esAes && (
                  <div>
                    <p className="text-gray-500">{t('expeditions.preference')}</p>
                    <p className="font-medium">{h1Result?.declaration?.preference || expedition.declaration?.preference || '100'}</p>
                  </div>
                )}
                <div>
                  <p className="text-gray-500">{t('common.status')}</p>
                  <span className="px-2 py-1 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800">
                    {estadoDeclaracion(expedition.declaration?.status, t)}
                  </span>
                </div>
              </div>

              {h1Result?.summary && (
                <div className="mt-4 p-3 bg-white rounded-lg border">
                  <p className="text-gray-700 font-medium text-sm mb-2">{t('expeditions.summaryLabel')}</p>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-gray-500">{t('expeditions.items')}:</span>
                      <span className="ml-1 font-medium">{h1Result.summary.totalItems}</span>
                    </div>
                    <div>
                      <span className="text-gray-500">{t('expeditions.totalPackages')}:</span>
                      <span className="ml-1 font-medium">{h1Result.summary.totalPackages}</span>
                    </div>
                    <div>
                      <span className="text-gray-500">{t('expeditions.totalGrossWeight')}:</span>
                      <span className="ml-1 font-medium">{h1Result.summary.totalGrossWeight?.toLocaleString('es-ES')} kg</span>
                    </div>
                    <div>
                      <span className="text-gray-500">{t('expeditions.totalValue')}:</span>
                      {/* El backend envia invoiceValue; totalValue no existe y el valor salia en blanco. */}
                      <span className="ml-1 font-medium">{formatearImporte(h1Result.summary.invoiceValue ?? h1Result.summary.totalValue, h1Result.summary.invoiceCurrency || 'EUR')}</span>
                    </div>
                  </div>
                </div>
              )}

              {h1Result?.declaration && (
                <RevisionIA expeditionId={id} tipo="H1" version={h1Result.declaration.declarationDate} />
              )}

              {h1Result?.warnings && h1Result.warnings.length > 0 && (
                <div className="mt-4 p-3 bg-yellow-100 rounded-lg">
                  <p className="text-yellow-800 font-medium text-sm mb-1">{t('expeditions.warnings')}:</p>
                  <ul className="text-yellow-700 text-xs list-disc list-inside">
                    {h1Result.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}

              {/* XML Preview */}
              {(h1Result?.xml || expedition.declaration?.xmlContent) && (
                <div className="mt-4">
                  <p className="text-gray-600 font-medium text-sm mb-2">{t(expedition.declaration?.h1Data?.servicio === 'CC415AV1' ? 'expeditions.xmlForAeatCau' : 'expeditions.xmlForAeat')}</p>
                  <pre className="text-xs bg-gray-900 text-green-400 p-3 rounded-lg overflow-auto max-h-64 font-mono">
                    {(h1Result?.xml || expedition.declaration?.xmlContent)?.substring(0, 2000)}
                    {(h1Result?.xml || expedition.declaration?.xmlContent)?.length > 2000 && `\n\n${t('expeditions.xmlTruncated')}`}
                  </pre>
                </div>
              )}

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  onClick={() => {
                    const xml = h1Result?.xml || expedition.declaration?.xmlContent
                    const blob = new Blob([xml], { type: 'application/xml' })
                    const url = window.URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `${esAes ? 'AES' : 'H1'}_${expedition.expeditionId}_${expedition.declaration?.lrn || 'draft'}.xml`
                    a.click()
                    window.URL.revokeObjectURL(url)
                    toast.success(t('expeditions.xmlDownloaded'))
                  }}
                  className="btn-success text-sm flex items-center gap-1"
                >
                  <DocumentTextIcon className="w-4 h-4" />
                  {t('expeditions.downloadXml')}
                </button>
                {!esAes && <button
                  onClick={() => {
                    const dataStr = JSON.stringify(h1Result?.h1Data || expedition.declaration?.h1Data, null, 2)
                    const blob = new Blob([dataStr], { type: 'application/json' })
                    const url = window.URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `H1_${expedition.expeditionId}_data.json`
                    a.click()
                    window.URL.revokeObjectURL(url)
                  }}
                  className="btn-secondary text-sm"
                >
                  {t('expeditions.downloadJson')}
                </button>}
              </div>

              {/* Boton Enviar a AEAT */}
              {expedition.declaration?.status === 'draft' && (
                <div className="mt-4 pt-4 border-t border-green-200">
                  {expedition.declaration?.type !== 'AES' && (
                    <ModoPresentacionH1 valor={modoPresentacion} onCambio={setModoPresentacion} disabled={submittingToAEAT} />
                  )}
                  {expedition.declaration?.type === 'AES' && (
                    <AesDatosSalida
                      key={`${expedition.declaration?.officeOfExit || ''}|${expedition.declaration?.goodsLocation || ''}`}
                      expedition={expedition}
                      onGuardado={async () => {
                        const recargado = await expeditionsAPI.get(id)
                        setExpedition(recargado.data?.data || recargado.data)
                      }}
                    />
                  )}
                  <button
                    onClick={() => handleSubmitToAEAT()}
                    disabled={submittingToAEAT}
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-3 px-4 rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                  >
                    <CloudArrowUpIcon className="w-5 h-5" />
                    {submittingToAEAT ? t('expeditions.submittingToAeat') : t('expeditions.submitToAeat')}
                  </button>
                  <p className="text-xs text-gray-500 mt-2 text-center">
                    {t('expeditions.demoMode')}
                  </p>
                  {faltanPresentar && (
                    <FaltanParaPresentar tipo={faltanPresentar.tipo} faltan={faltanPresentar.faltan} onCerrar={() => setFaltanPresentar(null)} />
                  )}
                  {rechazoAeat && (
                    <RechazoAeat mensaje={rechazoAeat.mensaje} errores={rechazoAeat.errores} onCerrar={() => setRechazoAeat(null)} />
                  )}
                </div>
              )}
            </div>
          )}

          {/* AEAT Submission Result */}
          {(aeatResult || expedition.declaration?.mrn) && (
            <div className={`card border-2 ${
              expedition.declaration?.channel === 'green' ? 'border-green-400 bg-green-50' :
              expedition.declaration?.channel === 'orange' ? 'border-orange-400 bg-orange-50' :
              expedition.declaration?.channel === 'red' ? 'border-red-400 bg-red-50' :
              'border-blue-200 bg-blue-50'
            }`}>
              <h2 className={`text-lg font-semibold mb-4 ${
                expedition.declaration?.channel === 'green' ? 'text-green-800' :
                expedition.declaration?.channel === 'orange' ? 'text-orange-800' :
                expedition.declaration?.channel === 'red' ? 'text-red-800' :
                'text-blue-800'
              }`}>
                {t('expeditions.aeatResponse')}
              </h2>

              <div className="space-y-3 text-sm">
                <div>
                  <p className="text-gray-500">{t('expeditions.mrnLabel')}</p>
                  <p className="font-mono font-bold text-lg">{aeatResult?.mrn || expedition.declaration?.mrn}</p>
                </div>

                <div>
                  <p className="text-gray-500">{t('expeditions.inspectionChannel')}</p>
                  <span className={`inline-block px-3 py-1 rounded-full text-sm font-bold ${infoCanal(expedition.declaration?.channel).clase}`}>
                    {t(infoCanal(expedition.declaration?.channel).etiqueta)}
                  </span>
                </div>

                <div>
                  <p className="text-gray-500">{t('common.status')}</p>
                  <p className="font-medium">{t(expedition.operationType === 'export' && expedition.declaration?.channel === 'green'
                    ? 'channels.levanteCanExit'
                    : infoCanal(expedition.declaration?.channel).estado)}</p>
                </div>

                {expedition.declaration?.aeatResponse?.liquidacion?.totalAPagar != null && (
                  <div>
                    <p className="text-gray-500">{t('expeditions.aeatTotalAssessed')}</p>
                    <p className="font-medium">{formatearImporte(expedition.declaration.aeatResponse.liquidacion.totalAPagar, 'EUR')}</p>
                  </div>
                )}

                {expedition.declaration?.levanteDate && (
                  <div>
                    <p className="text-gray-500">{t('expeditions.releaseDate')}</p>
                    <p className="font-medium">{new Date(expedition.declaration.levanteDate).toLocaleString('es-ES')}</p>
                  </div>
                )}

                {aeatResult?.duties && (
                  <div className="mt-3 p-3 bg-white rounded-lg border">
                    <p className="font-medium text-gray-700 mb-2">{t('expeditions.estimatedSettlement')}</p>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-gray-500">{t('expeditions.duties')}:</span>
                        <span className="ml-1 font-medium">{aeatResult.duties.dutyAmount?.toLocaleString('es-ES')} EUR</span>
                      </div>
                      <div>
                        <span className="text-gray-500">{t('expeditions.vat')}:</span>
                        <span className="ml-1 font-medium">{aeatResult.duties.vatAmount?.toLocaleString('es-ES')} EUR</span>
                      </div>
                      <div className="col-span-2 pt-1 border-t">
                        <span className="text-gray-700 font-medium">{t('common.total')}:</span>
                        <span className="ml-1 font-bold">{aeatResult.duties.totalAmount?.toLocaleString('es-ES')} EUR</span>
                      </div>
                    </div>
                  </div>
                )}

                {aeatResult?.simulated && (
                  <p className="text-xs text-gray-500 italic mt-2">
                    {t('expeditions.simulatedResponse')}
                  </p>
                )}
              </div>
              <AnuladaPorLaAduana expedition={expedition} onMarcada={reloadExpedition} />
            </div>
          )}

          {/* AES: salida de la UE según los avisos de la bandeja de la AEAT */}
          <AesResultadoSalida expedition={expedition} />

          {/* Channel Status - Shown when declaration has channel */}
          {expedition.declaration?.channel && (
            <ChannelStatus
              expeditionId={id}
              channel={expedition.declaration.channel}
              onStatusChange={() => {
                expeditionsAPI.get(id).then(resp => {
                  const data = resp.data?.data || resp.data
                  setExpedition(data)
                })
              }}
            />
          )}

          {/* Requirements AEAT - Shown when declaration is submitted */}
          {expedition.declaration?.mrn && (
            <div className="card">
              <RequirementManager
                expeditionId={id}
                onRequirementChange={() => {
                  // Refresh expedition data when requirements change
                  expeditionsAPI.get(id).then(resp => {
                    const data = resp.data?.data || resp.data
                    setExpedition(data)
                  })
                }}
              />
            </div>
          )}

          {/* Paraduanero Controls - SOIVRE, MAPA, Sanidad, MITERD */}
          <div className="card">
            <ParaduaneroManager
              expeditionId={id}
              onControlsChange={() => {
                expeditionsAPI.get(id).then(resp => {
                  const data = resp.data?.data || resp.data
                  setExpedition(data)
                })
              }}
            />
          </div>

          {/* Actions */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">{t('expeditions.actions')}</h2>
            <div className="space-y-2">
              <Link
                to={`/classification?expedition=${id}`}
                className="w-full btn-secondary text-center block"
              >
                {t('expeditions.classifyTaric')}
              </Link>
              <Link
                to={`/calculator?expedition=${id}`}
                className="w-full btn-secondary text-center block"
              >
                {t('expeditions.calculateDuties')}
              </Link>
              {expedition.declaration?.h1Data && (
                <button
                  onClick={handleExportXML}
                  className="w-full btn-success"
                >
                  {t('expeditions.downloadXmlH1')}
                </button>
              )}
              <button
                onClick={async () => {
                  try {
                    const response = await declarationsAPI.downloadPDF(id)
                    const blob = new Blob([response.data], { type: 'application/pdf' })
                    const url = window.URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `H1_${expedition.expeditionId}.pdf`
                    a.click()
                    window.URL.revokeObjectURL(url)
                    toast.success(t('expeditions.pdfDownloaded'))
                  } catch { toast.error(t('expeditions.pdfError')) }
                }}
                className="w-full btn-primary flex items-center justify-center gap-2"
              >
                <DocumentTextIcon className="w-4 h-4" />
                {t('expeditions.downloadPdf')}
              </button>
              <button
                onClick={async () => {
                  try {
                    const response = await declarationsAPI.downloadSummaryPDF(id)
                    const blob = new Blob([response.data], { type: 'application/pdf' })
                    const url = window.URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `Resumen_${expedition.expeditionId}.pdf`
                    a.click()
                    window.URL.revokeObjectURL(url)
                    toast.success(t('expeditions.summaryPdfDownloaded'))
                  } catch { toast.error(t('expeditions.summaryPdfError')) }
                }}
                className="w-full btn-secondary flex items-center justify-center gap-2"
              >
                <DocumentTextIcon className="w-4 h-4" />
                {t('expeditions.summaryPdf')}
              </button>
            </div>
          </div>

          {/* Timeline */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">{t('expeditions.timeline')}</h2>
            <div className="space-y-3">
              {expedition.timeline?.slice(-5).reverse().map((event, index) => (
                <div key={index} className="flex gap-3 text-sm">
                  <div className="w-2 h-2 mt-1.5 rounded-full bg-luci" />
                  <div>
                    <p className="font-medium">{textoEvento(event, t)}</p>
                    <p className="text-gray-500 text-xs">
                      {new Date(event.timestamp).toLocaleString('es-ES')}
                      {autorEvento(event) && ` · ${autorEvento(event)}`}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Portal Link Modal */}
      {showPortalModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full mx-4 p-6">
            <div className="flex items-center gap-3 mb-4">
              <LinkIcon className="h-8 w-8 text-luci" />
              <h3 className="text-xl font-bold">{t('expeditions.portalLinkTitle')}</h3>
            </div>

            <p className="text-gray-600 mb-4">
              {t('expeditions.portalLinkDescription')}
            </p>

            <div className="bg-gray-100 p-4 rounded-lg mb-4">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={portalLink || ''}
                  className="flex-1 bg-transparent text-sm font-mono border-none focus:outline-none"
                />
                <button
                  onClick={() => copyToClipboard(portalLink)}
                  className="p-2 hover:bg-gray-200 rounded-lg transition-colors"
                  title={t('expeditions.copyLink')}
                >
                  <ClipboardDocumentIcon className="h-5 w-5 text-gray-600" />
                </button>
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => copyToClipboard(portalLink)}
                className="flex-1 btn-primary flex items-center justify-center gap-2"
              >
                <ClipboardDocumentIcon className="h-5 w-5" />
                {t('expeditions.copyLink')}
              </button>
              <a
                href={hrefSeguro(portalLink)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 btn-secondary flex items-center justify-center gap-2"
              >
                <LinkIcon className="h-5 w-5" />
                {t('expeditions.openPortal')}
              </a>
            </div>

            <div className="mt-4 p-3 bg-blue-50 rounded-lg">
              <p className="text-sm text-blue-700">
                <strong>{t('common.notes') || 'Nota'}:</strong> {t('expeditions.portalNote')}
              </p>
            </div>

            <button
              onClick={() => setShowPortalModal(false)}
              className="w-full mt-4 py-2 text-gray-500 hover:text-gray-700"
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      )}

      {/* AI Panel Modal */}
      {showAIPanel && (
        <ExpeditionAIPanel
          expedition={expedition}
          onClose={() => setShowAIPanel(false)}
          onRefresh={() => {
            expeditionsAPI.get(id).then(resp => {
              const data = resp.data?.data || resp.data
              setExpedition(data)
            })
          }}
        />
      )}
    </div>
  )
}
