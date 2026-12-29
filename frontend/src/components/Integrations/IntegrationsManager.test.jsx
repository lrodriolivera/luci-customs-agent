import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import IntegrationsManager from './IntegrationsManager'
import { integrationsAPI } from '../../services/api'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (clave) => clave }) }))
vi.mock('../../services/api', () => ({ integrationsAPI: { list: vi.fn(), testConnectivity: vi.fn() } }))

const sinConexion = (code, message) => ({ code, name: `Nombre ${code}`, description: 'd', conectado: false, status: 'inactive', message })
const DATOS = {
  sistemas: [
    { code: 'AEAT', name: 'Agencia Tributaria', description: 'd', conectado: true, status: 'active', environment: 'test', timestamp: '2026-12-29T10:00:00Z' },
    sinConexion('VUA', 'LUCI no está conectada a la VUA'),
    sinConexion('TRACES', 'LUCI no está conectada a TRACES NT'),
    sinConexion('NCTS', 'Los tránsitos se presentan a través de la AEAT')
  ],
  resumen: { total: 4, active: 1, error: 0, unchecked: 0, inactive: 3 },
  catalogo: {
    vua: [{ name: 'Control SOIVRE', authorities: ['Comercio'] }],
    traces: [{ code: 'CHED-A', name: 'Animales vivos' }],
    ncts: [{ code: 'T1', name: 'Tránsito externo', description: 'x' }]
  }
}
const pintar = () => render(<MemoryRouter><IntegrationsManager /></MemoryRouter>)

describe('IntegrationsManager', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    integrationsAPI.list.mockResolvedValue({ data: { data: DATOS } })
    integrationsAPI.testConnectivity.mockResolvedValue({ data: {} })
  })

  it('dice qué está conectado y qué no, sin hablar de simulación', async () => {
    pintar()
    expect(within(await screen.findByRole('article', { name: 'AEAT' })).getByText('Conectada')).toBeInTheDocument()
    const vua = within(screen.getByRole('article', { name: 'VUA' }))
    expect(vua.getByText('Sin conexión')).toBeInTheDocument()
    expect(vua.getByText('LUCI no está conectada a la VUA')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/simulaci/i)
  })

  it('solo se puede probar la conexión que existe, y se recarga el estado', async () => {
    pintar()
    const botones = await screen.findAllByRole('button', { name: 'Probar' })
    expect(botones).toHaveLength(1)
    fireEvent.click(botones[0])
    await waitFor(() => expect(integrationsAPI.list).toHaveBeenCalledTimes(2))
    expect(integrationsAPI.testConnectivity).toHaveBeenCalledWith('AEAT')
  })

  it.each([['VUA', /Control SOIVRE/], ['TRACES', /CHED-A/], ['NCTS', /T1/]])('la pestaña %s avisa antes del catálogo', async (codigo, texto) => {
    pintar()
    fireEvent.click(await screen.findByRole('button', { name: codigo }))
    expect(screen.getByRole('note')).toHaveTextContent(DATOS.sistemas.find(s => s.code === codigo).message)
    expect(screen.getByText(texto)).toBeInTheDocument()
  })

  it('NCTS enlaza con el módulo de tránsitos', async () => {
    pintar()
    fireEvent.click(await screen.findByRole('button', { name: 'NCTS' }))
    expect(screen.getByRole('link', { name: 'Ir a Tránsitos' })).toHaveAttribute('href', '/transit')
  })

  it('si falla la carga o la prueba, lo dice', async () => {
    integrationsAPI.testConnectivity.mockRejectedValue(new Error('x'))
    pintar()
    fireEvent.click(await screen.findByRole('button', { name: 'Probar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo probar la conexión')
    integrationsAPI.list.mockRejectedValue(new Error('x'))
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cargar'))
  })
})
