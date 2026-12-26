import React from 'react'
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import TransitManager from './TransitManager'
import { transitAPI } from '../../services/api'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k }) }))
vi.mock('../../services/api', () => ({
  transitAPI: { list: vi.fn(), getStats: vi.fn(), getOverdue: vi.fn(), create: vi.fn(), update: vi.fn(), submit: vi.fn() }
}))

const borrador = {
  _id: 't1', lrn: 'LRN001', reference: 'REF', status: 'draft', transitType: 'T1',
  principal: { eori: 'NOVALE', name: 'X' }, departureOffice: { code: 'ES002801' }, destinationOffice: { code: 'XX99' },
  guarantee: { type: '1' }, totals: {}, dates: {}, deadlines: {},
  transport: { mode: '3', identityAtDeparture: { identification: '1234BCD' }, seals: [{ number: 'P-1' }] },
  goodsItems: [{ itemNumber: 1, description: 'Ropa', taricCode: '63021000', grossWeight: 25 }],
  revision: { faltan: ['Aduana de destino «XX99» no válida'], avisos: ['Partida 1: sin documento previo'] }
}

beforeEach(() => {
  vi.clearAllMocks()
  transitAPI.list.mockResolvedValue({ data: { success: true, data: { transits: [borrador], pagination: { total: 1, page: 1, limit: 20, pages: 1 } } } })
  transitAPI.getStats.mockResolvedValue({ data: { success: true, data: {} } })
  transitAPI.getOverdue.mockResolvedValue({ data: { success: true, data: [] } })
  transitAPI.create.mockResolvedValue({ data: { success: true } })
  transitAPI.update.mockResolvedValue({ data: { success: true } })
})

const abrir = async () => {
  render(<MemoryRouter><TransitManager /></MemoryRouter>)
  await waitFor(() => expect(screen.getByText('LRN001', { exact: false })).toBeInTheDocument())
}
const poner = (etiqueta, value) => fireEvent.change(screen.getByLabelText(etiqueta), { target: { value } })

describe('tránsito incompleto (HUMO-04)', () => {
  test('dice qué falta y no deja enviar', async () => {
    await abrir()
    fireEvent.click(screen.getByText('LRN001', { exact: false }))
    expect(screen.getByText('Aduana de destino «XX99» no válida')).toBeInTheDocument()
    expect(screen.getByText('Partida 1: sin documento previo')).toBeInTheDocument()
    expect(screen.getByText('Enviar a NCTS')).toBeDisabled()
  })

  test('el borrador se corrige con «Editar» sin perder lo guardado', async () => {
    await abrir()
    fireEvent.click(screen.getByText('LRN001', { exact: false }))
    fireEvent.click(screen.getByText('Editar'))
    expect(screen.getByPlaceholderText(/Matricula/).value).toBe('1234BCD')
    fireEvent.change(screen.getByPlaceholderText(/ej: ES002901/), { target: { value: 'es002901' } })
    poner('Partida 1: número de bultos', '3')
    poner('Partida 1: clase de bulto', 'BX')
    poner('Partida 1: marcas de los bultos', 'LOTE 7')
    poner('Partida 1: peso neto en kg', '20')
    poner('Importe a cubrir por la garantía, en euros', '1500')
    poner('transit.placeOfLoading', 'Algeciras')
    poner('Contenedor (si lo hay)', 'csqu 305438-3')
    fireEvent.submit(screen.getByText('Guardar Transito').closest('form'))
    await waitFor(() => expect(transitAPI.update).toHaveBeenCalled())
    const [id, datos] = transitAPI.update.mock.calls[0]
    expect(id).toBe('t1')
    expect(datos.destinationOffice.code).toBe('ES002901')
    expect(datos.guarantee.amount).toBe(1500)
    expect(datos.placeOfLoading).toEqual({ country: 'ES', location: 'Algeciras' })
    expect(datos.goodsItems[0]).toMatchObject({ netWeight: 20, packages: { count: 3, packageType: 'BX', marks: 'LOTE 7' } })
    expect(datos.transport).toMatchObject({ containers: [{ number: 'CSQU3054383' }], seals: [{ number: 'P-1' }] })
    expect(transitAPI.create).not.toHaveBeenCalled()
  })
})
