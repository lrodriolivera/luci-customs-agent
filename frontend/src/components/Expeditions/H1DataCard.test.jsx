import React from 'react'
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const getH1Requirements = vi.fn()
const updateH1Data = vi.fn()
const getH1Status = vi.fn()
const cancelH1 = vi.fn()
const activateH1 = vi.fn()
const getH1RegimeCatalog = vi.fn()
vi.mock('../../services/api', () => ({
  declarationsAPI: {
    getH1RegimeCatalog: (...a) => getH1RegimeCatalog(...a),
    getH1Requirements: (...a) => getH1Requirements(...a), updateH1Data: (...a) => updateH1Data(...a),
    getH1Status: (...a) => getH1Status(...a), cancelH1: (...a) => cancelH1(...a), activateH1: (...a) => activateH1(...a)
  }
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

import H1DataCard from './H1DataCard'
import { olvidarCatalogoRegimenesH1 } from './RegimenH1Campos'

const CATALOGO = {
  combinaciones: [
    { codigo: '4000', solicitado: '40', precedente: '00', grupo: 'Despacho a libre práctica (columna H1 de la UE)', descripcion: 'Despacho a libre práctica con despacho simultáneo a consumo de mercancías', fuente: 'UE' },
    { codigo: '4200', solicitado: '42', precedente: '00', grupo: 'Despacho a libre práctica (columna H1 de la UE)', descripcion: 'Despacho a consumo y a libre práctica de mercancías objeto de entrega exenta del IVA a otro Estado miembro', fuente: 'UE' },
    { codigo: '4071', solicitado: '40', precedente: '71', grupo: 'Procedente de otro régimen', descripcion: 'Despacho a libre práctica con despacho simultáneo a consumo de mercancías · procedente de depósito aduanero', fuente: 'AEAT' },
    { codigo: '7100', solicitado: '71', precedente: '00', grupo: 'Solo con destino Gibraltar', descripcion: 'Inclusión de mercancías en el régimen de depósito aduanero', fuente: 'AEAT', nota: 'La AEAT solo admite el 71 en el H1 con destino Gibraltar.' }
  ],
  adicionales: [
    { codigo: 'C08', grupo: 'UE · Franquicias', descripcion: 'Envíos de particular a particular.', fuente: 'UE' },
    { codigo: 'F48', grupo: 'UE · Otros', descripcion: 'Importación en el marco del régimen especial para las ventas a distancia.', fuente: 'UE' },
    { codigo: '9OR', grupo: 'España · Pendencias (separata 37)', descripcion: 'Despacho provisional pendiente de presentar el certificado de origen', fuente: 'AEAT', nota: 'Genera una pendencia.' }
  ],
  fuentes: { regimen: 'Reglamento de Ejecución (UE) 2015/2447', adicionales: 'UE y AEAT' }
}

const respuesta = (extra = {}) => ({
  data: { data: {
    servicio: 'cau', listo: false, faltan: ['número de la factura comercial', 'nacionalidad del medio de transporte en frontera'],
    datos: { invoiceNumber: '', exporterPostalCode: '', vehicleNationality: '', dispatchAuthorizationScope: 'OSRE' }, ...extra
  } }
})

describe('<H1DataCard />', () => {
  beforeEach(() => {
    getH1Requirements.mockReset()
    updateH1Data.mockReset()
    getH1Status.mockReset()
    cancelH1.mockReset()
    activateH1.mockReset()
    getH1RegimeCatalog.mockReset()
    getH1RegimeCatalog.mockResolvedValue({ data: { data: CATALOGO } })
    olvidarCatalogoRegimenesH1()
  })

  test('régimen 42: pide los números de IVA y el país, y guarda solo lo cambiado', async () => {
    const vacio = { ivaImportador: '', ivaRepresentanteFiscal: '', ivaCliente: '', paisDestino: '', regionDestino: '' }
    getH1Requirements.mockResolvedValue(respuesta({ datos: {
      invoiceNumber: '', exporterPostalCode: '', vehicleNationality: '', dispatchAuthorizationScope: 'global', procedure: '4000', additionalProcedure: '',
      datosRegimen: vacio, clientesIva: { a: '', b: '' }, estadosDeDestino: ['FR', 'IT'], regionesDeDestino: { FR: { 75: 'Paris', 13: 'Bouches-du-Rhône' } },
      partidas: [{ id: 'a', numero: 1, descripcion: 'Sábanas' }, { id: 'b', numero: 2, descripcion: 'Toallas' }]
    } }))
    updateH1Data.mockResolvedValue({})
    const { container } = render(<H1DataCard expedition={{ _id: 'e1', declaration: {} }} />)
    const regimen = await screen.findByLabelText('Régimen solicitado y precedente (casilla 37.1)')
    expect(container.querySelector('#h1-ivaCliente')).toBeNull()

    fireEvent.change(regimen, { target: { value: '4200' } })
    const escribir = (id, value) => fireEvent.change(container.querySelector(id), { target: { value } })
    escribir('#h1-ivaImportador', 'ESB12345674')
    escribir('#h1-ivaCliente', 'FR12345678901')
    // Solo pide la región en los países de la lista oficial.
    escribir('#h1-paisDestino', 'IT')
    expect(container.querySelector('#h1-regionDestino')).toBeNull()
    escribir('#h1-paisDestino', 'FR')
    escribir('#h1-regionDestino', '75')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled()
    escribir('#h1-iva-b', 'PT123456789')
    fireEvent.submit(container.querySelector('form'))

    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', {
      procedure: '4200',
      datosRegimen: { ivaImportador: 'ESB12345674', ivaCliente: 'FR12345678901', paisDestino: 'FR', regionDestino: '75' },
      clientesIva: { b: 'PT123456789' }
    }))
  })

  test('régimen 51: pide su autorización, limita los adicionales y guarda lo de cada partida', async () => {
    const combinaciones = [...CATALOGO.combinaciones, { codigo: '5100', solicitado: '51', precedente: '00', grupo: 'Regímenes especiales', descripcion: 'Perfeccionamiento activo', vincula: 'IPO', supervision: true, adicionales: ['9**'] }]
    getH1RegimeCatalog.mockResolvedValue({ data: { data: { ...CATALOGO, combinaciones } } })
    getH1Requirements.mockResolvedValue(respuesta({ datos: {
      dispatchAuthorizationScope: 'global', procedure: '4000', additionalProcedure: '', datosRegimen: { autorizacionModo: '' }, clientesIva: {},
      regimenPartidas: { a: { referenciaMercancia: '' }, b: { referenciaMercancia: 'P2' } }, partidas: [{ id: 'a', numero: 1, descripcion: 'Sábanas' }, { id: 'b', numero: 2, descripcion: 'Toallas' }]
    } }))
    updateH1Data.mockResolvedValue({})
    const { container } = render(<H1DataCard expedition={{ _id: 'e1', declaration: {} }} />)
    const escribir = (id, value) => fireEvent.change(container.querySelector(id), { target: { value } })
    await screen.findByLabelText('Régimen solicitado y precedente (casilla 37.1)')
    escribir('#h1-procedure', '5100')
    expect([...container.querySelectorAll('#h1-additional-procedure option')].map((o) => o.value)).toEqual(['', '9OR'])
    escribir('#h1-autorizacionModo', 'simplificada')
    escribir('#h1-referenciaMercancia-a', 'P1')
    fireEvent.submit(container.querySelector('form'))
    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', {
      procedure: '5100', datosRegimen: { autorizacionModo: 'simplificada' }, regimenPartidas: { a: { referenciaMercancia: 'P1' } }
    }))
  })

  test('documento de transporte: propone el tipo del modo, lo confirma la agente y se guarda', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ datos: {
      invoiceNumber: '', exporterPostalCode: '', vehicleNationality: '', dispatchAuthorizationScope: 'global',
      transportDocumentType: '', transportDocumentNumber: 'DOC-1', transportDocumentTypeProposed: 'CMR',
      transportDocumentTypes: { BL: 'N705', AWB: 'N740', CMR: 'N730', CIM: 'N720' }
    } }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    const { container } = render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await waitFor(() => expect(container.querySelector('#h1-transport-document-type')).toBeInTheDocument())
    expect(container.querySelector('#h1-transport-document-type')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: /h1TransportDoc.accept|Confirmar/ }))
    expect(container.querySelector('#h1-transport-document-type')).toHaveValue('CMR')
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', { transportDocumentType: 'CMR' }))
  })

  test('con pago aplazado enseña la garantía que se declara (H1-13)', async () => {
    getH1Requirements.mockResolvedValue(respuesta({
      garantia: { guaranteeType: '1', grn: '26ESAGL2800000054' },
      datos: { invoiceNumber: '', exporterPostalCode: '', vehicleNationality: '', dispatchAuthorizationScope: 'global', paymentMethod: 'R' }
    }))
    const { container } = render(<H1DataCard expedition={{ _id: 'e1' }} />)
    expect(await screen.findByText(/h1Guarantee|26ESAGL2800000054/)).toBeInTheDocument()
    // Al cambiar la forma de pago sin guardar deja de ser cierto.
    fireEvent.change(container.querySelector('#h1-payment-method'), { target: { value: 'A' } })
    expect(screen.queryByText(/h1Guarantee|26ESAGL2800000054/)).not.toBeInTheDocument()
  })

  test('régimen: desplegable con las combinaciones oficiales agrupadas y guarda 40.71', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ datos: { invoiceNumber: '', exporterPostalCode: '', vehicleNationality: '', dispatchAuthorizationScope: 'global', procedure: '4000', additionalProcedure: '' } }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    const regimen = await screen.findByLabelText('Régimen solicitado y precedente (casilla 37.1)')
    await waitFor(() => expect(regimen).toHaveValue('4000'))
    expect([...regimen.querySelectorAll('optgroup')].map((g) => g.label)).toEqual([
      'Despacho a libre práctica (columna H1 de la UE)', 'Procedente de otro régimen', 'Solo con destino Gibraltar'
    ])
    expect(screen.getByRole('option', { name: '40.00 – Despacho a libre práctica con despacho simultáneo a consumo de mercancías' })).toBeInTheDocument()

    fireEvent.change(regimen, { target: { value: '4071' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', { procedure: '4071' }))
  })

  test('régimen: avisa de la nota oficial de la combinación elegida (71 solo Gibraltar)', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ datos: { dispatchAuthorizationScope: 'global', procedure: '7100', additionalProcedure: '' } }))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    expect(await screen.findByText('La AEAT solo admite el 71 en el H1 con destino Gibraltar.')).toBeInTheDocument()
  })

  test('régimen adicional: se busca por código o texto y se guarda', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ datos: { dispatchAuthorizationScope: 'global', procedure: '4000', additionalProcedure: '' } }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    const adicional = await screen.findByLabelText('Régimen adicional (casilla 37.2)')
    expect(adicional).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Buscar régimen adicional'), { target: { value: 'particular' } })
    expect([...adicional.options].map((o) => o.value)).toEqual(['', 'C08'])

    fireEvent.change(adicional, { target: { value: 'C08' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', { additionalProcedure: 'C08' }))
  })

  test('un régimen guardado que no está en el catálogo se muestra tal cual, sin perderlo', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ datos: { dispatchAuthorizationScope: 'global', procedure: '4099', additionalProcedure: '' } }))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    const regimen = await screen.findByLabelText('Régimen solicitado y precedente (casilla 37.1)')
    await waitFor(() => expect(regimen).toHaveValue('4099'))
    expect(screen.getByRole('option', { name: '40.99 – no está en el catálogo oficial' })).toBeInTheDocument()
  })

  test('sin catálogo (fallo de red) la tarjeta sigue funcionando sin los desplegables', async () => {
    getH1RegimeCatalog.mockRejectedValue(new Error('red'))
    getH1Requirements.mockResolvedValue(respuesta())
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    expect(await screen.findByText('Faltan datos para presentar el H1:')).toBeInTheDocument()
    expect(await screen.findByText('No se pudo cargar la lista oficial de regímenes.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Régimen solicitado y precedente (casilla 37.1)')).not.toBeInTheDocument()
  })

  test('muestra lo que falta para presentar el H1', async () => {
    getH1Requirements.mockResolvedValue(respuesta())
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    expect(await screen.findByText('Faltan datos para presentar el H1:')).toBeInTheDocument()
    expect(screen.getByText('número de la factura comercial')).toBeInTheDocument()
    expect(getH1Requirements).toHaveBeenCalledWith('e1')
  })

  test('guarda los datos y vuelve a comprobar', async () => {
    getH1Requirements
      .mockResolvedValueOnce(respuesta())
      .mockResolvedValueOnce(respuesta({ listo: true, faltan: [], datos: { invoiceNumber: 'FAC-1', exporterPostalCode: '200000', vehicleNationality: 'PA', dispatchAuthorizationScope: 'global' } }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    fireEvent.change(screen.getByLabelText('Número de la factura comercial'), { target: { value: 'FAC-1' } })
    fireEvent.change(screen.getByLabelText('Código postal del exportador'), { target: { value: '200000' } })
    fireEvent.change(screen.getByLabelText('Nacionalidad del medio de transporte en frontera'), { target: { value: 'PA' } })
    fireEvent.change(screen.getByLabelText('Autorización de despacho del representante'), { target: { value: 'global' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', { invoiceNumber: 'FAC-1', exporterPostalCode: '200000', vehicleNationality: 'PA', dispatchAuthorizationScope: 'global' }))
    expect(await screen.findByText('El expediente tiene todos los datos que exige el H1.')).toBeInTheDocument()
  })

  test('la autorización global va primera y se elige la forma de pago (UAT 16/Nov/2026)', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ datos: { invoiceNumber: '', exporterPostalCode: '', vehicleNationality: '', dispatchAuthorizationScope: 'global', paymentMethod: '' } }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    const autorizacion = screen.getByLabelText('Autorización de despacho del representante')
    expect(autorizacion).toHaveValue('global')
    expect(autorizacion.options[0].value).toBe('global')

    const pago = screen.getByLabelText('Forma de pago')
    expect([...pago.options].map((o) => o.textContent)).toEqual([
      'La configurada en Ajustes de la agencia', 'A · Pago previo al levante (modelo 031)', 'R · Pago aplazado con garantía del agente'
    ])
    fireEvent.change(pago, { target: { value: 'R' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', { paymentMethod: 'R' }))
  })

  const conIncoterm = (incoterm, gastosASumar, extra = {}) => respuesta({ datos: {
    invoiceNumber: 'FAC-1', exporterPostalCode: '200000', vehicleNationality: 'PA', dispatchAuthorizationScope: 'OSRE',
    incoterm, gastosASumar, freightAmount: null, freightCurrency: 'EUR', insuranceAmount: null, insuranceCurrency: 'EUR', ...extra
  } })

  test('FOB: pide flete y seguro con su divisa y los guarda', async () => {
    getH1Requirements.mockResolvedValue(conIncoterm('FOB', { flete: true, seguro: true }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.getByText(/Con FOB el precio no incluye el flete ni el seguro/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Flete hasta la entrada en la UE'), { target: { value: '1123.40' } })
    fireEvent.change(screen.getByLabelText('Divisa del flete'), { target: { value: 'USD' } })
    fireEvent.change(screen.getByLabelText('Seguro hasta la entrada en la UE'), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    // Solo lo cambiado (los datos ya guardados no se reenvian); cada importe con su divisa.
    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', {
      freightAmount: '1123.40', freightCurrency: 'USD', insuranceAmount: '0', insuranceCurrency: 'EUR'
    }))
  })

  test('CFR: solo pide el seguro', async () => {
    getH1Requirements.mockResolvedValue(conIncoterm('CFR', { flete: false, seguro: true }))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.queryByLabelText('Flete hasta la entrada en la UE')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Seguro hasta la entrada en la UE')).toBeInTheDocument()
    expect(screen.getByText(/Con CFR el precio incluye el flete, no el seguro/)).toBeInTheDocument()
  })

  test('CIF: no pide nada porque el precio ya los incluye', async () => {
    getH1Requirements.mockResolvedValue(conIncoterm('CIF', { flete: false, seguro: false }))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.queryByLabelText('Flete hasta la entrada en la UE')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Seguro hasta la entrada en la UE')).not.toBeInTheDocument()
    expect(screen.getByText(/Con CIF el precio ya incluye el flete y el seguro/)).toBeInTheDocument()
  })

  test('factura en una divisa sin tipo del BCE: pide el cambio aplicado y lo guarda', async () => {
    getH1Requirements.mockResolvedValue(conIncoterm('CIF', { flete: false, seguro: false }, { invoiceCurrency: 'MAD', invoiceCurrencyWithoutBce: true, appliedExchangeRate: null }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.getByText(/El BCE no cotiza MAD/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Cambio aplicado: 1 EUR = … MAD'), { target: { value: '10.8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', expect.objectContaining({ appliedExchangeRate: '10.8' })))
  })

  test('con una divisa del BCE no pide cambio aplicado', async () => {
    getH1Requirements.mockResolvedValue(conIncoterm('CIF', { flete: false, seguro: false }, { invoiceCurrency: 'USD', invoiceCurrencyWithoutBce: false, appliedExchangeRate: null }))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.queryByLabelText(/Cambio aplicado/)).not.toBeInTheDocument()
  })

  const CODIGOS = { AB: 'Comisiones y gastos de corretaje, salvo comisiones de compra', AI: 'Cánones y derechos de licencia', BF: 'Comisiones de compra' }
  const conDeduccion = (incoterm, regla, extra = {}) => conIncoterm(incoterm, { flete: false, seguro: false }, {
    transporteTrasLaEntrada: regla, freightAfterEntryAmount: null, freightAfterEntryCurrency: 'EUR', otherAdjustments: [], codigosDeAjuste: CODIGOS, ...extra
  })

  test('DAP: pide el transporte desde la entrada en la UE (deducción BA) y lo guarda', async () => {
    getH1Requirements.mockResolvedValue(conDeduccion('DAP', 'exigir'))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.getByText(/Con DAP el precio incluye el transporte desde la entrada en la UE/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Transporte desde la entrada en la UE'), { target: { value: '350' } })
    fireEvent.change(screen.getByLabelText('Divisa del transporte desde la entrada en la UE'), { target: { value: 'USD' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', expect.objectContaining({ freightAfterEntryAmount: '350', freightAfterEntryCurrency: 'USD' })))
    expect(updateH1Data.mock.calls[0][1].otherAdjustments).toBeUndefined()
  })

  test('FOB: no pide el transporte posterior a la entrada', async () => {
    getH1Requirements.mockResolvedValue(conDeduccion('FOB', null))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.queryByLabelText('Transporte desde la entrada en la UE')).not.toBeInTheDocument()
  })

  test('otros ajustes del valor: añade uno, elige código e importe, y los guarda; también se pueden quitar', async () => {
    getH1Requirements.mockResolvedValue(conDeduccion('CIF', 'admitir', { otherAdjustments: [{ code: 'BF', amount: 50, currency: 'EUR' }] }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    fireEvent.click(screen.getByRole('button', { name: 'Añadir ajuste' }))
    fireEvent.change(screen.getByLabelText('Código del ajuste 2'), { target: { value: 'AI' } })
    fireEvent.change(screen.getByLabelText('Importe del ajuste 2'), { target: { value: '1200' } })
    fireEvent.change(screen.getByLabelText('Divisa del ajuste 2'), { target: { value: 'USD' } })
    fireEvent.click(screen.getByRole('button', { name: 'Quitar el ajuste 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', expect.objectContaining({
      otherAdjustments: [{ code: 'AI', amount: '1200', currency: 'USD' }]
    })))
  })

  test('gastos de la base del IVA: añade THC y T3 con el aviso de la naviera y los guarda', async () => {
    getH1Requirements.mockResolvedValue(conDeduccion('CIF', 'admitir', {
      vatAdditions: [], conceptosBaseIva: { THC: 'THC · manipulación en la terminal de destino', T3: 'T3 · tasa portuaria de la mercancía', OTHER: 'Otros gastos' }
    }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.getByText('Si la naviera factura estos gastos con IVA, no los incluyas aquí.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Añadir THC' }))
    fireEvent.click(screen.getByRole('button', { name: 'Añadir T3' }))
    fireEvent.change(screen.getByLabelText('Importe del gasto 1 de la base del IVA'), { target: { value: '200' } })
    fireEvent.change(screen.getByLabelText('Importe del gasto 2 de la base del IVA'), { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', expect.objectContaining({
      vatAdditions: [{ concept: 'THC', amount: '200', currency: 'EUR' }, { concept: 'T3', amount: '100', currency: 'EUR' }]
    })))
    expect(updateH1Data.mock.calls[0][1].otherAdjustments).toBeUndefined()
  })

  // UAT 16/Nov/2026: la tarjeta guardaba con los valores de cuando se abrio la
  // pagina y borraba lo aplicado desde la factura (numero y CP del exportador).
  test('solo envia los campos cambiados: no pisa lo que otra tarjeta relleno', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ datos: { invoiceNumber: 'FAC-9', exporterPostalCode: '315040', vehicleNationality: '', dispatchAuthorizationScope: 'OSRE' } }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    const onCambio = vi.fn()
    render(<H1DataCard expedition={{ _id: 'e1' }} onCambio={onCambio} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    fireEvent.change(screen.getByLabelText('Nacionalidad del medio de transporte en frontera'), { target: { value: 'HK' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', { vehicleNationality: 'HK' }))
    await waitFor(() => expect(onCambio).toHaveBeenCalled())
  })

  test('se recarga cuando el expediente cambia en otra parte de la pantalla', async () => {
    getH1Requirements
      .mockResolvedValueOnce(respuesta())
      .mockResolvedValueOnce(respuesta({ datos: { invoiceNumber: 'NBT-1', exporterPostalCode: '315040', vehicleNationality: '', dispatchAuthorizationScope: 'OSRE' } }))
    const { rerender } = render(<H1DataCard expedition={{ _id: 'e1', updatedAt: 't1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    rerender(<H1DataCard expedition={{ _id: 'e1', updatedAt: 't2' }} />)

    await waitFor(() => expect(screen.getByLabelText('Número de la factura comercial')).toHaveValue('NBT-1'))
    expect(getH1Requirements).toHaveBeenCalledTimes(2)
  })

  test('con cambios sin guardar no se recarga al cambiar el expediente', async () => {
    getH1Requirements.mockResolvedValue(respuesta())
    const { rerender } = render(<H1DataCard expedition={{ _id: 'e1', updatedAt: 't1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')
    fireEvent.change(screen.getByLabelText('Número de la factura comercial'), { target: { value: 'A-MANO' } })

    rerender(<H1DataCard expedition={{ _id: 'e1', updatedAt: 't2' }} />)

    await new Promise((r) => setTimeout(r, 50))
    expect(getH1Requirements).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('Número de la factura comercial')).toHaveValue('A-MANO')
  })

  test('sin cambios no deja guardar', async () => {
    getH1Requirements.mockResolvedValue(respuesta())
    render(<H1DataCard expedition={{ _id: 'e1' }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
  })

  test('avisa de que el servicio nuevo aún no está activado', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ servicio: 'precau' }))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    expect(await screen.findByText(/se presenta todavía por el servicio anterior/)).toBeInTheDocument()
  })

  test('si la comprobación falla lo dice', async () => {
    getH1Requirements.mockRejectedValue({ response: { data: { error: 'Error al comprobar los datos del H1' } } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Error al comprobar los datos del H1')
  })

  test('una declaración presentada por el servicio nuevo permite consultar su estado en la AEAT', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [] }))
    getH1Status.mockResolvedValue({ data: { data: {
      estado: { operacionRegistrada: '64', levante: 'P', pago: 'PL', circuito: 'N', fechaAdmision: '2026-11-12T10:57:04', fechaLevante: null, certificadosRequeridos: 'S',
        textos: { operacionRegistrada: 'Declaración completa activada', levante: 'Pendiente de despacho', pago: null, documentacionPendiente: 'Aduana de presentación' } },
      liquidacion: { totalAPagar: 3552 }, documentosSolicitados: [{ tipo: 'N380', descripcion: 'Factura comercial', partida: 1 }], notificaciones: [{ codigo: '1', texto: 'Aporte la factura' }]
    } } })
    render(<H1DataCard expedition={{ _id: 'e1', declaration: { mrn: '26ES002801I01BMDR0', aeatResponse: { servicio: 'CC415AV1' } } }} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Consultar estado en la AEAT' }))

    expect(await screen.findByText('Naranja (revisión documental)')).toBeInTheDocument()
    expect(getH1Status).toHaveBeenCalledWith('e1')
    expect(screen.getByText('12/11/2026 10:57')).toBeInTheDocument()
    expect(screen.getByText('Declaración completa activada (64)')).toBeInTheDocument()
    expect(screen.getByText('Pendiente de despacho (P)')).toBeInTheDocument()
    // Un código que no está en la guía se muestra tal cual.
    expect(screen.getByText('PL')).toBeInTheDocument()
    expect(screen.getByText('Hay una solicitud de documentación pendiente (aduana de presentación).')).toBeInTheDocument()
    expect(screen.getByText('3.552,00 EUR')).toBeInTheDocument()
    expect(screen.getByText('La AEAT exige certificados de otros organismos.')).toBeInTheDocument()
    expect(screen.getByText('N380 — Factura comercial (partida 1)')).toBeInTheDocument()
    expect(screen.getByText('Aporte la factura')).toBeInTheDocument()
  })

  const presentada = { _id: 'e1', declaration: { mrn: '26ES002801I01BMVR2', aeatResponse: { servicio: 'CC415AV1', responseCode: '64' } } }

  test('una declaración activada no se anula desde aquí: dice que hay que pedírselo a la aduana', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: false } }))
    render(<H1DataCard expedition={presentada} soloEstado />)

    fireEvent.click(await screen.findByRole('button', { name: 'Anular declaración' }))

    expect(await screen.findByText(/hay que solicitar la anulación a la aduana/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Motivo de la anulación')).not.toBeInTheDocument()
    expect(cancelH1).not.toHaveBeenCalled()
  })

  test('una predeclaración se anula tras confirmar y con motivo', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: true } }))
    cancelH1.mockResolvedValue({ data: { success: true, data: { tipo: 'anulada' } } })
    render(<H1DataCard expedition={presentada} soloEstado />)

    fireEvent.click(await screen.findByRole('button', { name: 'Anular declaración' }))
    const confirmar = screen.getByRole('button', { name: 'Confirmar anulación' })
    expect(confirmar).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Motivo de la anulación'), { target: { value: 'Error en el número de bultos' } })
    fireEvent.click(confirmar)

    await waitFor(() => expect(cancelH1).toHaveBeenCalledWith('e1', 'Error en el número de bultos'))
    expect(await screen.findByText('La AEAT ha aceptado la anulación.')).toBeInTheDocument()
  })

  // btn-primary (styles/index.css) pinta un gradiente (bg-gradient-to-r ...) que
  // es una background-image: tapa el bg-red-600 (background-color) aunque la
  // clase este en el elemento, y el boton sale azul en vez de rojo. btn-danger
  // ya existe para esto (bg-red-600 solido, sin gradiente).
  test('el botón de confirmar anulación usa btn-danger, no btn-primary con bg-red-600 (el gradiente lo tapa)', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: true } }))
    render(<H1DataCard expedition={presentada} soloEstado />)

    fireEvent.click(await screen.findByRole('button', { name: 'Anular declaración' }))
    const confirmar = screen.getByRole('button', { name: 'Confirmar anulación' })

    expect(confirmar.className).not.toContain('btn-primary')
    expect(confirmar.className).toContain('btn-danger')
  })

  test('si la AEAT rechaza la anulación muestra su motivo', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: true } }))
    cancelH1.mockRejectedValue({ response: { status: 400, data: { success: false, error: '20001 La declaración tiene intención de control' } } })
    render(<H1DataCard expedition={presentada} soloEstado />)

    fireEvent.click(await screen.findByRole('button', { name: 'Anular declaración' }))
    fireEvent.change(screen.getByLabelText('Motivo de la anulación'), { target: { value: 'Duplicada por error' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar anulación' }))

    expect(await screen.findByText(/20001 La declaración tiene intención de control/)).toBeInTheDocument()
  })

  test('cancelar el cuadro no envía nada', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: true } }))
    render(<H1DataCard expedition={presentada} soloEstado />)

    fireEvent.click(await screen.findByRole('button', { name: 'Anular declaración' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(screen.queryByLabelText('Motivo de la anulación')).not.toBeInTheDocument()
    expect(cancelH1).not.toHaveBeenCalled()
  })

  const comparacion = (cuadra, a00Aeat) => ({
    cuadra, totalLuci: 3534.8, totalAeat: 3534.8 + (a00Aeat - 1194.19), diferencia: Math.round((a00Aeat - 1194.19) * 100) / 100,
    partidas: [{ numero: 1, tributos: [
      { tipo: 'A00', luci: { base: 9951.55, cuota: 1194.19 }, aeat: { base: 9951.55, cuota: a00Aeat }, diferencia: Math.round((a00Aeat - 1194.19) * 100) / 100 },
      { tipo: 'B00', luci: { base: 11145.74, cuota: 2340.61 }, aeat: { base: 11145.74, cuota: 2340.61 }, diferencia: 0 }
    ] }]
  })
  const CERT = { requeridos: 'S', partidas: [{ numero: 1, organismos: [
    { organismo: 'SIF01', nombre: 'SOIVRE Mº Comercio', medidas: [{ medida: 'COM', documentos: ['1310', '1314'] }] },
    { organismo: 'SIF11', nombre: 'SOIVRE PUE', medidas: [{ medida: 'COM', documentos: ['1235'] }] }
  ] }] }

  test('muestra la liquidación de la AEAT junto a la de LUCI y dice que cuadra', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: false },
      liquidacionAeat: { fuente: 'presentacion', comparacion: comparacion(true, 1194.19), certificados: CERT } }))
    render(<H1DataCard expedition={presentada} soloEstado />)

    const tabla = await screen.findByRole('table', { name: 'Liquidación de LUCI frente a la de la AEAT' })
    expect(tabla).toHaveTextContent('Arancel')
    expect(tabla).toHaveTextContent('IVA')
    expect(tabla).toHaveTextContent('1.194,19')
    expect(screen.getByText('La liquidación de la AEAT coincide al céntimo con la de LUCI.')).toBeInTheDocument()
  })

  test('señala la diferencia cuando no cuadra', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: false },
      liquidacionAeat: { fuente: 'consulta', comparacion: comparacion(false, 1200), certificados: null } }))
    render(<H1DataCard expedition={presentada} soloEstado />)

    expect(await screen.findByText(/La AEAT liquida 5,81 EUR más que LUCI/)).toBeInTheDocument()
    // En la fila del arancel y en el total.
    expect(screen.getAllByText('+5,81')).toHaveLength(2)
  })

  test('con diferencia total 0 no dice que la AEAT liquida 0,00 EUR más (H1-06, H1-11)', async () => {
    const conArancelCero = { ...comparacion(false, 1194.19), partidas: [{ numero: 1, tributos: [
      { tipo: 'A00', luci: { base: 1000, cuota: 0 }, aeat: null, diferencia: 0 },
      { tipo: 'B00', luci: { base: 1000, cuota: 210 }, aeat: { base: 900, cuota: 210 }, diferencia: 0 }
    ] }] }
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: false },
      liquidacionAeat: { fuente: 'consulta', comparacion: conArancelCero, certificados: null } }))
    render(<H1DataCard expedition={presentada} soloEstado />)

    expect(await screen.findByText(/El total de la AEAT es el mismo que el de LUCI/)).toBeInTheDocument()
    expect(screen.queryByText(/La AEAT liquida/)).not.toBeInTheDocument()
    expect(screen.getByText('Arancel (A00)').closest('tr')).not.toHaveClass('bg-red-50')
    expect(screen.getByText('IVA (B00)').closest('tr')).toHaveClass('bg-red-50')
  })

  test('lista los certificados que exige la AEAT por partida y organismo', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: false },
      liquidacionAeat: { fuente: 'presentacion', comparacion: null, certificados: CERT } }))
    render(<H1DataCard expedition={presentada} soloEstado />)

    expect(await screen.findByText('Certificados que exige la AEAT')).toBeInTheDocument()
    expect(screen.getByText(/Partida 1 · SOIVRE Mº Comercio \(SIF01\): 1310, 1314/)).toBeInTheDocument()
    expect(screen.getByText(/Partida 1 · SOIVRE PUE \(SIF11\): 1235/)).toBeInTheDocument()
  })

  test('la consulta de estado actualiza la comparación', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: false },
      liquidacionAeat: { fuente: 'presentacion', comparacion: comparacion(true, 1194.19), certificados: null } }))
    getH1Status.mockResolvedValue({ data: { data: { estado: { operacionRegistrada: '64', textos: {} },
      liquidacionAeat: { fuente: 'consulta', comparacion: comparacion(false, 1200), certificados: null } } } })
    render(<H1DataCard expedition={presentada} soloEstado />)
    await screen.findByText('La liquidación de la AEAT coincide al céntimo con la de LUCI.')

    fireEvent.click(screen.getByRole('button', { name: 'Consultar estado en la AEAT' }))

    expect(await screen.findByText(/La AEAT liquida 5,81 EUR más que LUCI/)).toBeInTheDocument()
  })

  const PENDIENTE = { modo: 'Operador', numeroRegistro: '26ES009999I00270R1', pendiente: true, activadaEn: null }

  test('una predeclaración pendiente se activa tras confirmar y avisa al expediente', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: true }, predeclaracion: PENDIENTE }))
    activateH1.mockResolvedValue({ data: { success: true, data: { mrn: '26ES009999I00270R1', channel: 'yellow' } } })
    const onCambio = vi.fn()
    render(<H1DataCard expedition={presentada} soloEstado onCambio={onCambio} />)

    expect(await screen.findByText(/Predeclaración pendiente de activar · nº de registro 26ES009999I00270R1/)).toBeInTheDocument()
    expect(screen.getByText(/tipo de cambio del día de la activación/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Activar declaración' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar activación' }))

    await waitFor(() => expect(activateH1).toHaveBeenCalledWith('e1'))
    expect(await screen.findByText('La AEAT ha activado la declaración.')).toBeInTheDocument()
    expect(onCambio).toHaveBeenCalled()
  })

  test('si la AEAT rechaza la activación muestra su motivo', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: true }, predeclaracion: PENDIENTE }))
    activateH1.mockRejectedValue({ response: { data: { error: '80008 No existe el documento declarado' } } })
    render(<H1DataCard expedition={presentada} soloEstado />)

    fireEvent.click(await screen.findByRole('button', { name: 'Activar declaración' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar activación' }))

    expect(await screen.findByText(/80008 No existe el documento declarado/)).toBeInTheDocument()
  })

  test('una predeclaración que activa la aduana, o ya activada, no ofrece activar', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ listo: true, faltan: [], anulacion: { presentada: true, anulable: false },
      predeclaracion: { ...PENDIENTE, pendiente: false, activadaEn: '2026-11-13T07:57:09Z' } }))
    render(<H1DataCard expedition={presentada} soloEstado />)
    await screen.findByRole('button', { name: 'Anular declaración' })

    expect(screen.queryByRole('button', { name: 'Activar declaración' })).not.toBeInTheDocument()
  })

  test('sin MRN, o presentada por el DUA anterior, no ofrece la consulta', async () => {
    getH1Requirements.mockResolvedValue(respuesta())
    render(<H1DataCard expedition={{ _id: 'e1', declaration: { mrn: 'X', aeatResponse: {} } }} />)
    await screen.findByText('Faltan datos para presentar el H1:')

    expect(screen.queryByRole('button', { name: 'Consultar estado en la AEAT' })).not.toBeInTheDocument()
  })

  test('con la declaración ya presentada solo ofrece la consulta de estado', async () => {
    getH1Requirements.mockResolvedValue(respuesta())
    render(<H1DataCard soloEstado expedition={{ _id: 'e1', declaration: { mrn: '26ES002801I01BMNR0', aeatResponse: { servicio: 'CC415AV1' } } }} />)

    expect(await screen.findByRole('button', { name: 'Consultar estado en la AEAT' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument()
    expect(screen.queryByText('Faltan datos para presentar el H1:')).not.toBeInTheDocument()
  })
  const AVISO = 'La aduana elegida (ES003001) no es la del recinto donde están las mercancías (ES002801): el H1 se presentará en ES002801. Presentarlo en otra aduana es despacho centralizado y exige la autorización C513 de la AEAT, que LUCI no gestiona.'
  const conAviso = (extra = {}) => respuesta({ avisos: [{ codigo: 'ADUANA_DISTINTA_DEL_RECINTO', elegida: 'ES003001', recinto: 'ES002801', texto: AVISO }], ...extra })

  test('avisa si la aduana elegida no es la del recinto, junto a lo que falta', async () => {
    getH1Requirements.mockResolvedValue(conAviso())
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    expect(await screen.findByText('Faltan datos para presentar el H1:')).toBeInTheDocument()
    const aviso = screen.getByText(AVISO)
    expect(aviso.closest('[role="status"]')).not.toBeNull()
  })

  test('el aviso también sale con el expediente listo y no impide presentar', async () => {
    getH1Requirements.mockResolvedValue(conAviso({ listo: true, faltan: [] }))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    expect(await screen.findByText('El expediente tiene todos los datos que exige el H1.')).toBeInTheDocument()
    expect(screen.getByText(AVISO)).toBeInTheDocument()
  })

  test('sin avisos no muestra la caja', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ avisos: [] }))
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    await screen.findByText('Faltan datos para presentar el H1:')
    expect(screen.queryByText(/no es la del recinto/)).not.toBeInTheDocument()
  })

  test('con soloEstado no muestra el aviso', async () => {
    getH1Requirements.mockResolvedValue(conAviso({ listo: true, faltan: [], anulacion: { presentada: true, anulable: false } }))
    render(<H1DataCard expedition={presentada} soloEstado />)

    expect(await screen.findByRole('button', { name: 'Consultar estado en la AEAT' })).toBeInTheDocument()
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument()
  })

  test('ubicación, provincia de destino y preferencia se pueden indicar y se guardan', async () => {
    getH1Requirements.mockResolvedValue(respuesta({ datos: {
      dispatchAuthorizationScope: 'global', goodsLocation: '', regionOfDestination: '', preference: '100',
      preferenciasAdmitidas: { 100: 'Régimen arancelario erga omnes', 300: 'Otras preferencias arancelarias (acuerdos)' }
    } }))
    updateH1Data.mockResolvedValue({ data: { success: true } })
    render(<H1DataCard expedition={{ _id: 'e1' }} />)

    fireEvent.change(await screen.findByLabelText('Preferencia (casilla 36)'), { target: { value: '300' } })
    fireEvent.change(screen.getByLabelText('Ubicación de las mercancías (recinto y almacén)'), { target: { value: '4601ABCDEF' } })
    fireEvent.change(screen.getByLabelText('Provincia de destino'), { target: { value: '46' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(updateH1Data).toHaveBeenCalledWith('e1', { preference: '300', goodsLocation: '4601ABCDEF', regionOfDestination: '46' }))
  })
})
