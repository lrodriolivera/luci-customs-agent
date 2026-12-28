import { describe, test, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import CertificadoDeforestacion from './CertificadoDeforestacion'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts) => (opts ? `${key}:${JSON.stringify(opts)}` : key) })
}))

const EXIGENCIA = {
  desde: '20261230', vigente: true, cumplida: false, problemas: ['falta el certificado'], avisos: [],
  certificados: [
    { tipo: 'C716', nombre: 'Declaración de diligencia debida', explicacion: 'El caso normal', numero: 'Número: 14 letras y cifras', numeroFijo: null },
    { tipo: 'C718', nombre: 'Período transitorio', explicacion: 'Reimportación', numero: 'Número convencional', numeroFijo: '99EU9999999999' },
    { tipo: 'Y129', nombre: 'No incluida', explicacion: 'No es del anexo I', numero: null, numeroFijo: null }
  ]
}
const pintar = (props = {}) => {
  const onSave = vi.fn()
  render(<CertificadoDeforestacion exigencia={EXIGENCIA} onSave={onSave} {...props} />)
  return onSave
}
const elegir = (tipo) => fireEvent.change(screen.getByRole('combobox'), { target: { value: tipo } })
const boton = (tipo) => screen.getByRole('button', { name: `expeditions.deforestation.add:{"tipo":"${tipo}"}` })

describe('CertificadoDeforestacion', () => {
  test('explica la opción, pide el número y conserva los demás documentos', () => {
    const onSave = pintar({ documentos: [{ tipo: 'N003', referencia: 'CAL-1' }] })
    elegir('C716')
    expect(screen.getByText('El caso normal')).toBeInTheDocument()
    expect(boton('C716')).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/14 letras y cifras/), { target: { value: '26es-abcd 123456' } })
    fireEvent.click(boton('C716'))
    expect(onSave).toHaveBeenCalledWith([{ tipo: 'N003', referencia: 'CAL-1' }, { tipo: 'C716', referencia: '26ESABCD123456' }])
  })

  test('el número convencional lo pone LUCI y los códigos Y van sin número', () => {
    const onSave = pintar()
    elegir('C718')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    fireEvent.click(boton('C718'))
    expect(onSave).toHaveBeenLastCalledWith([{ tipo: 'C718', referencia: '99EU9999999999' }])
    elegir('Y129')
    fireEvent.click(boton('Y129'))
    expect(onSave).toHaveBeenLastCalledWith([{ tipo: 'Y129' }])
  })

  test('antes de la fecha avisa sin exigir; con certificado, lo da por cumplido', () => {
    pintar({ exigencia: { ...EXIGENCIA, vigente: false } })
    expect(screen.getByRole('status')).toHaveTextContent('expeditions.deforestation.upcoming:{"fecha":"30/12/2026"}')
    pintar({ exigencia: { ...EXIGENCIA, cumplida: true, problemas: [] } })
    expect(screen.getByText('expeditions.deforestation.done')).toBeInTheDocument()
  })

  test('dice qué está mal en el certificado ya puesto y los avisos', () => {
    pintar({ documentos: [{ tipo: 'Y141' }], exigencia: { ...EXIGENCIA, problemas: ['Y141 no vale'], avisos: ['número de contingencia'] } })
    expect(screen.getByRole('alert')).toHaveTextContent('Y141 no vale')
    expect(screen.getByText('número de contingencia')).toBeInTheDocument()
  })

  test('se puede quitar un certificado mal elegido sin tocar los demás documentos', () => {
    const onSave = pintar({ documentos: [{ tipo: 'N003', referencia: 'CAL-1' }, { tipo: 'Y129' }], exigencia: { ...EXIGENCIA, puestos: ['Y129'] } })
    fireEvent.click(screen.getByRole('button', { name: /c44\.remove.*Y129/ }))
    expect(onSave).toHaveBeenCalledWith([{ tipo: 'N003', referencia: 'CAL-1' }])
    expect(screen.queryByRole('button', { name: /c44\.remove.*N003/ })).not.toBeInTheDocument()
  })

  test('solo lectura: sin selector', () => {
    render(<CertificadoDeforestacion exigencia={EXIGENCIA} />)
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })
})
