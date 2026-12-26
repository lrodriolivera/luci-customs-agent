import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, datos) => (datos?.total ? `${key} ${datos.desde}-${datos.hasta}/${datos.total}` : key) })
}))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }))
vi.mock('../../services/api', () => ({ expeditionsAPI: { list: vi.fn() } }))

import { expeditionsAPI } from '../../services/api'
import toast from 'react-hot-toast'
import ExpeditionList from './ExpeditionList'

const pagina = (n, total) => ({
  data: {
    data: {
      expeditions: [{ _id: `id${n}`, expeditionId: `EXP-P${n}`, status: 'levante', operationType: 'import', createdAt: '2026-12-01' }],
      pagination: { page: n, limit: 20, total }
    }
  }
})
const pintar = () => render(<MemoryRouter><ExpeditionList /></MemoryRouter>)

describe('ExpeditionList', () => {
  beforeEach(() => vi.clearAllMocks())

  test('dice cuántos hay y deja pasar de página (HUMO-02)', async () => {
    expeditionsAPI.list.mockResolvedValueOnce(pagina(1, 230)).mockResolvedValueOnce(pagina(2, 230))
    pintar()
    expect(await screen.findByText('common.paginationSummary 1-20/230')).toBeInTheDocument()

    fireEvent.click(screen.getByText('common.next'))
    expect(await screen.findByText('EXP-P2')).toBeInTheDocument()
    expect(expeditionsAPI.list).toHaveBeenLastCalledWith({ page: 2, limit: 20 })
    expect(screen.getByText('common.paginationSummary 21-40/230')).toBeInTheDocument()
  })

  test('al filtrar vuelve a la primera página', async () => {
    expeditionsAPI.list.mockResolvedValue(pagina(1, 230))
    pintar()
    fireEvent.click(await screen.findByText('common.next'))
    await waitFor(() => expect(expeditionsAPI.list).toHaveBeenLastCalledWith({ page: 2, limit: 20 }))

    fireEvent.change(screen.getByDisplayValue('expeditions.allStatuses'), { target: { value: 'orange_channel' } })
    fireEvent.click(screen.getByText('common.filter'))
    await waitFor(() => expect(expeditionsAPI.list).toHaveBeenLastCalledWith({ page: 1, limit: 20, status: 'orange_channel' }))
  })

  test('si la carga falla, lo dice', async () => {
    expeditionsAPI.list.mockRejectedValue(new Error('red'))
    pintar()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('expeditions.loadError'))
  })
})
