import { expect, test } from 'vitest'
import { yaPresentada } from './declaracionPresentada'

// Los mismos casos que backend/tests/services/declaracionPresentada.test.js.
test.each([
  ['sin declaración', undefined, false],
  ['borrador', { status: 'draft' }, false],
  ['con MRN', { status: 'accepted', mrn: 'M1' }, true],
  ['enviada sin MRN', { status: 'submitted' }, true],
  ['rechazada', { status: 'rejected', mrn: 'M1' }, false],
  ['error al enviar', { status: 'submission_error', mrn: 'M1' }, false],
  ['anulada', { status: 'submitted', mrn: 'M1', cancelledAt: new Date() }, false],
  ['simulada', { status: 'submitted', mrn: 'M1', aeatResponse: { simulated: true } }, false]
])('%s', (_caso, declaration, esperado) => {
  expect(yaPresentada({ declaration })).toBe(esperado)
})
