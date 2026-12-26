import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import toast from 'react-hot-toast'
import ChannelStatus from './ChannelStatus'
import { channelsAPI } from '../../services/api'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k }) }))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))
vi.mock('../../services/api', () => ({ channelsAPI: { getStatus: vi.fn(), getLevante: vi.fn(), reevaluate: vi.fn() } }))

const abrir = (data) => {
  channelsAPI.getStatus.mockResolvedValue({ data: { data } })
  render(<ChannelStatus expeditionId="e1" />)
}

describe('<ChannelStatus />', () => {
  beforeEach(() => vi.clearAllMocks())

  test('sin fecha de levante dice por qué no hay resumen y no ofrece descargarlo (AES-18)', async () => {
    abrir({ channel: 'green', levante: { authorized: true } })
    expect(await screen.findByText('channels.levanteNoDate')).toBeInTheDocument()
    expect(screen.queryByText('channels.downloadLevante')).not.toBeInTheDocument()
    expect(screen.queryByText('channels.levanteAuthorized')).not.toBeInTheDocument()
  })

  test('con fecha se puede descargar, y si falla se enseña el motivo del servidor', async () => {
    channelsAPI.getLevante.mockRejectedValue({ response: { data: { error: 'El expediente no tiene levante autorizado' } } })
    abrir({ channel: 'green', levante: { authorized: true, date: '2026-12-01', number: 'L1' } })
    fireEvent.click(await screen.findByText('channels.downloadLevante'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('El expediente no tiene levante autorizado'))
  })

  test('el estado de los requerimientos no sale en inglés', async () => {
    abrir({ channel: 'orange', requirements: [{ id: 'r1', number: 'REQ-1', status: 'in_progress' }] })
    expect(await screen.findByText('requirements.statusInProcess')).toBeInTheDocument()
  })
})
