import { describe, test, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import LandingPage from './LandingPage'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k, i18n: { language: 'es' } }) }))

afterEach(() => vi.unstubAllGlobals())

const enviar = () => {
  render(<MemoryRouter><LandingPage /></MemoryRouter>)
  const mensaje = screen.getByPlaceholderText('landing.contactMessagePlaceholder')
  fireEvent.change(mensaje, { target: { value: 'Quiero una demo' } })
  fireEvent.submit(mensaje.closest('form'))
  return mensaje
}

describe('Contacto de la web (HUMO-17)', () => {
  test.each([
    ['sin conexión', () => Promise.reject(new Error('offline'))],
    ['error del servidor', () => Promise.resolve({ ok: false, status: 502 })]
  ])('%s: avisa y conserva lo escrito', async (_, respuesta) => {
    vi.stubGlobal('fetch', vi.fn(respuesta))
    const mensaje = enviar()
    expect(await screen.findByRole('alert')).toHaveTextContent('landing.contactError')
    expect(mensaje).toHaveValue('Quiero una demo')
    expect(screen.queryByText('landing.contactSuccess')).toBeNull()
  })

  test('si sale, lo confirma', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
    enviar()
    expect(await screen.findByText('landing.contactSuccess')).toBeInTheDocument()
  })
})
