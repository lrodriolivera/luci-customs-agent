import React, { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import { expeditionsAPI } from '../../services/api'
import { ESTADOS_EXPEDIENTE, estadoExpediente } from '../../constants/estadosExpediente'
import Paginacion from '../common/Paginacion'
import {
  PlusIcon,
  MagnifyingGlassIcon,
  FunnelIcon,
  ArrowPathIcon
} from '@heroicons/react/24/outline'

const POR_PAGINA = 20

export default function ExpeditionList() {
  const { t } = useTranslation()
  const [expeditions, setExpeditions] = useState([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [filters, setFilters] = useState({
    search: '',
    status: '',
    operationType: ''
  })

  const fetchExpeditions = async (pagina = page) => {
    setLoading(true)
    try {
      // Only send non-empty filter values
      const params = { page: pagina, limit: POR_PAGINA }
      if (filters.search) params.search = filters.search
      if (filters.status) params.status = filters.status
      if (filters.operationType) params.operationType = filters.operationType

      const response = await expeditionsAPI.list(params)
      // Handle backend response format: { success, data: { expeditions } }
      const data = response.data?.data || response.data || {}
      setExpeditions(data.expeditions || [])
      setTotal(data.pagination?.total ?? (data.expeditions || []).length)
      setPage(pagina)
    } catch (error) {
      console.error('Error fetching expeditions:', error)
      toast.error(t('expeditions.loadError'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchExpeditions(1)
  }, [])

  const handleSearch = (e) => {
    e.preventDefault()
    fetchExpeditions(1)
  }

  const getStatusBadge = (status) => {
    const { label, badge } = estadoExpediente(status, t)
    return <span className={`px-2 py-1 rounded-full text-xs font-medium ${badge}`}>{label}</span>
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('expeditions.title')}</h1>
          <p className="text-gray-500 mt-1">{t('expeditions.subtitle')}</p>
        </div>
        <Link to="/expeditions/new" className="btn-primary flex items-center gap-2">
          <PlusIcon className="w-5 h-5" />
          {t('expeditions.new')}
        </Link>
      </div>

      {/* Filters */}
      <div className="card">
        <form onSubmit={handleSearch} className="flex flex-wrap gap-4">
          <div className="flex-1 min-w-[200px]">
            <div className="relative">
              <MagnifyingGlassIcon className="w-5 h-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder={t('expeditions.searchPlaceholder')}
                value={filters.search}
                onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                className="input pl-10"
              />
            </div>
          </div>

          <select
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
            className="input w-auto"
          >
            <option value="">{t('expeditions.allStatuses')}</option>
            {Object.entries(ESTADOS_EXPEDIENTE).map(([estado, { clave }]) => (
              <option key={estado} value={estado}>{t(`expeditions.${clave}`)}</option>
            ))}
          </select>

          <select
            value={filters.operationType}
            onChange={(e) => setFilters({ ...filters, operationType: e.target.value })}
            className="input w-auto"
          >
            <option value="">{t('expeditions.allTypes')}</option>
            <option value="import">{t('common.import')}</option>
            <option value="export">{t('common.export')}</option>
          </select>

          <button type="submit" className="btn-secondary flex items-center gap-2">
            <FunnelIcon className="w-5 h-5" />
            {t('common.filter')}
          </button>

          <button
            type="button"
            onClick={() => fetchExpeditions()}
            className="btn-secondary"
            title={t('expeditions.refresh')}
          >
            <ArrowPathIcon className="w-5 h-5" />
          </button>
        </form>
      </div>

      {/* Table */}
      <div className="card p-0">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-luci"></div>
          </div>
        ) : expeditions.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-gray-500">{t('expeditions.noExpeditions')}</p>
          </div>
        ) : (
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('expeditions.tableId')}</th>
                  <th>{t('expeditions.tableClient')}</th>
                  <th>{t('expeditions.tableType')}</th>
                  <th>País</th>
                  <th>{t('expeditions.tableOriginDest')}</th>
                  <th>{t('expeditions.tableStatus')}</th>
                  <th>{t('expeditions.tableDocs')}</th>
                  <th>{t('expeditions.tableDate')}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 bg-white">
                {expeditions.map((exp) => {
                  const expCountry = exp.country || exp.client?.country || 'ES'
                  return (
                  <tr key={exp._id} className="hover:bg-gray-50">
                    <td className="font-medium text-luci">{exp.expeditionId}</td>
                    <td>
                      <div>
                        <p className="font-medium">{exp.client?.companyName || 'N/A'}</p>
                        <p className="text-xs text-gray-500">{exp.client?.nif || exp.client?.eori || ''}</p>
                      </div>
                    </td>
                    <td>
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${exp.operationType === 'import' ? 'bg-blue-100 text-blue-800' : 'bg-green-100 text-green-800'}`}>
                        {exp.operationType === 'import' ? t('common.import') : t('common.export')}
                      </span>
                    </td>
                    <td>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${
                        expCountry === 'NL' ? 'bg-orange-50 text-orange-700' : 'bg-blue-50 text-blue-700'
                      }`}>
                        {expCountry === 'NL' ? '\u{1F1F3}\u{1F1F1}' : '\u{1F1EA}\u{1F1F8}'} {expCountry}
                      </span>
                    </td>
                    <td>
                      {exp.operationType === 'import'
                        ? exp.exporter?.country || 'N/A'
                        : exp.consignee?.address?.country || 'N/A'
                      }
                    </td>
                    <td>{getStatusBadge(exp.status)}</td>
                    <td>
                      <span className="text-sm">
                        {t('expeditions.docCount', { count: exp.documents?.length || 0 })}
                      </span>
                    </td>
                    <td className="text-gray-500 text-sm">
                      {new Date(exp.createdAt).toLocaleDateString('es-ES')}
                    </td>
                    <td>
                      <Link
                        to={`/expeditions/${exp._id}`}
                        className="text-luci hover:text-luci-dark text-sm font-medium"
                      >
                        {t('expeditions.viewDetail')}
                      </Link>
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loading && <Paginacion page={page} limit={POR_PAGINA} total={total} onChange={fetchExpeditions} />}
      </div>
    </div>
  )
}
