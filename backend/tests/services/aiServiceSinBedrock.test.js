/** Las consultas del asistente pueden pararse antes de Bedrock para que conteste el modelo local. */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const aiService = require('../../src/services/aiService');

describe('askLuci con sinBedrock', () => {
  const antes = { client: aiService.client, anthropic: aiService.anthropic, fallbackClient: aiService.fallbackClient };
  const respuesta = { output: { message: { content: [{ text: 'desde Bedrock' }] } }, stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } };
  beforeEach(() => {
    aiService.client = { send: jest.fn().mockResolvedValue(respuesta) };
    aiService.fallbackClient = null;
    aiService.anthropic = { messages: { stream: () => ({ finalMessage: () => Promise.reject(new Error('sin saldo')) }) } };
  });
  afterAll(() => Object.assign(aiService, antes));

  test('si falla Anthropic lanza el error y no llama a Bedrock', async () => {
    await expect(aiService.askLuci('¿Plazo?', 'es', [], { sinBedrock: true })).rejects.toThrow('sin saldo');
    aiService.anthropic = null;
    await expect(aiService.askLuci('¿Plazo?', 'es', [], { sinBedrock: true })).rejects.toThrow('no está configurada');
    expect(aiService.client.send).not.toHaveBeenCalled();
  });

  test('sin la opción sigue contestando Bedrock', async () => {
    expect((await aiService.askLuci('¿Plazo?')).message).toBe('desde Bedrock');
  });
});
