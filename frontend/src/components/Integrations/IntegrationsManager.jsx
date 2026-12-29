import React, { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  CheckCircleIcon,
  XCircleIcon,
  ArrowPathIcon,
  NoSymbolIcon,
  QuestionMarkCircleIcon,
  GlobeEuropeAfricaIcon,
  TruckIcon,
  ShieldCheckIcon,
  DocumentCheckIcon
} from '@heroicons/react/24/outline'
import { integrationsAPI } from '../../services/api'

const ESTADOS = {
  active: { texto: 'Conectada', color: 'bg-green-100 text-green-800', Icono: CheckCircleIcon },
  error: { texto: 'Error', color: 'bg-red-100 text-red-800', Icono: XCircleIcon },
  unchecked: { texto: 'Sin comprobar', color: 'bg-yellow-100 text-yellow-800', Icono: QuestionMarkCircleIcon },
  inactive: { texto: 'Sin conexión', color: 'bg-gray-100 text-gray-700', Icono: NoSymbolIcon }
}

const RESUMEN = [
  ['active', 'Conectadas'], ['unchecked', 'Sin comprobar'], ['error', 'Con error'], ['inactive', 'Sin conexión']
]

const ICONOS = { AEAT: DocumentCheckIcon, VUA: GlobeEuropeAfricaIcon, TRACES: ShieldCheckIcon, NCTS: TruckIcon }

const PESTANAS = [['resumen', 'Resumen'], ['vua', 'VUA'], ['traces', 'TRACES'], ['ncts', 'NCTS']]

const TITULO_CATALOGO = {
  vua: 'Qué se tramita en la VUA',
  traces: 'Tipos de documento (CHED)',
  ncts: 'Tipos de tránsito'
}

export default function IntegrationsManager() {
  const { t } = useTranslation()
  const [vista, setVista] = useState('resumen')
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState(null)
  const [probando, setProbando] = useState(false)

  const cargar = useCallback(async () => {
    setError(null)
    try {
      const { data } = await integrationsAPI.list()
      setDatos(data.data)
    } catch {
      setError('No se pudo cargar el estado de las integraciones.')
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  const probar = async (code) => {
    setProbando(true)
    try {
      await integrationsAPI.testConnectivity(code)
      await cargar()
    } catch {
      setError('No se pudo probar la conexión.')
    } finally {
      setProbando(false)
    }
  }

  if (!datos && !error) {
    return (
      <div className="flex items-center justify-center h-64" role="status" aria-label="Cargando">
        <ArrowPathIcon className="w-8 h-8 animate-spin text-luci" />
      </div>
    )
  }

  const sistema = datos?.sistemas.find((s) => s.code === vista.toUpperCase())

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-4 justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('integrations.title')}</h1>
          <p className="text-gray-600">{t('integrations.subtitle')}</p>
        </div>
        <div className="flex gap-2">
          {PESTANAS.map(([id, nombre]) => (
            <button
              key={id}
              onClick={() => setVista(id)}
              aria-pressed={vista === id}
              className={`px-4 py-2 rounded-lg ${vista === id ? 'bg-luci text-white' : 'bg-gray-100 text-gray-700'}`}
            >
              {nombre}
            </button>
          ))}
          <button onClick={cargar} aria-label="Actualizar" className="p-2 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200">
            <ArrowPathIcon className="w-5 h-5" />
          </button>
        </div>
      </div>

      {error && <p role="alert" className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-4 text-sm">{error}</p>}

      {datos && vista === 'resumen' && <Resumen datos={datos} probando={probando} onProbar={probar} />}
      {sistema && <Sistema sistema={sistema} titulo={TITULO_CATALOGO[vista]} catalogo={datos.catalogo[vista]} />}
    </div>
  )
}

function Resumen({ datos, probando, onProbar }) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {RESUMEN.map(([clave, nombre]) => (
          <div key={clave} className="bg-white rounded-lg shadow p-4">
            <div className="text-sm text-gray-500">{nombre}</div>
            <div className="text-2xl font-bold">{datos.resumen[clave]}</div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {datos.sistemas.map((s) => <Tarjeta key={s.code} sistema={s} probando={probando} onProbar={onProbar} />)}
      </div>
    </div>
  )
}

function Tarjeta({ sistema, probando, onProbar }) {
  const { texto, color, Icono } = ESTADOS[sistema.status] || ESTADOS.inactive
  const IconoSistema = ICONOS[sistema.code]

  return (
    <article className="bg-white rounded-lg shadow p-6" aria-label={sistema.code}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-luci-light rounded-lg flex items-center justify-center">
            <IconoSistema className="w-6 h-6 text-luci" />
          </div>
          <div>
            <h3 className="font-semibold text-lg">{sistema.code}</h3>
            <p className="text-sm text-gray-600">{sistema.name}</p>
          </div>
        </div>
        <span className={`px-3 py-1 rounded-full text-sm flex items-center gap-1 whitespace-nowrap ${color}`}>
          <Icono className="w-4 h-4" />
          {texto}
        </span>
      </div>
      <p className="mt-4 text-sm text-gray-600">{sistema.description}</p>
      {!sistema.conectado && <p className="mt-2 text-sm text-gray-500">{sistema.message}</p>}
      {sistema.conectado && (
        <div className="mt-4 flex items-center justify-between text-sm text-gray-500">
          <div>
            <p>Entorno: {sistema.environment === 'production' ? 'producción' : 'pruebas'}</p>
            <p>Última prueba: {sistema.timestamp ? new Date(sistema.timestamp).toLocaleString('es-ES') : 'ninguna'}</p>
          </div>
          <button
            onClick={() => onProbar(sistema.code)}
            disabled={probando}
            className="px-3 py-1 bg-gray-100 text-gray-800 hover:bg-gray-200 rounded-lg disabled:opacity-50 flex items-center gap-1"
          >
            <ArrowPathIcon className={`w-4 h-4 ${probando ? 'animate-spin' : ''}`} />
            {probando ? 'Probando…' : 'Probar'}
          </button>
        </div>
      )}
    </article>
  )
}

function Sistema({ sistema, titulo, catalogo }) {
  return (
    <div className="space-y-6">
      <p role="note" className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-4 text-sm">
        {sistema.message}{' '}
        {sistema.code === 'NCTS' && <Link to="/transit" className="underline font-medium">Ir a Tránsitos</Link>}
      </p>
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold">{sistema.name}</h2>
        <p className="text-gray-600 mb-4">{sistema.description}</p>
        <h3 className="font-semibold mt-6 mb-3">{titulo}</h3>
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {catalogo.map((item) => (
            <li key={item.code || item.name} className="border rounded-lg p-4">
              <div className="font-medium">{[item.code, item.name].filter(Boolean).join(' · ')}</div>
              <div className="text-sm text-gray-500">{item.description || item.authorities?.join(', ')}</div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
