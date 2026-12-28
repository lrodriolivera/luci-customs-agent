import React from 'react'
import { test, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import GibraltarCampos, { sentidoGibraltar } from './GibraltarCampos'

const GIBRALTAR = {
  hacia: ['5GI', '5GP', '5GT', '5GA', '5GD'],
  aduanas: [{ codigo: 'ES001167', nombre: 'La Línea', hacia: true, desde: true }, { codigo: 'ES001131', nombre: 'Algeciras', hacia: true, desde: false }],
  ubicaciones: [{ codigo: '1167GIPE00', nombre: 'Peninsula', maritima: true }, { codigo: '1131GIAB00', nombre: 'Abwar', maritima: false }],
  depositos: ['C517', 'C518', 'C519'], documentosDeRetorno: ['1241', '1242', '1243']
}
const pinta = (props) => render(<GibraltarCampos gibraltar={GIBRALTAR} onDato={vi.fn()} {...props} />).container

test('el sentido lo dan el adicional o el país del exportador', () => {
  expect(sentidoGibraltar(GIBRALTAR, '5gi', false)).toBe('hacia')
  expect(sentidoGibraltar(GIBRALTAR, '', true)).toBe('desde')
  expect(sentidoGibraltar(GIBRALTAR, '5GS', true)).toBe('desde')
  expect(sentidoGibraltar(GIBRALTAR, '', false)).toBeNull()
  expect(sentidoGibraltar(undefined, '5GI', true)).toBeNull()
})

test('hacia: la fecha solo se pide si entra directamente en Gibraltar', () => {
  const onDato = vi.fn()
  const c = pinta({ sentido: 'hacia', adicional: '5GI', procedure: '4000', onDato })
  expect(c.querySelector('#h1-fechaEntradaGibraltar')).toBeNull()
  fireEvent.change(c.querySelector('#h1-ubicacionGibraltar'), { target: { value: '1167GIPE00' } })
  expect(onDato).toHaveBeenCalledWith('ubicacionGibraltar', '1167GIPE00')
  expect(pinta({ sentido: 'hacia', adicional: '5GI', procedure: '4000', datos: { ubicacionGibraltar: '1167GIPE00' } }).querySelector('#h1-fechaEntradaGibraltar')).not.toBeNull()
})

test('cada adicional pide lo suyo', () => {
  const datos = { ubicacionGibraltar: '1167GIPE00' }
  expect(pinta({ sentido: 'hacia', adicional: '5GT', procedure: '5300', datos }).querySelector('#h1-motivoGibraltar')).not.toBeNull()
  const deposito = pinta({ sentido: 'hacia', adicional: '5GD', procedure: '7100', datos })
  expect(deposito.querySelector('#h1-depositoTipo')).not.toBeNull()
  expect(deposito.querySelector('#h1-garantiaGRN')).not.toBeNull()
  expect(deposito.querySelector('#h1-motivoGibraltar')).toBeNull()
})

test('desde: el MRN del T2GI y, en los retornos, el régimen de origen', () => {
  expect(pinta({ sentido: 'desde', adicional: '', procedure: '4000' }).querySelector('#h1-documentoGibraltar')).toBeNull()
  const retorno = pinta({ sentido: 'desde', adicional: 'F01', procedure: '6110' })
  expect(retorno.querySelector('#h1-documentoGibraltar')).not.toBeNull()
  expect(retorno.querySelector('#h1-mrnGibraltar')).not.toBeNull()
})
