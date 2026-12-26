import { useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * Búsqueda por texto de una lista paginada en el servidor: se lanza con Intro
 * o con el botón, no en cada tecla.
 *
 * @param {{ valor: string, etiqueta: string, onBuscar: (texto: string) => void }} props
 */
export default function BuscadorLista({ valor, etiqueta, onBuscar }) {
  const { t } = useTranslation()
  const [texto, setTexto] = useState(valor)
  return (
    <form role="search" className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onBuscar(texto.trim()) }}>
      <input
        type="search" className="rounded-md border-gray-300 text-sm" aria-label={etiqueta} placeholder={etiqueta}
        value={texto} onChange={(e) => setTexto(e.target.value)}
      />
      <button type="submit" className="text-sm font-medium text-blue-600 hover:text-blue-800">{t('common.search')}</button>
    </form>
  )
}
