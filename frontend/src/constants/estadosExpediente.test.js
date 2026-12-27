import { describe, expect, test } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import es from '../i18n/locales/es.json'
import { ESTADOS_EXPEDIENTE, contarPorGrupo, estadoDeclaracion, estadoExpediente, estadoRequerimiento } from './estadosExpediente'

// El enum real del modelo: si se añade un estado y no se traduce, falla aquí.
const modelo = readFileSync(resolve(__dirname, '../../../backend/src/models/Expedition.js'), 'utf8')
const enumDelModelo = [...modelo.match(/\/\/ Status workflow[\s\S]*?enum: \[([\s\S]*?)\]/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])

describe('estados del expediente (HUMO-02, HUMO-08)', () => {
  test('cubre todos los del modelo y todos tienen texto', () => {
    expect(Object.keys(ESTADOS_EXPEDIENTE).sort()).toEqual([...enumDelModelo].sort())
    const t = (clave) => clave.split('.').reduce((o, k) => o?.[k], es)
    for (const estado of enumDelModelo) expect(estadoExpediente(estado, t).label, estado).toBeTruthy()
  })

  test('los estados de la declaración y de los requerimientos tampoco salen en inglés', () => {
    const t = (clave) => clave.split('.').reduce((o, k) => o?.[k], es)
    const enumDe = (texto, ancla) => [...texto.slice(texto.indexOf(ancla)).match(/enum: \[([\s\S]*?)\]/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    const requerimiento = readFileSync(resolve(__dirname, '../../../backend/src/models/Requirement.js'), 'utf8')
    const declaracion = enumDe(modelo, 'submittedAt: Date,')
    const requerimientos = enumDe(requerimiento, '\n  status: {')
    expect(declaracion).toContain('submission_error')
    expect(requerimientos).toContain('awaiting_client')
    for (const e of declaracion) expect(estadoDeclaracion(e, t), e).toMatch(/^[A-ZÁÉÍÓÚ][^_]+$/)
    for (const e of requerimientos) expect(estadoRequerimiento(e, t), e).toMatch(/^[A-ZÁÉÍÓÚ][^_]+$/)
  })

  test('los grupos del panel suman siempre el total', () => {
    const porEstado = Object.fromEntries([...enumDelModelo, 'estado_nuevo'].map((e, i) => [e, i + 1]))
    const total = Object.values(porEstado).reduce((a, b) => a + b, 0)
    const { pending, inProgress, completed } = contarPorGrupo(porEstado)
    expect(pending + inProgress + completed).toBe(total)
  })
})
