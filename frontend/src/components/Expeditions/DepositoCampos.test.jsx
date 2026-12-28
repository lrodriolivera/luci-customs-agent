import React from 'react'
import { test, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import DepositoCampos from './DepositoCampos'

test('pide la autorización, el titular, la ubicación y la garantía del depósito', () => {
  const onDato = vi.fn()
  const { container } = render(<DepositoCampos datos={{ depositoTitular: 'ESB12345674' }} ubicacion="2801CCCCCC" onDato={onDato} />)
  fireEvent.change(container.querySelector('#h2-autorizacionNumero'), { target: { value: 'ESCWP02026000001' } })
  expect(onDato).toHaveBeenCalledWith('autorizacionNumero', 'ESCWP02026000001')
  expect(container.querySelector('#h2-depositoTitular').value).toBe('ESB12345674')
  expect(container.querySelector('#h2-depositoUbicacion').placeholder).toBe('2801CCCCCC')
  expect(container.querySelector('#h2-garantiaGRN')).not.toBeNull()
})
