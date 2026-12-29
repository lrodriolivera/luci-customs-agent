import React, { useState } from 'react'
import { describe, test, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import RegimenEspecialCampos, { conDatosPropios } from './RegimenEspecialCampos'

const BASE = { documentos: [], unoDeDocumentos: [], vincula: '', desvincula: '', previo: null, supervision: false }
const PARTIDAS = [{ id: 'a', numero: 1, descripcion: 'Sábanas' }, { id: 'b', numero: 2, descripcion: 'Toallas' }]

function montar(combinacion, datosIniciales = {}) {
  const onDato = vi.fn()
  const onPartida = vi.fn()
  function Prueba() {
    const [datos, setDatos] = useState(datosIniciales)
    return (
      <RegimenEspecialCampos
        combinacion={{ ...BASE, ...combinacion }} datos={datos} partidas={PARTIDAS} porPartida={{}} onPartida={onPartida}
        onDato={(campo, valor) => { onDato(campo, valor); setDatos((d) => ({ ...d, [campo]: valor })) }}
      />
    )
  }
  const { container } = render(<Prueba />)
  const campo = (id) => container.querySelector(`#h1-${id}`)
  return { campo, onDato, onPartida, texto: () => container.textContent, escribir: (id, value) => fireEvent.change(campo(id), { target: { value } }) }
}

describe('<RegimenEspecialCampos />', () => {
  test('perfeccionamiento activo: autorización, supervisión, garantía y referencia por partida', () => {
    const { campo, escribir, onDato, onPartida } = montar({ solicitado: '51', precedente: '00', vincula: 'IPO', supervision: true, documentos: ['7016'] })
    expect(campo('autorizacionNumero')).toBeNull()
    escribir('autorizacionModo', 'numero')
    escribir('autorizacionNumero', 'ESIPO02026000001')
    expect(onDato).toHaveBeenLastCalledWith('autorizacionNumero', 'ESIPO02026000001')
    expect(campo('aduanaSupervision')).toBeInTheDocument()
    expect(campo('garantiaGRN')).toBeInTheDocument()
    expect(campo('previoMrn')).toBeNull()
    escribir('referenciaMercancia-b', 'PEDIDO-2')
    expect(onPartida).toHaveBeenCalledWith('b', 'referenciaMercancia', 'PEDIDO-2')
  })

  test('importación temporal: sin referencia de la mercancía', () => {
    expect(montar({ solicitado: '53', precedente: '00', vincula: 'TEA' }).campo('referenciaMercancia-a')).toBeNull()
  })

  test('destino final: número y tipo', () => {
    const { campo } = montar({ solicitado: '44', precedente: '00', vincula: 'EUS ESDE ESDS' })
    expect(campo('autorizacionModo')).toBeNull()
    expect(campo('tipoDestinoFinal')).toBeInTheDocument()
    expect(campo('referenciaMercancia-a')).toBeNull()
  })

  test('procedente de otro régimen: declaración anterior con fecha; de depósito, sin ella', () => {
    const activo = montar({ solicitado: '40', precedente: '51', desvincula: 'IPO', previo: 'fecha' })
    expect(activo.campo('ultimacionModo')).toBeInTheDocument()
    expect(activo.campo('previoClase')).toHaveValue('DUA')
    expect(activo.campo('previoFechaFin')).toBeInTheDocument()
    expect(activo.campo('previoPartida-a')).toBeInTheDocument()
    const deposito = montar({ solicitado: '40', precedente: '71', previo: 'mrn' })
    expect(deposito.campo('previoClase')).toHaveValue('DVD')
    expect(deposito.campo('previoFechaFin')).toBeNull()
  })

  test('retorno: MRN de la exportación y documentos que exige', () => {
    const { campo, texto } = montar({ solicitado: '61', precedente: '11', previo: 'exportacion', supervision: true, documentos: ['N830', '1223'], unoDeDocumentos: ['1220'] })
    expect(campo('previoClase')).toBeNull()
    expect(campo('previoMrn')).toBeInTheDocument()
    expect(texto()).toMatch(/specialRegime\.documentos|N830, 1223/)
    expect(texto()).toMatch(/specialRegime\.unoDeDocumentos|1220/)
  })

  test('solo aparece cuando el régimen pide algo', () => {
    expect(conDatosPropios(undefined)).toBe(false)
    expect(conDatosPropios({ codigo: '4000' })).toBe(false)
    expect(conDatosPropios({ ...BASE, documentos: ['7016'] })).toBe(false)
    expect(conDatosPropios({ ...BASE, previo: 'mrn' })).toBe(true)
    expect(conDatosPropios({ ...BASE, unoDeDocumentos: ['5004'] })).toBe(true)
  })
})
