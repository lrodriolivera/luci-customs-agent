import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import AnuladaPorLaAduana from './AnuladaPorLaAduana'
import { declarationsAPI } from '../../services/api'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k, o) => (o ? `${k}:${JSON.stringify(o)}` : k) }) }))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../services/api', () => ({ declarationsAPI: { markCancelledByCustoms: vi.fn() } }))

const exp = (declaration) => ({ _id: 'e1', declaration: { type: 'H1', status: 'submitted', mrn: '26ES1', ...declaration } })
const K = 'expeditions.customsCancel'

describe('AnuladaPorLaAduana', () => {
  beforeEach(() => vi.clearAllMocks())

  test('pide motivo y confirmación antes de marcarla', async () => {
    declarationsAPI.markCancelledByCustoms.mockResolvedValue({ data: { success: true } })
    const onMarcada = vi.fn()
    render(<AnuladaPorLaAduana expedition={exp()} onMarcada={onMarcada} />)
    fireEvent.click(screen.getByRole('button', { name: `${K}.button` }))
    const enviar = screen.getByRole('button', { name: `${K}.submit` })
    fireEvent.change(screen.getByLabelText(`${K}.reason`), { target: { value: 'Resolución de la aduana' } })
    expect(enviar).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(enviar)
    await waitFor(() => expect(declarationsAPI.markCancelledByCustoms).toHaveBeenCalledWith('e1', 'Resolución de la aduana'))
    await waitFor(() => expect(onMarcada).toHaveBeenCalled())
  })

  test('enseña el error del servidor', async () => {
    declarationsAPI.markCancelledByCustoms.mockRejectedValue({ response: { data: { error: 'Sin permiso' } } })
    render(<AnuladaPorLaAduana expedition={exp()} />)
    fireEvent.click(screen.getByRole('button', { name: `${K}.button` }))
    fireEvent.change(screen.getByLabelText(`${K}.reason`), { target: { value: 'Resolución' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: `${K}.submit` }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Sin permiso')
  })

  test('anulada: dice el MRN anterior; en borrador o simulada no aparece', () => {
    const { rerender, container } = render(<AnuladaPorLaAduana expedition={exp({ cancelledAt: '2026-12-26' })} />)
    expect(screen.getByRole('status')).toHaveTextContent('26ES1')
    rerender(<AnuladaPorLaAduana expedition={exp({ status: 'draft', mrn: undefined })} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<AnuladaPorLaAduana expedition={exp({ aeatResponse: { simulated: true } })} />)
    expect(container).toBeEmptyDOMElement()
  })
})
