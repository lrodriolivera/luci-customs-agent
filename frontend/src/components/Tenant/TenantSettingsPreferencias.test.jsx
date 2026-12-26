import { describe, test, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import TenantSettings from './TenantSettings'
import api, { tenantEoriAPI } from '../../services/api'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key })
}))

// La sección «Presentación del H1» tiene sus propias pruebas (H1PresentationSettings.test.jsx).
// Usuario autenticado: admin por defecto (las pruebas de rol van en
// TenantSettingsGeneral.test.jsx y TenantSettingsRoles.test.jsx).
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin' } })
}))
vi.mock('./H1PresentationSettings', () => ({ default: () => null }))
vi.mock('../../services/api', () => ({
  default: {
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn()
  },
  tenantEoriAPI: { get: vi.fn(), update: vi.fn() }
}))

const mockTenantData = {
  data: {
    _id: 't1',
    name: 'Demo Org',
    slug: 'demo-org',
    status: 'active',
    subscription: { plan: 'professional' },
    businessInfo: {
      nif: 'B12345678',
      eori: 'ESB12345678',
      rea: 'REA123',
      type: 'customs_agent',
      address: {
        street: 'Calle Mayor 1',
        city: 'Madrid',
        province: 'Madrid',
        postalCode: '28001',
        country: 'ES'
      }
    },
    customsConfig: {
      country: 'ES',
      system: 'AEAT',
      environment: 'test',
      certificateStatus: 'configured',
      eori: 'ESB12345678'
    }
  }
}

describe('Ajustes: guardar preferencias (HUMO-07)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.get.mockResolvedValue(mockTenantData)
    tenantEoriAPI.get.mockResolvedValue({ data: { success: true, data: { eoriNumbers: {} } } })
  })

  test('Marca enseña lo guardado, guarda el cambio y confirma', async () => {
    api.get.mockResolvedValue({ data: { ...mockTenantData.data, settings: { branding: { companyName: 'Marca Guardada' } } } })
    api.put.mockResolvedValue({ data: { success: true, data: mockTenantData.data } })
    render(<TenantSettings />)
    fireEvent.click(await screen.findByRole('button', { name: /settings\.brand/ }))
    fireEvent.change(screen.getByDisplayValue('Marca Guardada'), { target: { value: 'Otra' } })
    fireEvent.click(screen.getByRole('button', { name: 'settings.prefsSave' }))
    await screen.findByText('settings.prefsSaved')
    expect(api.put).toHaveBeenCalledWith('/api/tenant/preferences', { branding: expect.objectContaining({ companyName: 'Otra' }) })
  })

  test.each(['defaults', 'notifications'])('%s: si el servidor falla, lo dice', async (seccion) => {
    api.put.mockRejectedValue({ response: { data: { error: 'No se pudo' } } })
    render(<TenantSettings />)
    fireEvent.click(await screen.findByRole('button', { name: `settings.${seccion}` }))
    fireEvent.click(screen.getByRole('button', { name: 'settings.prefsSave' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo')
  })

  test('«Seleccionar Archivo» abre el selector y enseña el logotipo', async () => {
    render(<TenantSettings />)
    fireEvent.click(await screen.findByRole('button', { name: /settings\.brand/ }))
    const input = screen.getByLabelText('settings.companyLogo')
    const abrir = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByRole('button', { name: 'settings.selectFile' }))
    expect(abrir).toHaveBeenCalled()
    fireEvent.change(input, { target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } })
    expect(await screen.findByRole('img', { name: 'settings.companyLogo' })).toHaveAttribute('src', expect.stringContaining('data:image/png'))
    fireEvent.change(input, { target: { files: [new File(['x'], 'l.svg', { type: 'image/svg+xml' })] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('settings.logoInvalid')
  })

  test('Seguridad avisa de que no se aplica y no deja cambiar nada', async () => {
    render(<TenantSettings />)
    fireEvent.click(await screen.findByRole('button', { name: 'settings.security' }))
    expect(screen.getByRole('note')).toHaveTextContent('settings.securityNotApplied')
    screen.getAllByRole('checkbox').forEach(c => expect(c).toBeDisabled())
  })
})
