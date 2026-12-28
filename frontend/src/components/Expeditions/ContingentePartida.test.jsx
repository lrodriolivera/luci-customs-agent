import { describe, test, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ContingentePartida from './ContingentePartida'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts) => (opts ? `${key}:${JSON.stringify(opts)}` : key) })
}))

const ESTADO = {
  obligatorio: false, puedeQuedarFuera: true, problemas: ['elige el contingente'], avisos: [], eleccion: null,
  candidatos: [
    { numeroOrden: '090255', medida: '122', derecho: '10.000 %', preferencia: '120', origenNombre: 'Japan', saldo: null },
    { numeroOrden: '090255', medida: '143', derecho: '0.000 %', preferencia: '320', origenNombre: 'Japan', saldo: { disponible: 1200, unidad: 'unidades', agotado: null, consultado: '2026-12-28T10:00:00Z' } }
  ]
}
const pintar = (estado = {}) => {
  const onSave = vi.fn()
  render(<ContingentePartida estado={{ ...ESTADO, ...estado }} onSave={onSave} />)
  return onSave
}
const elegir = (value) => fireEvent.change(screen.getByRole('combobox'), { target: { value } })

describe('ContingentePartida', () => {
  test('distingue el mismo número con y sin acuerdo', () => {
    const onSave = pintar()
    expect(screen.getByRole('alert')).toHaveTextContent('elige el contingente')
    elegir('090255|143')
    expect(onSave).toHaveBeenLastCalledWith({ numeroOrden: '090255', medida: '143' })
    elegir('fuera')
    expect(onSave).toHaveBeenLastCalledWith({ fueraDeContingente: true })
  })

  test('enseña el saldo del elegido y deja quitarlo', () => {
    const onSave = pintar({ problemas: [], eleccion: { numeroOrden: '090255', medida: '143', fueraDeContingente: false } })
    expect(screen.getByText(/quota.balance:.*unidades/)).toBeInTheDocument()
    elegir('')
    expect(onSave).toHaveBeenLastCalledWith({})
  })

  test('si es obligatorio no ofrece quedarse fuera; sin candidatos solo dice lo que falta', () => {
    pintar({ obligatorio: true, puedeQuedarFuera: false })
    expect(screen.queryByText('expeditions.quota.outside')).not.toBeInTheDocument()
    expect(screen.getByText('expeditions.quota.placeholderRequired')).toBeInTheDocument()
  })
})
