import { describe, test, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import RevisionIA from './RevisionIA.jsx'
import { declarationsAPI } from '../../services/api'

vi.mock('../../services/api', () => ({ declarationsAPI: { aiValidate: vi.fn() } }))

describe('RevisionIA', () => {
  beforeEach(() => vi.clearAllMocks())

  test('enseña los avisos y aclara que no ha cambiado datos', async () => {
    declarationsAPI.aiValidate.mockResolvedValue({ data: { data: { errors: [{ message: 'Falta el certificado' }], warnings: [{ message: 'Peso raro' }] } } })
    render(<RevisionIA expeditionId="e1" tipo="AES" version="1" />)
    expect(await screen.findByText('Falta el certificado')).toBeInTheDocument()
    expect(screen.getByText('Peso raro')).toBeInTheDocument()
    expect(screen.getByText(/no ha cambiado ningún dato/)).toBeInTheDocument()
    expect(declarationsAPI.aiValidate).toHaveBeenCalledWith('e1', 'AES')
  })

  test.each([
    ['la petición falla', () => Promise.reject(new Error('500'))],
    ['la respuesta no se pudo leer', () => Promise.resolve({ data: { data: { analysisFailed: true, errors: [{ message: 'x' }] } } })]
  ])('avisa de que no hay revisión si %s', async (_caso, respuesta) => {
    declarationsAPI.aiValidate.mockImplementation(respuesta)
    render(<RevisionIA expeditionId="e1" tipo="H1" version="1" />)
    expect(await screen.findByText(/La IA no está disponible/)).toBeInTheDocument()
  })

  test('sin avisos lo dice, y al generar otra vez revisa de nuevo', async () => {
    declarationsAPI.aiValidate.mockResolvedValue({ data: { data: { errors: [], warnings: [] } } })
    const { rerender } = render(<RevisionIA expeditionId="e1" tipo="H1" version="1" />)
    expect(await screen.findByText(/no ha encontrado nada/)).toBeInTheDocument()
    rerender(<RevisionIA expeditionId="e1" tipo="H1" version="2" />)
    await screen.findByText(/no ha encontrado nada/)
    expect(declarationsAPI.aiValidate).toHaveBeenCalledTimes(2)
  })
})
