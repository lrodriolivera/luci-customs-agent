import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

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

const { expeditionsAPI, declarationsAPI, classificationAPI } = await import('./api')

const agotado = Object.assign(new Error('timeout of 180000ms exceeded'), { code: 'ECONNABORTED' })
const guardado = (analyzedAt, extra = {}) => ({
  data: { success: true, data: { analysis: { documentSuggestions: { analyzedAt, ...extra } } } }
})

// UAT por IA, 26/Dic/2026: la pantalla cortaba a los 30 s la AES y a los 60 s
// los análisis del expediente, aunque el servidor terminaba y lo guardaba.
describe('tiempos de espera de las llamadas con IA', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    cliente.get.mockReset()
    cliente.post.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it('generar la AES y el H1 espera tres minutos', async () => {
    cliente.post.mockResolvedValue({ data: {} })
    await declarationsAPI.generateAES({ expeditionId: 'x' })
    await declarationsAPI.generateH1({ expeditionId: 'x' })
    expect(cliente.post.mock.calls.map((c) => c[2]?.timeout)).toEqual([180000, 180000])
  })

  it('validar un código con IA no se corta a los 30 segundos', async () => {
    cliente.post.mockResolvedValue({ data: {} })
    await classificationAPI.validate('8544429090', 'cable', 'CN')
    expect(cliente.post.mock.calls[0][2]).toEqual({ timeout: 90000 })
  })

  it('devuelve el análisis si llega a tiempo', async () => {
    cliente.get.mockResolvedValue(guardado('2026-12-01T10:00:00Z'))
    cliente.post.mockResolvedValue({ data: { success: true, data: { summary: 'ok' } } })
    const r = await expeditionsAPI.aiSuggestDocuments('exp1')
    expect(cliente.post).toHaveBeenCalledWith('/api/expeditions/exp1/ai/suggest-documents', {}, { timeout: 180000 })
    expect(r.data.data.summary).toBe('ok')
  })

  it('si se corta la espera, recupera el análisis que el servidor terminó y guardó', async () => {
    cliente.get
      .mockResolvedValueOnce(guardado('2026-12-01T10:00:00Z', { summary: 'anterior' }))
      .mockResolvedValueOnce(guardado('2026-12-01T10:00:00Z', { summary: 'anterior' }))
      .mockResolvedValueOnce(guardado('2026-12-26T12:00:00Z', { summary: 'nuevo' }))
    cliente.post.mockRejectedValue(agotado)

    const promesa = expeditionsAPI.aiSuggestDocuments('exp1')
    await vi.advanceTimersByTimeAsync(15000)
    const r = await promesa
    expect(r.data).toMatchObject({ success: true, data: { summary: 'nuevo' } })
  })

  it('un corte del proxy (524) también se recupera', async () => {
    cliente.get
      .mockResolvedValueOnce({ data: { data: { analysis: {} } } })
      .mockResolvedValueOnce({ data: { data: { analysis: { inconsistencies: { analyzedAt: 'hoy', totalIssues: 2 } } } } })
    cliente.post.mockRejectedValue(Object.assign(new Error('524'), { response: { status: 524 } }))

    const promesa = expeditionsAPI.aiDetectInconsistencies('exp1')
    await vi.advanceTimersByTimeAsync(6000)
    expect((await promesa).data.data.totalIssues).toBe(2)
  })

  it('no hace pasar por nuevo un análisis anterior: si no llega otro, da el error', async () => {
    cliente.get.mockResolvedValue(guardado('2026-12-01T10:00:00Z'))
    cliente.post.mockRejectedValue(agotado)

    const promesa = expeditionsAPI.aiSuggestDocuments('exp1').catch((e) => e)
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(await promesa).toBe(agotado)
  })

  it('un error que no es de tiempo se devuelve al momento', async () => {
    const error = Object.assign(new Error('500'), { response: { status: 500 } })
    cliente.get.mockResolvedValue(guardado('x'))
    cliente.post.mockRejectedValue(error)
    await expect(expeditionsAPI.aiSuggestDocuments('exp1')).rejects.toBe(error)
    expect(cliente.get).toHaveBeenCalledTimes(1)
  })
})
