import React, { useState, useEffect } from 'react'
import { paraduaneroAPI } from '../../services/api'
import toast from 'react-hot-toast'
import { useTranslation } from 'react-i18next'
import MedidasOficialesTaric from './MedidasOficialesTaric'
import {
  ShieldCheckIcon,
  DocumentCheckIcon,
  ClockIcon,
  CheckCircleIcon,
  XCircleIcon,
  ExclamationTriangleIcon,
  ArrowPathIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  BeakerIcon,
  TruckIcon,
  DocumentPlusIcon,
  CalendarDaysIcon
} from '@heroicons/react/24/outline'

// Configuracion de tipos de control
const CONTROL_TYPES = {
  SOIVRE: {
    label: 'SOIVRE',
    fullName: 'Servicio Oficial de Inspección',
    color: 'blue',
    bgLight: 'bg-blue-50',
    borderColor: 'border-blue-200',
    textColor: 'text-blue-700',
    icon: ShieldCheckIcon,
    description: 'Seguridad de productos, RoHS/RAEE y calidad comercial'
  },
  MAPA: {
    label: 'MAPA',
    fullName: 'Ministerio de Agricultura',
    color: 'green',
    bgLight: 'bg-green-50',
    borderColor: 'border-green-200',
    textColor: 'text-green-700',
    icon: BeakerIcon,
    description: 'Control veterinario, fitosanitario, alimentos y piensos'
  },
  SANIDAD: {
    label: 'SANIDAD',
    fullName: 'Sanidad Exterior',
    color: 'red',
    bgLight: 'bg-red-50',
    borderColor: 'border-red-200',
    textColor: 'text-red-700',
    icon: DocumentCheckIcon,
    description: 'Productos de origen humano y alimentos no animales para exportar'
  },
  MITERD: {
    label: 'MITERD',
    fullName: 'Transición Ecológica',
    color: 'purple',
    bgLight: 'bg-purple-50',
    borderColor: 'border-purple-200',
    textColor: 'text-purple-700',
    icon: ExclamationTriangleIcon,
    description: 'CITES, residuos, químicos REACH'
  },
  AEMPS: {
    label: 'AEMPS',
    fullName: 'Agencia del Medicamento',
    color: 'indigo',
    bgLight: 'bg-indigo-50',
    borderColor: 'border-indigo-200',
    textColor: 'text-indigo-700',
    icon: BeakerIcon,
    description: 'Medicamentos, productos sanitarios y cosméticos'
  },
  AESAN: {
    label: 'AESAN',
    fullName: 'Seguridad Alimentaria',
    color: 'orange',
    bgLight: 'bg-orange-50',
    borderColor: 'border-orange-200',
    textColor: 'text-orange-700',
    icon: DocumentCheckIcon,
    description: 'Seguridad alimentaria'
  },
  INTERIOR: {
    label: 'INTERIOR',
    fullName: 'Ministerio del Interior',
    color: 'indigo',
    bgLight: 'bg-indigo-50',
    borderColor: 'border-indigo-200',
    textColor: 'text-indigo-700',
    icon: ExclamationTriangleIcon,
    description: 'Precursores de explosivos y pirotecnia'
  },
  AEAT: {
    label: 'AEAT',
    fullName: 'Departamento de Aduanas e Impuestos Especiales',
    color: 'purple',
    bgLight: 'bg-purple-50',
    borderColor: 'border-purple-200',
    textColor: 'text-purple-700',
    icon: ExclamationTriangleIcon,
    description: 'Precursores de drogas'
  }
}

