import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, test, expect, vi, beforeEach } from 'vitest'
import H7Referencias from './H7Referencias'
import { h7API } from '../../services/api'

vi.mock('../../services/api', () => ({ h7API: { update: vi.fn() } }))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

describe('H7Referencias', () => {
  beforeEach(() => { vi.clearAllMocks(); h7API.update.mockResolvedValue({ data: { success: true } }) })

  test('avisa de las referencias que faltan y guarda las que se escriben', async () => {
    const onSaved = vi.fn()
    render(<H7Referencias declaration={{ _id: 'h1', status: 'draft' }} onSaved={onSaved} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Número de factura (N380); Documento previo G4')
    fireEvent.change(screen.getByLabelText('Número de factura (N380)'), { target: { value: ' INV-1 ' } })
    fireEvent.change(screen.getByLabelText(/Documento previo G4/), { target: { value: '26ES00280110000001' } })
    fireEvent.click(screen.getByText('Guardar referencias'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(h7API.update).toHaveBeenCalledWith('h1', {
      invoiceRef: 'INV-1', documentoPrevio: { tipo: 'N337', referencia: '26ES00280110000001' }
    })
  })

  test('con IOSS pide también la autorización de despacho 1018', () => {
    render(<H7Referencias declaration={{ _id: 'h1', status: 'draft', iossNumber: 'IM1234567890' }} />)
    expect(screen.getByLabelText(/documento 1018/)).toBeInTheDocument()
  })
})
