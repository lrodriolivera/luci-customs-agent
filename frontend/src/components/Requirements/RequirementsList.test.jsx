import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import RequirementsList from './RequirementsList'
import { requirementsAPI } from '../../services/api'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts) => (opts ? `${key}:${JSON.stringify(opts)}` : key) })
}))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))
vi.mock('../../services/api', () => ({ requirementsAPI: { list: vi.fn(), getStats: vi.fn() } }))

const TODOS = Array.from({ length: 21 }, (_, i) => ({
  _id: `r${i + 1}`, requirementNumber: `REQ-${i + 1}`, subject: 'Factura', status: 'pending', channel: 'orange',
  requirementType: 'documentary', deadline: '2099-01-15', expeditionId: { _id: 'e1', expeditionId: 'EXP-1' }
}))

const abrir = () => render(<MemoryRouter><RequirementsList /></MemoryRouter>)

describe('<RequirementsList /> — páginas (0ae427)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requirementsAPI.getStats.mockResolvedValue({ data: { data: { total: 21 } } })
    requirementsAPI.list.mockImplementation(async ({ page, limit, status }) => {
      const lista = status ? TODOS.slice(0, 1) : TODOS
      return { data: { data: lista.slice((page - 1) * limit, page * limit), pagination: { total: lista.length, pages: Math.ceil(lista.length / limit) } } }
    })
  })

  test('con 21 requerimientos se llega al último y se dice cuántos hay', async () => {
    abrir()
    expect(await screen.findByText('REQ-20')).toBeInTheDocument()
    expect(screen.queryByText('REQ-21')).not.toBeInTheDocument()
    expect(screen.getByText('common.paginationSummary:{"desde":1,"hasta":20,"total":21}')).toBeInTheDocument()
    expect(screen.getByText('common.previous')).toBeDisabled()

    fireEvent.click(screen.getByText('common.next'))
    expect(await screen.findByText('REQ-21')).toBeInTheDocument()
    expect(screen.getByText('common.next')).toBeDisabled()
  })

  test('al filtrar vuelve a la primera página, y con una sola no hay botones', async () => {
    abrir()
    fireEvent.click(await screen.findByText('common.next'))
    await screen.findByText('REQ-21')
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'pending' } })
    expect(await screen.findByText('REQ-1')).toBeInTheDocument()
    expect(requirementsAPI.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'pending', page: 1 }))
    await waitFor(() => expect(screen.queryByText('common.next')).not.toBeInTheDocument())
  })
})
