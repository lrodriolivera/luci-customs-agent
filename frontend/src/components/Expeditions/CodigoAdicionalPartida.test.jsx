import { describe, test, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import CodigoAdicionalPartida from './CodigoAdicionalPartida'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts) => (opts ? `${key}:${JSON.stringify(opts)}` : key) })
}))

const fabricantes = Array.from({ length: 20 }, (_, i) => ({ codigo: `C${100 + i}`, descripcion: `Fábrica ${i}`, derecho: 'antidumping 10 %' }))
const DEFENSA = { clave: 'defensa', obligatorio: true, elegido: null, opciones: [...fabricantes, { codigo: 'C999', descripcion: 'Las demás', derecho: 'antidumping 24,2 %' }] }
const CITES = { clave: 'especies', obligatorio: false, elegido: '4010', opciones: [{ codigo: '4010', descripcion: 'No CITES', derecho: '' }] }
const ESTADO = { elegidos: ['4010'], problemas: ['falta el código'], avisos: ['aviso'], pideBiodiesel: false, contenidoBiodiesel: null, familias: [DEFENSA, CITES] }

const pintar = (estado = {}, props = {}) => {
  const onSave = vi.fn()
  render(<CodigoAdicionalPartida estado={{ ...ESTADO, ...estado }} onSave={onSave} {...props} />)
  return onSave
}
const lista = (clave) => screen.getByLabelText(`expeditions.additionalCode.familia.${clave}`)

describe('CodigoAdicionalPartida', () => {
  test('dice lo que falta y guarda el fabricante sin perder el código de otra medida', () => {
    const onSave = pintar()
    expect(screen.getByRole('alert')).toHaveTextContent('falta el código')
    fireEvent.change(lista('defensa'), { target: { value: 'C999' } })
    expect(onSave).toHaveBeenLastCalledWith({ codigos: ['C999', '4010'], contenidoBiodiesel: null })
    fireEvent.change(lista('especies'), { target: { value: '' } })
    expect(onSave).toHaveBeenLastCalledWith({ codigos: [], contenidoBiodiesel: null })
  })

  test('busca por nombre sin tildes y no pierde el elegido', () => {
    pintar({ familias: [{ ...DEFENSA, elegido: 'C999' }] })
    const buscar = (value) => fireEvent.change(screen.getByRole('searchbox'), { target: { value } })
    buscar('fabrica 7')
    expect([...lista('defensa').options].map((o) => o.value)).toEqual(['', 'C107', 'C117', 'C999'])
    expect(screen.getByRole('status')).toHaveTextContent('"visibles":2')
    buscar('no existe')
    expect(screen.getByRole('status')).toHaveTextContent('additionalCode.none')
    expect(lista('defensa')).toHaveValue('C999')
  })

  test('con pocas opciones no hay buscador; guardando, no se puede cambiar', () => {
    pintar({ familias: [CITES], problemas: [], avisos: [] }, { saving: true })
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(lista('especies')).toBeDisabled()
  })

  test('biodiésel: guarda el porcentaje al salir, con coma, y no repite', () => {
    const onSave = pintar({ pideBiodiesel: true, contenidoBiodiesel: 20 })
    const campo = screen.getByLabelText('expeditions.additionalCode.biodiesel')
    fireEvent.blur(campo)
    fireEvent.change(campo, { target: { value: 'abc' } }); fireEvent.blur(campo)
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(campo, { target: { value: '7,5' } }); fireEvent.blur(campo)
    expect(onSave).toHaveBeenLastCalledWith({ codigos: ['4010'], contenidoBiodiesel: 7.5 })
    fireEvent.change(campo, { target: { value: '' } }); fireEvent.blur(campo)
    expect(onSave).toHaveBeenLastCalledWith({ codigos: ['4010'], contenidoBiodiesel: null })
  })
})
