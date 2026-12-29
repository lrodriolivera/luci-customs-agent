import React from 'react'
import { test, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import VentaDistanciaCampos, { conVentaADistancia } from './VentaDistanciaCampos'

const PARTIDAS = [{ id: 'a', numero: 1, descripcion: 'Funda' }]

test('F48 pide el IOSS; F53, solo los datos del producto', () => {
  const onDato = vi.fn()
  const onPartida = vi.fn()
  const props = { partidas: PARTIDAS, onDato, onPartida }
  const { container, rerender } = render(<VentaDistanciaCampos adicional="F48" {...props} />)
  fireEvent.change(container.querySelector('#h1-ioss'), { target: { value: 'IM1234567890' } })
  expect(onDato).toHaveBeenCalledWith('ioss', 'IM1234567890')
  rerender(<VentaDistanciaCampos adicional="F53" {...props} />)
  expect(container.querySelector('#h1-ioss')).toBeNull()
  fireEvent.change(container.querySelector('#h1-idComercial-a'), { target: { value: 'SKU-1' } })
  expect(onPartida).toHaveBeenCalledWith('a', 'idComercial', 'SKU-1')
})

test('solo con F48 y F53', () => {
  expect(['F48', 'F53', 'F49', '', undefined].map(conVentaADistancia)).toEqual([true, true, false, false, false])
})
