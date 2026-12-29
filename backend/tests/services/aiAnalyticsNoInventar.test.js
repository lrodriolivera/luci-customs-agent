/**
 * Los prompts de analitica de LUCI piden no inventar cifras ausentes de los datos.
 */
const aiService = require('../../src/services/aiService');

describe('prompts de analitica de aiService', () => {
  let spy;
  beforeEach(() => {
    spy = jest.spyOn(aiService, 'callClaude').mockResolvedValue({ content: '{}', tokensUsed: 1 });
  });
  afterEach(() => spy.mockRestore());

  const casos = [
    ['generateAutomaticInsights', () => aiService.generateAutomaticInsights({ a: 1 }, {})],
    ['detectAnomaliesAI', () => aiService.detectAnomaliesAI({ a: 1 }, {})],
    ['predictTrendsAI', () => aiService.predictTrendsAI({ a: 1 }, 30)],
    ['generateExecutiveReport', () => aiService.generateExecutiveReport({ a: 1 }, {})],
    ['analyzeKPIDeviations', () => aiService.analyzeKPIDeviations({ a: 1 }, {})],
    ['resumirKPIs', () => aiService.resumirKPIs([{ name: 'a', value: 1 }])]
  ];

  test.each(casos)('%s indica no inventar cifras que no esten en los datos', async (_n, llamar) => {
    await llamar().catch(() => {});
    expect(spy).toHaveBeenCalled();
    const prompt = spy.mock.calls[0][2];
    expect(prompt).toMatch(/No inventes cifras que no est[eé]n en los datos recibidos/);
    expect(prompt).toMatch(/Sin datos/);
  });
});

/**
 * El panel solo enseña un resumen, prioridades y riesgos, pero pedía un informe de más
 * de 4.000 tokens: 52 s en la demostración con el cliente.
 */
describe('resumirKPIs pide solo lo que enseña el panel', () => {
  const kpi = { kpiId: 'x', name: 'Rechazos', value: 9, unit: '%', target: 2, status: 'critical', trend: { direction: 'up' }, timestamp: new Date() };
  let spy;
  afterEach(() => spy.mockRestore());

  test('poco razonamiento, pocos elementos y solo los datos que hacen falta', async () => {
    spy = jest.spyOn(aiService, 'callClaude').mockResolvedValue({
      content: '```json\n{"summary":"Suben los rechazos","recommendations":["Revisar"],"risks":[]}\n```', tokensUsed: 1
    });
    const r = await aiService.resumirKPIs([kpi]);
    expect(r).toEqual({ summary: 'Suben los rechazos', recommendations: ['Revisar'], risks: [] });
    const [, , prompt, opciones] = spy.mock.calls[0];
    expect(opciones.effort).toBe('low');
    expect(prompt.length).toBeLessThan(1500);
    expect(prompt).toContain('Rechazos');
    expect(prompt).not.toMatch(/timestamp|rootCauses|monitoringPlan/);
  });

  test('una respuesta ilegible es un fallo, no un análisis en blanco', async () => {
    spy = jest.spyOn(aiService, 'callClaude').mockResolvedValue({ content: 'lo siento', tokensUsed: 1 });
    await expect(aiService.resumirKPIs([kpi])).rejects.toThrow();
  });
});
