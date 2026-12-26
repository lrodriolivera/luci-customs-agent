import { describe, test, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import GroupageCard, { isMaritime, differsFromExpedition } from './GroupageCard'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts) => (opts ? `${key}:${JSON.stringify(opts)}` : key) })
}))

const expedition = {
  transportMode: 'SEA',
  goodsSummary: { totalPackages: 12, totalGrossWeight: 1050.5 },
  transport: { carrier: 'MSC' }
}

const renderCard = (props = {}) => {
  const onSave = vi.fn()
  render(<GroupageCard expedition={expedition} isSaving={false} onSave={onSave} {...props} />)
  return { onSave }
}

const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('GroupageCard', () => {
  test('sin tipo de carga no pide la sumaria ni muestra la regla', () => {
    renderCard()

    expect(screen.queryByLabelText('groupage.summaryNumber')).not.toBeInTheDocument()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  test('al marcar grupaje explica la regla y muestra los totales del expediente para contrastar', () => {
    renderCard()

    change('groupage.loadType', 'LCL')

    expect(screen.getByRole('note')).toHaveTextContent('groupage.ruleText')
    expect(screen.getByText('groupage.expeditionTotals:{"packages":12,"weight":"1050,5"}')).toBeInTheDocument()
  })

  test('guarda el tipo de carga y la sumaria con bultos y peso como números', () => {
    const { onSave } = renderCard()

    change('groupage.loadType', 'LCL')
    change('groupage.summaryNumber', ' 46112600012345 ')
    change('groupage.summaryItem', '3')
    change('groupage.summaryPackages', '12')
    change('groupage.summaryGrossWeight', '1050.5')
    fireEvent.click(screen.getByText('common.save'))

    expect(onSave).toHaveBeenCalledWith({
      loadType: 'LCL',
      summaryDeclaration: { number: '46112600012345', item: '3', packages: 12, grossWeight: 1050.5 }
    })
  })

  test('grupaje sin sumaria todavía: se guarda el tipo de carga y la sumaria queda sin definir', () => {
    const { onSave } = renderCard()

    change('groupage.loadType', 'LCL')
    fireEvent.click(screen.getByText('common.save'))

    expect(onSave).toHaveBeenCalledWith({ loadType: 'LCL', summaryDeclaration: undefined })
  })

  test('quitar el tipo de carga lo envía sin definir, no como cadena vacía', () => {
    const { onSave } = renderCard({ expedition: { ...expedition, transport: { loadType: 'FCL' } } })

    change('groupage.loadType', '')
    fireEvent.click(screen.getByText('common.save'))

    expect(onSave).toHaveBeenCalledWith({ loadType: undefined, summaryDeclaration: undefined })
  })

  test('carga los datos ya registrados en el expediente', () => {
    renderCard({
      expedition: {
        ...expedition,
        transport: { loadType: 'LCL', summaryDeclaration: { number: 'S-1', item: '2', packages: 12, grossWeight: 1050.5 } }
      }
    })

    expect(screen.getByLabelText('groupage.loadType')).toHaveValue('LCL')
    expect(screen.getByLabelText('groupage.summaryNumber')).toHaveValue('S-1')
    expect(screen.getByLabelText('groupage.summaryPackages')).toHaveValue(12)
  })

  describe('consulta en la AEAT', () => {
    const conSumaria = (aeat) => ({
      ...expedition,
      transport: { loadType: 'LCL', summaryDeclaration: { number: '46116000123', item: '3', packages: 12, grossWeight: 1050.5, aeat } }
    })

    test('sin sumaria guardada no hay nada que consultar', () => {
      renderCard({ onVerify: vi.fn() })
      expect(screen.queryByText('groupage.verify')).not.toBeInTheDocument()
    })

    test('con la sumaria guardada se puede consultar en la AEAT', () => {
      const onVerify = vi.fn()
      renderCard({ expedition: conSumaria(undefined), onVerify })

      fireEvent.click(screen.getByText('groupage.verify'))

      expect(onVerify).toHaveBeenCalledTimes(1)
    })

    test('muestra lo que respondió la AEAT: estado, bultos, kilos, saldo, conocimiento y ubicación', () => {
      renderCard({
        expedition: conSumaria({
          verified: true, environment: 'ES.AEAT', itemStatus: 'AC', itemStatusText: 'Activa', isMaster: false,
          packages: 12, grossWeight: 1050.5, packagesBalance: 12, billOfLading: 'BL-1', location: '4611ADT001'
        })
      })

      const estado = screen.getByRole('status')
      expect(estado).toHaveTextContent('groupage.aeatVerified (ES.AEAT)')
      expect(estado).toHaveTextContent('groupage.aeatItem:{"status":"Activa","packages":12,"weight":1050.5}')
      expect(estado).toHaveTextContent('groupage.aeatBalance:{"packages":12}')
      expect(estado).toHaveTextContent('groupage.aeatBillOfLading:{"value":"BL-1"}')
      expect(estado).toHaveTextContent('groupage.aeatLocation:{"value":"4611ADT001"}')
      expect(estado).not.toHaveTextContent('groupage.aeatMaster')
    })

    test('una partida máster se señala expresamente', () => {
      renderCard({
        expedition: conSumaria({ verified: true, itemStatus: 'MA', itemStatusText: 'Máster activo', isMaster: true, packages: 820, grossWeight: 14200 })
      })

      expect(screen.getByRole('status')).toHaveTextContent('groupage.aeatMaster')
      expect(screen.getByRole('status')).not.toHaveTextContent('groupage.aeatDiffers')
    })

    test('si los bultos o los kilos de la AEAT no coinciden con el expediente lo avisa, en ámbar', () => {
      renderCard({
        expedition: conSumaria({ verified: true, itemStatus: 'AC', itemStatusText: 'Activa', isMaster: false, packages: 90, grossWeight: 995 })
      })

      const estado = screen.getByRole('status')
      expect(estado).toHaveTextContent('groupage.aeatDiffers:{"packages":12,"weight":"1050,5"}')
      expect(estado.className).toContain('bg-amber-50')
    })

    // Backend/forms/grupajeLcl.js (avisoSiDifieren) manda el MISMO aviso de
    // diferencia en verification.warning, sin tildes ("declaracion"). La
    // ficha ya lo dice arriba, traducido y con tildes (groupage.aeatDiffers):
    // no debe repetirse por debajo.
    test('el aviso de diferencia no se duplica con el texto crudo del backend', () => {
      renderCard({
        expedition: conSumaria({ verified: true, itemStatus: 'AC', itemStatusText: 'Activa', isMaster: false, packages: 90, grossWeight: 995 }),
        verification: {
          blocked: false,
          reason: null,
          warning: 'Los bultos o los kilos no coinciden: la declaracion sumaria 46116000123 figura con 90 bultos y 995 kg, y el expediente declara 12 bultos y 1050.5 kg.'
        }
      })

      const estado = screen.getByRole('status')
      expect(estado).toHaveTextContent('groupage.aeatDiffers:{"packages":12,"weight":"1050,5"}')
      expect(screen.queryByText(/Los bultos o los kilos no coinciden/)).not.toBeInTheDocument()
    })

    test('si coinciden (o la diferencia de peso es de redondeo) no avisa y queda en verde', () => {
      renderCard({
        expedition: conSumaria({ verified: true, itemStatus: 'AC', itemStatusText: 'Activa', isMaster: false, packages: 12, grossWeight: 1058 })
      })

      const estado = screen.getByRole('status')
      expect(estado).not.toHaveTextContent('groupage.aeatDiffers')
      expect(estado.className).toContain('bg-green-50')
    })

    test('fuera del grupaje la diferencia no se señala', () => {
      const fcl = conSumaria({ verified: true, itemStatus: 'AC', itemStatusText: 'Activa', isMaster: false, packages: 90, grossWeight: 995 })
      renderCard({ expedition: { ...fcl, transport: { ...fcl.transport, loadType: 'FCL' } } })

      expect(screen.getByRole('status')).not.toHaveTextContent('groupage.aeatDiffers')
    })

    test('si no se pudo consultar lo dice, con el motivo', () => {
      renderCard({ expedition: conSumaria({ verified: false, error: 'ECONNRESET' }) })

      const estado = screen.getByRole('status')
      expect(estado).toHaveTextContent('groupage.aeatNotVerified')
      expect(estado).toHaveTextContent('ECONNRESET')
    })

    test('el motivo del bloqueo y el aviso de la última consulta quedan a la vista', () => {
      renderCard({
        expedition: conSumaria(undefined),
        verification: { blocked: true, reason: 'La partida es máster', warning: 'No se pudo comprobar' }
      })

      expect(screen.getByRole('alert')).toHaveTextContent('La partida es máster')
      expect(screen.getByText('No se pudo comprobar')).toBeInTheDocument()
    })

    test('mientras consulta el botón queda deshabilitado', () => {
      renderCard({ expedition: conSumaria(undefined), onVerify: vi.fn(), isVerifying: true })
      expect(screen.getByText('groupage.verifying')).toBeDisabled()
    })
  })

  test('mientras guarda el botón queda deshabilitado', () => {
    renderCard({ isSaving: true })
    expect(screen.getByText('common.saving')).toBeDisabled()
  })

  test('differsFromExpedition: bultos exactos y peso con margen de 1 kg o el 1 %; sin datos de la AEAT no compara', () => {
    const totals = { totalPackages: 12, totalGrossWeight: 924.5 }

    expect(differsFromExpedition({ packages: 12, grossWeight: 924.5 }, totals)).toBe(false)
    expect(differsFromExpedition({ packages: 12, grossWeight: 933 }, totals)).toBe(false)
    expect(differsFromExpedition({ packages: 12, grossWeight: 940 }, totals)).toBe(true)
    expect(differsFromExpedition({ packages: 90, grossWeight: 924.5 }, totals)).toBe(true)
    expect(differsFromExpedition({ packages: null, grossWeight: 995 }, totals)).toBe(false)
    expect(differsFromExpedition({ packages: 12, grossWeight: null }, totals)).toBe(false)
    expect(differsFromExpedition(undefined, totals)).toBe(false)
    expect(differsFromExpedition({ packages: 3, grossWeight: 10 }, undefined)).toBe(true)
  })

  test('isMaritime reconoce las formas en que se guarda el modo marítimo', () => {
    expect(isMaritime({ transportMode: 'SEA' })).toBe(true)
    expect(isMaritime({ transportMode: 'maritime' })).toBe(true)
    expect(isMaritime({ transportMode: 'AIR' })).toBe(false)
    expect(isMaritime(undefined)).toBe(false)
  })

  test('por carretera, avión o ferrocarril pide la sumaria sin preguntar el tipo de carga (H1-28)', () => {
    const { onSave } = renderCard({ expedition: { ...expedition, transportMode: 'road' } })

    expect(screen.queryByLabelText('groupage.loadType')).not.toBeInTheDocument()
    change('groupage.summaryNumber', '26ES00280180000014')
    change('groupage.summaryItem', '1')
    fireEvent.click(screen.getByText('common.save'))

    expect(onSave.mock.calls[0][0]).toMatchObject({ summaryDeclaration: { number: '26ES00280180000014', item: '1' } })
  })
})
