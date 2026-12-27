import { test, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import toast from 'react-hot-toast'
import Register from './Register'

const register = vi.fn().mockResolvedValue({ success: true })
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k }) }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ register, isAuthenticated: false }) }))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))

const probar = (clave) => {
  fireEvent.change(document.getElementById('password'), { target: { value: clave } })
  fireEvent.change(document.getElementById('confirmPassword'), { target: { value: clave } })
  fireEvent.submit(document.querySelector('form'))
}

test('pide la misma contraseña que el servidor: 10 caracteres con letra y número (HUMO-17)', async () => {
  render(<MemoryRouter><Register /></MemoryRouter>)
  expect(document.getElementById('password')).toHaveAttribute('minlength', '10')
  expect(screen.getByPlaceholderText('admin.minChars')).toBeInTheDocument()
  probar('abc123')
  probar('sololetrasaqui')
  expect(toast.error).toHaveBeenCalledTimes(2)
  expect(toast.error).toHaveBeenCalledWith('auth.passwordPolicyError')
  expect(register).not.toHaveBeenCalled()
  probar('Contrasena2026')
  await waitFor(() => expect(register).toHaveBeenCalled())
})
