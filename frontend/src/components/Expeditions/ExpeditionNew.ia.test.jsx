import { describe, test, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import toast from 'react-hot-toast'
import ExpeditionNew from './ExpeditionNew'
import { classificationAPI } from '../../services/api'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts) => (opts ? `${key}:${JSON.stringify(opts)}` : key) })
}))
vi.mock('react-hot-toast', () => {
  const toastFn = vi.fn()
  toastFn.error = vi.fn()
  toastFn.success = vi.fn()
  return { default: toastFn }
})
vi.mock('../../services/api', () => ({
  expeditionsAPI: { create: vi.fn() },
  classificationAPI: { classify: vi.fn(), aeatTariff: vi.fn() },
  calculationsAPI: { getExchangeRate: vi.fn(() => Promise.resolve({ data: { data: null } })) }
}))

const abrir = (ruta = '/expeditions/new') => render(
  <MemoryRouter initialEntries={[ruta]}><ExpeditionNew /></MemoryRouter>
)

const clasificar = async (data) => {
  classificationAPI.classify.mockResolvedValue({ data: { success: true, data } })
  abrir()
  fireEvent.click(screen.getByText('common.next'))
  fireEvent.change(screen.getByPlaceholderText('expeditions.descriptionPlaceholder'), { target: { value: 'Batería de litio recargable' } })
  fireEvent.click(screen.getByText('IA').closest('button'))
  await screen.findByText('expeditions.aiSuggestions')
}
const campoTaric = () => screen.getByPlaceholderText('expeditions.tenDigits')

// UAT por IA, 26/Dic/2026: el alta rellenaba sola códigos con un 2 %, 15 % o
// 30 % de confianza y los marcaba como «Código TARIC válido».
describe('<ExpeditionNew /> — qué clasificación se aplica sola', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  test('no aplica sola una propuesta de poca confianza y pide a la agente que elija', async () => {
    await clasificar({ suggestions: [{ code: '8507600028', confidence: 30, verified: true }] })

    expect(campoTaric()).toHaveValue('')
    expect(toast).toHaveBeenCalledWith('expeditions.lowConfidenceChoose:{"confidence":30}', { icon: '⚠️' })
    expect(toast.success).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('expeditions.apply'))
    expect(campoTaric()).toHaveValue('8507600028')
  })

  test('no sustituye la propuesta principal, inexistente, por una alternativa menos segura', async () => {
    await clasificar({
      suggestions: [
        { code: '4202921100', confidence: 62, verified: true },
        { code: '4202929100', confidence: 85, verified: false, alternatives: [{ code: '4202929190', description: 'Los demás' }] }
      ]
    })

    expect(campoTaric()).toHaveValue('')
    expect(screen.getByText('4202929190')).toBeInTheDocument()
  })

  test('aplica la de más confianza aunque no sea la primera de la lista', async () => {
    await clasificar({
      suggestions: [
        { code: '1111111111', confidence: 20, verified: true },
        { code: '2222222222', confidence: 90, verified: true }
      ]
    })
    await waitFor(() => expect(campoTaric()).toHaveValue('2222222222'))
  })

  test('no pone un arancel del 0 % cuando no se conoce', async () => {
    await clasificar({ suggestions: [{ code: '2222222222', confidence: 90, verified: true, taricInfo: null }] })

    await waitFor(() => expect(campoTaric()).toHaveValue('2222222222'))
    expect(screen.queryByText(/expeditions\.tariff: 0%/)).not.toBeInTheDocument()
  })

  test('muestra los avisos de la IA y los datos que le faltan', async () => {
    await clasificar({
      suggestions: [{ code: '2204210800', confidence: 25, verified: true }],
      warnings: ['Son varias mercancías: una partida por artículo'],
      additionalInfoNeeded: ['Tipo de tapón']
    })
    expect(screen.getByText('Son varias mercancías: una partida por artículo')).toBeInTheDocument()
    expect(screen.getByText('Tipo de tapón')).toBeInTheDocument()
  })

  test('en una exportación la IA recibe el sentido de la operación y el destino (AES-22 a 35)', async () => {
    classificationAPI.classify.mockResolvedValue({ data: { success: true, data: { suggestions: [] } } })
    abrir()
    fireEvent.click(screen.getByText('common.export'))
    fireEvent.change(screen.getAllByPlaceholderText('expeditions.isoCodePlaceholder')[1], { target: { value: 'MA' } })
    fireEvent.click(screen.getByText('common.next'))
    fireEvent.change(screen.getByPlaceholderText('expeditions.descriptionPlaceholder'), { target: { value: 'Batería de litio recargable' } })
    fireEvent.click(screen.getByText('IA').closest('button'))
    await waitFor(() => expect(classificationAPI.classify).toHaveBeenCalled())
    expect(classificationAPI.classify.mock.calls[0][0]).toMatchObject({ operationType: 'export', destinationCountry: 'MA' })
  })

  test('los accesos de Aduanas NL abren el alta con Países Bajos', () => {
    abrir('/expeditions/new?country=NL&type=H1')
    expect(document.querySelector('select option[value="NL000399"]')).toBeInTheDocument()
  })
})
