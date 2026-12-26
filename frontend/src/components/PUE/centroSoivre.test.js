import { describe, it, expect } from 'vitest'
import { centroSoivre } from './centroSoivre'

describe('centroSoivre (HUMO-11)', () => {
  it('enseña el centro elegido en la solicitud', () => {
    expect(centroSoivre({ codCice: { code: '28', name: 'SOIVRE Madrid' }, soivreOffice: { code: '' } })).toBe('SOIVRE Madrid')
  })
  it('respeta las solicitudes antiguas y no inventa nada si falta', () => {
    expect(centroSoivre({ soivreOffice: { code: 'ES001' } })).toBe('ES001')
    expect(centroSoivre({})).toBe('-')
  })
})