// Nombre en pantalla de cada subtipo del modelo ParaduaneroControl: la prueba
// falla si el servidor puede crear uno que no este aqui.
const SUBTIPOS = {
  industrial_products: 'Productos industriales',
  toys: 'Juguetes',
  electrical: 'Material eléctrico',
  ppe: 'Equipos de protección individual',
  textiles: 'Productos textiles',
  machinery: 'Maquinaria',
  rohs_raee: 'RoHS y RAEE',
  rohs_raee_com: 'RoHS y RAEE (solo si es un aparato eléctrico o electrónico)',
  cites_flora: 'CITES: flora protegida',
  cites_fauna: 'CITES: fauna protegida',
  waste: 'Residuos y aparatos usados',
  chemicals_reach: 'Productos químicos (REACH)',
  ozone_depleting: 'Sustancias que agotan la capa de ozono',
  f_gases: 'Gases fluorados',
  other: 'Otros controles',
  commercial_quality: 'Calidad comercial',
  food_safety: 'Seguridad alimentaria',
  veterinary: 'Control veterinario',
  phytosanitary: 'Control fitosanitario',
  animal_feed: 'Piensos',
  explosive_precursors: 'Precursores de explosivos',
  drug_precursors: 'Precursores de drogas',
  pyrotechnics: 'Pirotecnia',
  cosmetics: 'Cosméticos',
  pharmaceuticals: 'Medicamentos',
  medical_devices: 'Productos sanitarios'
}

// Solo se ensena el codigo si es un certificado del TARIC (casilla 44): los
// demas documentos llevan una clave interna que podria tomarse por oficial.
const CODIGO_OFICIAL = /^[A-Z]\d{3}$/

// Estados con colores
const STATUS_CONFIG = {
  pending: { label: 'Pendiente', color: 'gray', icon: ClockIcon },
  documents_required: { label: 'Docs. requeridos', color: 'yellow', icon: DocumentPlusIcon },
  documents_submitted: { label: 'Docs. enviados', color: 'blue', icon: DocumentCheckIcon },
  inspection_pending: { label: 'Insp. pendiente', color: 'orange', icon: CalendarDaysIcon },
  inspection_scheduled: { label: 'Insp. programada', color: 'indigo', icon: CalendarDaysIcon },
  under_inspection: { label: 'En inspección', color: 'purple', icon: BeakerIcon },
  lab_analysis: { label: 'En laboratorio', color: 'pink', icon: BeakerIcon },
  treatment_required: { label: 'Req. tratamiento', color: 'red', icon: ExclamationTriangleIcon },
  approved: { label: 'Aprobado', color: 'green', icon: CheckCircleIcon },
  conditional: { label: 'Condicional', color: 'lime', icon: CheckCircleIcon },
  rejected: { label: 'Rechazado', color: 'red', icon: XCircleIcon },
  cancelled: { label: 'Cancelado', color: 'gray', icon: XCircleIcon }
}

const ESTADO_PROHIBIDO = { label: 'Prohibido', color: 'red', icon: XCircleIcon }

// Los controles creados antes de guardar el motivo lo llevan en su primer evento:
// «Control MAPA creado - PROHIBIDO: ...».
const motivoDe = (control) => control.reason ||
  control.timeline?.find((e) => e.action === 'control_created')?.description?.split(/ creado - (.*)/s)[1] || ''

const estaProhibido = (control) => Boolean(control.prohibited) || motivoDe(control).startsWith('PROHIBIDO')

const partidasDe = (goods = []) => goods.map((g) => g.itemNumber).filter(Boolean).join(', ')

