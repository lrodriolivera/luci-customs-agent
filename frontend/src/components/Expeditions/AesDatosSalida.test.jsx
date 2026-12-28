import { describe, test, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import AesDatosSalida from './AesDatosSalida'
import { declarationsAPI } from '../../services/api'
import toast from 'react-hot-toast'

vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))
vi.mock('../../services/api', () => ({ declarationsAPI: { update: vi.fn() } }))

const expedicion = { _id: 'exp1', declaration: { type: 'AES', officeOfExit: 'ES004601', goodsLocation: '' } }

describe('AesDatosSalida', () => {
  beforeEach(() => vi.clearAllMocks())

  test('muestra lo guardado y envía la aduana de salida y la ubicación', async () => {
    declarationsAPI.update.mockResolvedValue({ data: { success: true } })
    const onGuardado = vi.fn()
    render(<AesDatosSalida expedition={expedicion} onGuardado={onGuardado} />)
    expect(screen.getByLabelText('Aduana de salida')).toHaveValue('ES004601')
    fireEvent.change(screen.getByLabelText('Ubicación de las mercancías'), { target: { value: '2801aaaaac' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del AES' }))
    await waitFor(() => expect(declarationsAPI.update).toHaveBeenCalledWith('exp1', expect.objectContaining({ officeOfExit: 'ES004601', goodsLocation: '2801AAAAAC' })))
    expect(toast.success).toHaveBeenCalled()
    expect(onGuardado).toHaveBeenCalled()
  })

  // Sin la lectura con IA no habia donde escribir la factura y la AES no se podia presentar.
  test('deja escribir a mano el número de la factura', async () => {
    declarationsAPI.update.mockResolvedValue({ data: { success: true } })
    render(<AesDatosSalida expedition={expedicion} onGuardado={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Número de la factura comercial'), { target: { value: ' F-2026/7 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del AES' }))
    await waitFor(() => expect(declarationsAPI.update.mock.calls[0][1].invoiceNumber).toBe('F-2026/7'))
  })

  test('un exportador particular se marca con su naturaleza de la transacción (AES-10)', async () => {
    declarationsAPI.update.mockResolvedValue({ data: { success: true } })
    render(<AesDatosSalida expedition={expedicion} onGuardado={vi.fn()} />)
    expect(screen.queryByLabelText('Naturaleza de la transacción')).toBeNull()
    fireEvent.click(screen.getByLabelText('El exportador es un particular'))
    fireEvent.change(screen.getByLabelText('Naturaleza de la transacción'), { target: { value: '21' } })
    fireEvent.change(screen.getByLabelText('Autorización de despacho por operación'), { target: { value: 'OSRE' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del AES' }))
    await waitFor(() => expect(declarationsAPI.update.mock.calls[0][1].aes).toMatchObject({ exportadorParticular: true, naturalezaTransaccion: '21', autorizacionDespacho: 'OSRE' }))
  })

  test('con alcohol pide el régimen de impuestos especiales y lo guarda', async () => {
    declarationsAPI.update.mockResolvedValue({ data: { success: true } })
    render(<AesDatosSalida expedition={{ ...expedicion, goods: [{ taricCode: '2208303000' }] }} onGuardado={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Impuestos especiales (régimen adicional)'), { target: { value: '125' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del AES' }))
    await waitFor(() => expect(declarationsAPI.update.mock.calls[0][1].aes.regimenIiee).toBe('125'))
  })

  test('sin productos con impuestos especiales no enseña ese campo', () => {
    render(<AesDatosSalida expedition={{ ...expedicion, goods: [{ taricCode: '6109100010' }] }} onGuardado={vi.fn()} />)
    expect(screen.queryByLabelText('Impuestos especiales (régimen adicional)')).toBeNull()
  })

  test('enseña y deja corregir los contenedores con sus precintos', async () => {
    declarationsAPI.update.mockResolvedValue({ data: { success: true } })
    const exp = { ...expedicion, transport: { containers: [{ number: 'MSCU1234565', sealNumber: 'ES001' }] } }
    render(<AesDatosSalida expedition={exp} onGuardado={vi.fn()} />)
    expect(screen.getByLabelText('Precintos del contenedor 1')).toHaveValue('ES001')
    fireEvent.change(screen.getByLabelText('Precintos del contenedor 1'), { target: { value: 'ES001, ES002' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del AES' }))
    await waitFor(() => expect(declarationsAPI.update.mock.calls[0][1].containers).toEqual([{ number: 'MSCU1234565', sealNumber: 'ES001, ES002', goodsItems: '' }]))
  })

  test('salida indirecta: pide el transporte interior y avisa de la llegada a la aduana de salida', async () => {
    declarationsAPI.update.mockResolvedValue({ data: { success: true } })
    const exp = { _id: 'exp1', consignee: { address: { country: 'US' } }, declaration: { type: 'AES', customsOffice: 'ES002801', officeOfExit: 'ES002801' } }
    render(<AesDatosSalida expedition={exp} onGuardado={vi.fn()} />)
    expect(screen.queryByLabelText('Modo')).toBeNull()
    expect(screen.getByLabelText('Países de la ruta')).toHaveValue('ES, US')
    expect(screen.getByText(/Security = 2/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Aduana de salida'), { target: { value: 'ES001101' } })
    expect(screen.getByRole('note')).toHaveTextContent(/ES001101.*CC507C.*propio circuito/)
    fireEvent.change(screen.getByLabelText('Modo'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('Matrícula o identificación'), { target: { value: '1234bcd' } })
    fireEvent.change(screen.getByLabelText('Nacionalidad'), { target: { value: 'es' } })
    fireEvent.change(screen.getByLabelText('Países de la ruta'), { target: { value: 'es, ma, us' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del AES' }))
    await waitFor(() => expect(declarationsAPI.update.mock.calls[0][1].aes).toMatchObject({
      inlandTransportMode: '3', inlandVehicleId: '1234BCD', inlandVehicleNationality: 'ES', routingCountries: 'ES, MA, US'
    }))
  })

  test('avisa si un incoterm de destino lleva la ciudad del exportador (AES-14)', () => {
    const con = (code, place) => ({ _id: 'exp1', declaration: { type: 'AES' }, client: { address: { city: 'Logroño' } }, incoterm: { code, place } })
    const { rerender } = render(<AesDatosSalida expedition={con('DAP', 'LOGRONO')} onGuardado={vi.fn()} />)
    expect(screen.getByRole('note')).toHaveTextContent(/DAP LOGRONO.*país de destino/)
    rerender(<AesDatosSalida expedition={con('DAP', 'Alesund')} onGuardado={vi.fn()} />)
    expect(screen.queryByRole('note')).toBeNull()
    rerender(<AesDatosSalida expedition={con('EXW', 'Logroño')} onGuardado={vi.fn()} />)
    expect(screen.queryByRole('note')).toBeNull()
  })

  test('muestra el error del backend', async () => {
    declarationsAPI.update.mockRejectedValue({ response: { data: { error: 'La aduana de salida es un código de 8 caracteres' } } })
    render(<AesDatosSalida expedition={expedicion} onGuardado={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Guardar datos del AES' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('La aduana de salida es un código de 8 caracteres'))
  })
})
