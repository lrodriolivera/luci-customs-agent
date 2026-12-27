import { describe, test, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import IncidenciasTransito from './IncidenciasTransito'
import { transitAPI } from '../../services/api'

vi.mock('../../services/api', () => ({ transitAPI: { recordIncident: vi.fn() } }))

const rellenar = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Registrar incidencia' }))
  fireEvent.change(screen.getByLabelText('Tipo de incidencia'), { target: { value: 'seal_broken' } })
  fireEvent.change(screen.getByLabelText(/^Fecha y hora/), { target: { value: '2026-12-20T10:30' } })
  fireEvent.change(screen.getByLabelText('Lugar'), { target: { value: 'Zaragoza, A-2' } })
  fireEvent.change(screen.getByLabelText('Qué ha pasado'), { target: { value: 'El precinto P1 aparece cortado' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar incidencia' }))
}

describe('IncidenciasTransito (552389)', () => {
  beforeEach(() => vi.clearAllMocks())

  test('en un borrador no se ofrece', () => {
    const { container } = render(<IncidenciasTransito transit={{ _id: 't', status: 'draft' }} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('registra un precinto roto y advierte de que LUCI no avisa a la aduana', async () => {
    transitAPI.recordIncident.mockResolvedValue({})
    const onHecho = vi.fn()
    render(<IncidenciasTransito transit={{ _id: 't', status: 'in_transit' }} onHecho={onHecho} />)
    fireEvent.click(screen.getByRole('button', { name: 'Registrar incidencia' }))
    expect(screen.getByRole('note')).toHaveTextContent('no avisa a la aduana')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    rellenar()
    await waitFor(() => expect(onHecho).toHaveBeenCalled())
    expect(transitAPI.recordIncident).toHaveBeenCalledWith('t', expect.objectContaining({
      type: 'seal_broken', place: 'Zaragoza, A-2', customsNotified: false, occurredAt: new Date('2026-12-20T10:30').toISOString()
    }))
  })

  test('si el servidor la rechaza, enseña el motivo y no cierra el formulario', async () => {
    transitAPI.recordIncident.mockRejectedValue({ response: { data: { error: 'La fecha de la incidencia no puede ser futura' } } })
    render(<IncidenciasTransito transit={{ _id: 't', status: 'in_transit' }} />)
    rellenar()
    expect(await screen.findByRole('alert')).toHaveTextContent('no puede ser futura')
    expect(screen.getByLabelText('Lugar')).toHaveValue('Zaragoza, A-2')
  })

  test('un tránsito terminado enseña las incidencias, sin poder añadir otras', () => {
    render(<IncidenciasTransito transit={{ _id: 't', status: 'completed', incidents: [{ _id: 'i', type: 'transshipment', place: 'Lyon', description: 'Avería', occurredAt: '2026-12-20T10:30:00Z', customsNotified: true, customsOffice: 'FR003000' }] }} />)
    expect(screen.getByText('Transbordo a otro medio de transporte')).toBeInTheDocument()
    expect(screen.getByText('Aduana avisada: FR003000')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  test('en un TIR no cita el artículo del tránsito de la Unión', () => {
    render(<IncidenciasTransito transit={{ _id: 't', status: 'in_transit', transitType: 'TIR' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Registrar incidencia' }))
    expect(screen.getByRole('note')).toHaveTextContent('Convenio TIR')
    expect(screen.getByRole('note')).not.toHaveTextContent('305')
  })
})
