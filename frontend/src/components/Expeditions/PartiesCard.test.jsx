import { describe, test, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import PartiesCard from './PartiesCard'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k }) }))

const EXP = {
  operationType: 'import',
  client: { companyName: 'Distribuciones Iberica del Levante S.L.', nif: 'B46123451', eori: 'ESB46123451', address: { street: 'Calle 1', city: 'Valencia', postalCode: '46001', country: 'ES' }, contact: { name: 'Ana', email: 'ana@x.es' } },
  exporter: { companyName: 'Shanghai Hongtai', address: 'No. 1288 Pudong Ave', city: 'Shanghai', postalCode: '200120', country: 'CN' }
}

describe('PartiesCard', () => {
  test('muestra importador y exportador; sin onSave no se puede editar', () => {
    render(<PartiesCard expedition={EXP} />)
    expect(screen.getByText('B46123451')).toBeInTheDocument()
    expect(screen.getByText('Shanghai Hongtai')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'common.edit' })).not.toBeInTheDocument()
  })

  test('cambia el NIF del importador sin rehacer el expediente (UAT 16/Nov/2026)', async () => {
    const onSave = vi.fn().mockResolvedValue()
    render(<PartiesCard expedition={EXP} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: 'common.edit' }))

    fireEvent.change(screen.getByLabelText('expeditions.nifCif'), { target: { value: '89890010f' } })
    fireEvent.change(screen.getByLabelText('expeditions.eori'), { target: { value: '' } })
    fireEvent.change(within(screen.getByRole('group', { name: 'expeditions.parties.supplier' })).getByLabelText('expeditions.parties.country'), { target: { value: 'cn' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const { client, exporter } = onSave.mock.calls[0][0]
    expect(client).toMatchObject({ companyName: 'Distribuciones Iberica del Levante S.L.', nif: '89890010F', eori: '', address: { city: 'Valencia', country: 'ES' } })
    expect(exporter).toMatchObject({ companyName: 'Shanghai Hongtai', postalCode: '200120', country: 'CN' })
    expect(screen.queryByRole('button', { name: 'common.save' })).not.toBeInTheDocument()
  })

  test('el país del importador se ve y se puede cambiar; un código mal escrito no se guarda (H1-19)', async () => {
    const onSave = vi.fn().mockResolvedValue()
    render(<PartiesCard expedition={EXP} onSave={onSave} />)
    expect(screen.getByText('Calle 1, 46001, Valencia, ES')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'common.edit' }))
    const pais = within(screen.getByRole('group', { name: 'expeditions.importer' })).getByLabelText('expeditions.parties.country')
    expect(pais).toHaveValue('ES')

    fireEvent.change(pais, { target: { value: 'C1' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('expeditions.parties.clientCountryInvalid')
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.change(pais, { target: { value: 'ch' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][0].client.address).toMatchObject({ city: 'Valencia', country: 'CH' })
  })

  test('se puede indicar que el importador es un particular (H1-26)', async () => {
    const onSave = vi.fn().mockResolvedValue()
    render(<PartiesCard expedition={EXP} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: 'common.edit' }))
    const casilla = screen.getByLabelText('expeditions.parties.individual')
    expect(casilla).not.toBeChecked()
    fireEvent.click(casilla)
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][0].client.esParticular).toBe(true)
  })

  test('exportación: muestra y deja cambiar el destinatario y el país de destino', async () => {
    const onSave = vi.fn().mockResolvedValue()
    const exp = { ...EXP, operationType: 'export', consignee: { companyName: 'US Corp', address: { street: '1 Main St', city: 'New York', country: 'US' } } }
    render(<PartiesCard expedition={exp} onSave={onSave} />)
    expect(screen.getByText('US Corp')).toBeInTheDocument()
    expect(screen.getByText('US')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'common.edit' }))
    fireEvent.change(screen.getByLabelText('expeditions.parties.destinationCountry'), { target: { value: 'ca' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][0].consignee).toMatchObject({ companyName: 'US Corp', address: { street: '1 Main St', country: 'CA' } })
  })

  test('dice que el EORI es deducido del NIF, y no si lo escribió la agente (AES-10)', () => {
    const { rerender } = render(<PartiesCard expedition={EXP} />)
    expect(screen.queryByText('expeditions.eoriDeduced')).not.toBeInTheDocument()
    rerender(<PartiesCard expedition={{ ...EXP, client: { ...EXP.client, eoriDeducido: true } }} />)
    expect(screen.getByText('expeditions.eoriDeduced')).toBeInTheDocument()
    // Sin EORI guardado, el que se declara también sale del NIF.
    rerender(<PartiesCard expedition={{ ...EXP, client: { ...EXP.client, eori: '' } }} />)
    expect(screen.getByText('ESB46123451')).toBeInTheDocument()
    expect(screen.getByText('expeditions.eoriDeduced')).toBeInTheDocument()
  })

  test('sin razón social o NIF no guarda', () => {
    const onSave = vi.fn()
    render(<PartiesCard expedition={EXP} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: 'common.edit' }))
    fireEvent.change(screen.getByLabelText('expeditions.nifCif'), { target: { value: ' ' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('expeditions.parties.required')
    expect(onSave).not.toHaveBeenCalled()
  })
})
