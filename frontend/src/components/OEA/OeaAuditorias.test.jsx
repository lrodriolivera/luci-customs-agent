import { describe, test, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import OeaAuditorias from './OeaAuditorias'
import { oeaAPI } from '../../services/api'

vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))
vi.mock('../../services/api', () => ({ oeaAPI: { addAudit: vi.fn() } }))

describe('OeaAuditorias', () => {
  beforeEach(() => vi.clearAllMocks())

  test('«Ver Historial» enseña las auditorías, la más reciente primero', () => {
    const audits = [{ _id: 'a', date: '2025-03-01', type: 'internal', result: 'passed' }, { _id: 'b', date: '2026-04-01', type: 'aeat', result: 'pending' }]
    render(<OeaAuditorias oea={{ _id: 'o1', audits }} onGuardado={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ver Historial' }))
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/2026 · Auditoría de la AEAT · Pendiente/), expect.stringMatching(/2025 · Auditoría interna · Superada/)
    ])
  })

  test('sin historial lo dice', () => {
    render(<OeaAuditorias oea={{ _id: 'o1' }} onGuardado={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ver Historial' }))
    expect(screen.getByText(/Todavía no hay auditorías/)).toBeInTheDocument()
  })

  test('programar guarda la auditoría como pendiente y recarga', async () => {
    oeaAPI.addAudit.mockResolvedValue({ data: {} })
    const onGuardado = vi.fn()
    render(<OeaAuditorias oea={{ _id: 'o1' }} onGuardado={onGuardado} />)
    fireEvent.click(screen.getByRole('button', { name: 'Programar Auditoría' }))
    fireEvent.change(screen.getByLabelText('Fecha de la auditoría'), { target: { value: '2027-02-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar auditoría' }))
    await waitFor(() => expect(onGuardado).toHaveBeenCalled())
    expect(oeaAPI.addAudit).toHaveBeenCalledWith('o1', { date: '2027-02-10', type: 'internal', result: 'pending' })
  })
})
