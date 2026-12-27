import { describe, it, expect, vi, beforeEach } from 'vitest'

const cliente = Object.assign(vi.fn(), {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } }
})
vi.mock('axios', () => ({ default: { create: () => cliente } }))
vi.mock('@sentry/react', () => ({ addBreadcrumb: vi.fn(), captureException: vi.fn() }))
vi.mock('../i18n/i18n', () => ({ default: { language: 'es' } }))
vi.mock('./cognitoService', () => ({ isConfigured: () => false }))

const { chatAPI } = await import('./api')

describe('memoria del asistente', () => {
  beforeEach(() => vi.clearAllMocks())

  it('el asistente envía los turnos anteriores de la conversación', async () => {
    cliente.post.mockResolvedValue({ data: { success: true, data: { answer: 'sí' } } })
    const historial = [{ role: 'user', content: '¿Qué es el H1?' }, { role: 'assistant', content: 'La declaración de importación.' }]
    await chatAPI.send({ message: '¿Y su plazo?', historial })
    expect(cliente.post.mock.calls[0][1]).toEqual({ question: '¿Y su plazo?', language: 'es', history: historial })
  })
})
