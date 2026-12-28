import { describe, test, expect } from 'vitest'
import { avisosMercanciaPeligrosa } from './avisosMercanciaPeligrosa'

const doc = (id, type, numerosOnu, extra = {}) => ({ id, type, name: `${id}.pdf`, extraction: { legible: true, numerosOnu, ...extra } })

describe('avisosMercanciaPeligrosa', () => {
  test('el CMR no lleva el número ONU de la ficha de seguridad, aunque se lea antes (H1-56)', () => {
    expect(avisosMercanciaPeligrosa([doc('cmr', 'cmr', []), doc('ficha', 'other', ['1090'])]))
      .toEqual({ cmr: { clave: 'cmr', numeros: 'UN 1090', documento: 'ficha.pdf' } })
  })

  test('el BL lleva uno y le falta otro: solo nombra el que falta', () => {
    const avisos = avisosMercanciaPeligrosa([doc('bl', 'bill_of_lading', ['1950']), doc('dgd', 'other', ['1950', '1090'])])
    expect(avisos.bl.numeros).toBe('UN 1090')
  })

  test.each([
    ['el documento de transporte ya lo lleva', [doc('cmr', 'cmr', ['1090']), doc('ficha', 'other', ['1090'])]],
    ['ningún documento lleva número ONU', [doc('cmr', 'cmr', []), doc('ficha', 'other', [])]],
    ['es un AWB', [doc('awb', 'air_waybill', []), doc('ficha', 'other', ['3480'])]],
    ['el CMR se leyó antes de buscar números ONU', [doc('cmr', 'cmr', undefined), doc('ficha', 'other', ['1090'])]],
    ['el CMR no se pudo leer', [doc('cmr', 'cmr', [], { legible: false }), doc('ficha', 'other', ['1090'])]],
    ['un documento sin lectura', [{ id: 'x', type: 'cmr', name: 'x', extraction: null }, doc('ficha', 'other', ['1090'])]]
  ])('no avisa: %s', (_, documentos) => expect(avisosMercanciaPeligrosa(documentos)).toEqual({}))
})
