import { useTranslation } from 'react-i18next'

/**
 * Pie de lista: cuántos se ven de cuántos hay, y botones de página.
 * Sin total no pinta nada; con una sola página deja solo el recuento.
 */
export default function Paginacion({ page, limit, total, onChange }) {
  const { t } = useTranslation()
  if (!total) return null

  const pages = Math.ceil(total / limit)
  const boton = 'px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-gray-200 text-sm text-gray-600">
      <span>
        {t('common.paginationSummary', {
          desde: (page - 1) * limit + 1,
          hasta: Math.min(page * limit, total),
          total
        })}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-2">
          <button type="button" className={boton} disabled={page <= 1} onClick={() => onChange(page - 1)}>
            {t('common.previous')}
          </button>
          <span>{page} / {pages}</span>
          <button type="button" className={boton} disabled={page >= pages} onClick={() => onChange(page + 1)}>
            {t('common.next')}
          </button>
        </div>
      )}
    </div>
  )
}