export default function ParaduaneroManager({ expeditionId, onControlsChange }) {
  const { t } = useTranslation()
  const [controls, setControls] = useState([])
  const [analysis, setAnalysis] = useState(null)
  const [loading, setLoading] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [expandedControl, setExpandedControl] = useState(null)

  useEffect(() => {
    if (expeditionId) {
      loadControls()
    }
  }, [expeditionId])

  const loadControls = async () => {
    try {
      setLoading(true)
      const response = await paraduaneroAPI.getByExpedition(expeditionId)
      const existentes = response.data?.data || []
      setControls(existentes)
      // Sin controles creados, el analisis se lanza solo: el agente no tenia
      // forma de saber que debia pulsar «Analizar» para ver si procedia alguno.
      if (existentes.length === 0) {
        analizar({ silencioso: true })
      }
    } catch (error) {
      console.error('Error loading controls:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleAnalyze = () => analizar({ silencioso: false })

  const analizar = async ({ silencioso }) => {
    setAnalyzing(true)
    try {
      const response = await paraduaneroAPI.analyze(expeditionId)
      setAnalysis(response.data?.data)
      if (silencioso) return
      if (response.data?.data?.controlsRequired === 0) {
        toast('No se han encontrado controles para estos códigos. Compruebe las medidas en la AEAT.')
      } else {
        toast.success(`Se detectaron ${response.data?.data?.controlsRequired} controles necesarios`)
      }
    } catch (error) {
      // En el analisis automatico no se molesta con un error: el boton sigue ahi.
      if (!silencioso) toast.error('Error al analizar expediente')
    } finally {
      setAnalyzing(false)
    }
  }

  // Con el analisis ya hecho no se pide «pulse Analizar»: se dice que resulto.
  const mensajeSinControles = !analysis
    ? 'Pulse "Analizar" para detectar si se requieren controles'
    : analysis.controlsRequired > 0
      ? 'Use «Crear Controles» para darlos de alta en el expediente'
      : 'El análisis no ha encontrado controles para estos códigos. No sustituye a la consulta de medidas en la AEAT.'

  const handleCreateControls = async () => {
    setCreating(true)
    try {
      const response = await paraduaneroAPI.createControls(expeditionId)
      const created = response.data?.data || []
      toast.success(`${created.length} control(es) creado(s)`)
      setAnalysis(null)
      loadControls()
      onControlsChange?.()
    } catch (error) {
      toast.error(error.response?.data?.error || 'Error al crear controles')
    } finally {
      setCreating(false)
    }
  }

  const handleMarkDocumentProvided = async (controlId, docCode) => {
    try {
      await paraduaneroAPI.provideDocument(controlId, docCode, { documentId: null })
      toast.success('Documento marcado como proporcionado')
      loadControls()
    } catch (error) {
      toast.error('Error al marcar documento')
    }
  }

  const handleChangeStatus = async (controlId, newStatus, reason = '') => {
    try {
      await paraduaneroAPI.changeStatus(controlId, { status: newStatus, reason })
      toast.success('Estado actualizado')
      loadControls()
      onControlsChange?.()
    } catch (error) {
      toast.error('Error al cambiar estado')
    }
  }

  const toggleExpand = (controlId) => {
    setExpandedControl(expandedControl === controlId ? null : controlId)
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShieldCheckIcon className="h-5 w-5 text-gray-600" />
          <h3 className="font-semibold text-gray-900">Controles Paraduaneros</h3>
          {controls.length > 0 && (
            <span className="px-2 py-0.5 text-xs bg-gray-100 rounded-full">
              {controls.length}
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <button
            onClick={loadControls}
            className="p-2 text-gray-500 hover:text-gray-700 rounded-lg hover:bg-gray-100"
            title="Actualizar"
          >
            <ArrowPathIcon className="h-4 w-4" />
          </button>
          <button
            onClick={handleAnalyze}
            disabled={analyzing}
            className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {analyzing ? 'Analizando...' : 'Analizar'}
          </button>
        </div>
      </div>

      {/* Resultado del analisis */}
      {analysis && analysis.controlsRequired > 0 && (
        <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          {/* Apilado: el panel vive en la columna lateral y, en fila, el motivo
              quedaba en columnas de una palabra y el boton se salia del panel. */}
          <p className="font-medium text-yellow-800">
            Se requieren {analysis.controlsRequired} control(es) paraduanero(s)
          </p>
          <ul className="mt-2 space-y-3 text-sm text-yellow-700">
            {analysis.controls?.map((ctrl, idx) => (
              <li key={idx}>
                <p className="flex items-center gap-2 font-medium">
                  <span className={`w-2 h-2 rounded-full bg-${CONTROL_TYPES[ctrl.controlType]?.color || 'gray'}-500`} />
                  {ctrl.controlType}
                </p>
                {partidasDe(ctrl.affectedGoods) && <p className="mt-1">Partida: {partidasDe(ctrl.affectedGoods)}</p>}
                <p className="mt-1">{ctrl.reason}</p>
                {ctrl.notes && <p className="mt-1 text-yellow-800 italic">{ctrl.notes}</p>}
              </li>
            ))}
          </ul>
          <button
            onClick={handleCreateControls}
            disabled={creating}
            className="mt-3 w-full px-4 py-2 bg-yellow-600 text-white rounded-lg hover:bg-yellow-700 disabled:opacity-50"
          >
            {creating ? 'Creando...' : 'Crear Controles'}
          </button>
        </div>
      )}

      {/* Medidas de control de la UE por partida, con sus certificados (TARIC oficial) */}
      {analysis && <MedidasOficialesTaric partidas={analysis.officialMeasures || []} exportacion={analysis.operationType === 'export'} />}

      {/* Lista de controles existentes */}
      {controls.length === 0 ? (
        <div className="p-6 text-center bg-gray-50 rounded-lg">
          <TruckIcon className="h-10 w-10 mx-auto text-gray-300 mb-2" />
          <p className="text-gray-500">
            {analysis ? 'Todavía no hay controles creados' : 'No hay controles paraduaneros'}
          </p>
          <p className="text-sm text-gray-400">
            {mensajeSinControles}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {controls.map((control) => {
            const typeConfig = CONTROL_TYPES[control.controlType] || CONTROL_TYPES.SOIVRE
            const motivo = motivoDe(control)
            const prohibido = estaProhibido(control)
            const sinResolver = !['approved', 'conditional', 'rejected', 'cancelled'].includes(control.status)
            const statusConfig = prohibido && sinResolver
              ? ESTADO_PROHIBIDO
              : STATUS_CONFIG[control.status] || STATUS_CONFIG.pending
            const StatusIcon = statusConfig.icon
            const TypeIcon = typeConfig.icon
            const isExpanded = expandedControl === control._id

            return (
              <div
                key={control._id}
                className={`border rounded-lg overflow-hidden ${typeConfig.borderColor}`}
              >
                {/* Cabecera del control */}
                <div
                  className={`p-4 ${typeConfig.bgLight} cursor-pointer`}
                  onClick={() => toggleExpand(control._id)}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className={`p-2 rounded-lg bg-${typeConfig.color}-100`}>
                        <TypeIcon className={`h-5 w-5 ${typeConfig.textColor}`} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className={`font-semibold ${typeConfig.textColor}`}>
                            {typeConfig.label}
                          </span>
                          <span className="text-xs text-gray-500">
                            {control.controlNumber}
                          </span>
                        </div>
                        <p className="text-sm text-gray-600">
                          {SUBTIPOS[control.subType] || SUBTIPOS.other}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-${statusConfig.color}-100 text-${statusConfig.color}-800`}>
                        <StatusIcon className="h-3.5 w-3.5" />
                        {statusConfig.label}
                      </span>
                      {isExpanded ? (
                        <ChevronUpIcon className="h-5 w-5 text-gray-400" />
                      ) : (
                        <ChevronDownIcon className="h-5 w-5 text-gray-400" />
                      )}
                    </div>
                  </div>

                  {/* Barra de progreso */}
                  {!['approved', 'rejected', 'cancelled'].includes(control.status) && (
                    <div className="mt-3">
                      <div className="h-1.5 bg-white rounded-full overflow-hidden">
                        <div
                          className={`h-full bg-${typeConfig.color}-500`}
                          style={{ width: `${control.progress || 0}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Contenido expandido */}
                {isExpanded && (
                  <div className="p-4 bg-white border-t space-y-4">
                    {/* Motivo y nota del analisis */}
                    {(motivo || control.notes) && (
                      <div className={`p-3 rounded-lg text-sm border ${prohibido ? 'bg-red-50 border-red-200 text-red-800' : 'bg-yellow-50 border-yellow-200 text-yellow-800'}`}>
                        {motivo && <p className={prohibido ? 'font-medium' : ''}>{motivo}</p>}
                        {control.notes && <p className={motivo ? 'mt-1' : ''}>{control.notes}</p>}
                      </div>
                    )}

                    {/* Mercancias afectadas */}
                    {control.affectedGoods?.length > 0 && (
                      <div>
                        <p className="text-sm font-medium text-gray-700 mb-2">Mercancías afectadas:</p>
                        <div className="text-sm text-gray-600 space-y-1">
                          {control.affectedGoods.map((good, idx) => (
                            <div key={idx} className="flex items-center gap-2">
                              <span className="font-mono text-xs bg-gray-100 px-1.5 rounded">
                                {good.taricCode}
                              </span>
                              <span>{good.description}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Documentos requeridos */}
                    {control.requiredDocuments?.length > 0 && (
                      <div>
                        <p className="text-sm font-medium text-gray-700 mb-2">Documentos requeridos:</p>
                        <div className="space-y-2">
                          {control.requiredDocuments.map((doc) => (
                            <div
                              key={doc._id}
                              className="flex items-center justify-between p-2 bg-gray-50 rounded"
                            >
                              <div className="flex items-center gap-2">
                                {doc.provided ? (
                                  <CheckCircleIcon className="h-5 w-5 text-green-500" />
                                ) : (
                                  <div className="w-5 h-5 border-2 border-gray-300 rounded" />
                                )}
                                <div>
                                  <span className="text-sm font-medium">{doc.name}</span>
                                  {CODIGO_OFICIAL.test(doc.code) && (
                                    <span className="text-xs text-gray-500 ml-2">({doc.code})</span>
                                  )}
                                  {doc.mandatory && (
                                    <span className="text-xs text-red-500 ml-1">*</span>
                                  )}
                                </div>
                              </div>
                              {!doc.provided && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleMarkDocumentProvided(control._id, doc.code)
                                  }}
                                  className="text-xs text-blue-600 hover:text-blue-700"
                                >
                                  Marcar proporcionado
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Inspeccion */}
                    {control.inspection?.required && (
                      <div className="p-3 bg-orange-50 rounded-lg">
                        <p className="text-sm font-medium text-orange-800 mb-2">
                          Inspección requerida
                        </p>
                        {control.inspection.scheduled ? (
                          <div className="text-sm text-orange-700 space-y-1">
                            <p>Fecha: {new Date(control.inspection.scheduledDate).toLocaleDateString('es-ES')}</p>
                            <p>Hora: {control.inspection.scheduledTime}</p>
                            <p>Lugar: {control.inspection.location?.name}</p>
                          </div>
                        ) : (
                          <p className="text-sm text-orange-600">
                            Pendiente de programar
                          </p>
                        )}
                      </div>
                    )}

                    {/* Deadline */}
                    {control.deadline && !['approved', 'rejected'].includes(control.status) && (
                      <div className={`text-sm ${control.isOverdue ? 'text-red-600' : 'text-gray-500'}`}>
                        <CalendarDaysIcon className="h-4 w-4 inline mr-1" />
                        Vence: {new Date(control.deadline).toLocaleDateString('es-ES')}
                        {control.daysUntilDeadline !== null && (
                          <span className="ml-1">
                            ({control.daysUntilDeadline > 0 ? `${control.daysUntilDeadline} días` : 'Vencido'})
                          </span>
                        )}
                      </div>
                    )}

                    {/* Certificado emitido */}
                    {control.certificate?.issued && (
                      <div className="p-3 bg-green-50 rounded-lg">
                        <p className="text-sm font-medium text-green-800">
                          Certificado emitido: {control.certificate.certificateNumber}
                        </p>
                        <p className="text-xs text-green-600">
                          Válido hasta: {new Date(control.certificate.validUntil).toLocaleDateString('es-ES')}
                        </p>
                      </div>
                    )}

                    {/* Acciones rapidas */}
                    {!['approved', 'rejected', 'cancelled'].includes(control.status) && (
                      <div className="flex gap-2 pt-2 border-t">
                        {/* Una prohibicion no se aprueba (el servidor tambien lo rechaza) */}
                        {!prohibido && <button
                          onClick={(e) => {
                            e.stopPropagation()
                            handleChangeStatus(control._id, 'approved', 'Aprobado manualmente')
                          }}
                          className="px-3 py-1.5 text-xs bg-green-600 text-white rounded hover:bg-green-700"
                        >
                          Aprobar
                        </button>}
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            handleChangeStatus(control._id, 'rejected', 'Rechazado')
                          }}
                          className="px-3 py-1.5 text-xs bg-red-600 text-white rounded hover:bg-red-700"
                        >
                          Rechazar
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Leyenda */}
      <div className="mt-4 p-3 bg-gray-50 rounded-lg">
        <p className="text-xs font-medium text-gray-600 mb-2">Tipos de control:</p>
        <div className="flex flex-wrap gap-3 text-xs">
          {Object.entries(CONTROL_TYPES).map(([key, config]) => (
            <div key={key} className="flex items-center gap-1">
              <div className={`w-2 h-2 rounded-full bg-${config.color}-500`} />
              <span className="text-gray-600">{config.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
