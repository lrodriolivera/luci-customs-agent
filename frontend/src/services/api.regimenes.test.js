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

const { specialRegimesAPI } = await import('./api')

describe('asistente de regímenes', () => {
  beforeEach(() => vi.clearAllMocks())

  it('el asistente de regímenes llama a una ruta del backend', async () => {
    cliente.post.mockResolvedValue({ data: {} })
    await specialRegimesAPI.aiAdvise({ a: 1 })
    await specialRegimesAPI.aiValidateYield({ b: 1 })
    expect(cliente.post.mock.calls).toEqual([
      ['/api/special-regimes/ai/advise', { a: 1 }, { timeout: 120000 }],
      ['/api/special-regimes/ai/validate-yield', { b: 1 }, { timeout: 120000 }]
    ])
  })
})
