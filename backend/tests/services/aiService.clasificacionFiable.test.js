/**
 * Clasificacion con IA (UAT por IA, 26/Dic/2026):
 *  - la clave de cache omitia el uso y la composicion;
 *  - la IA termina codigos en cifras que no existen (4202929100) y la buena
 *    propuesta quedaba tachada, detras de una alternativa con el 15 %;
 *  - los avisos de la IA («son varias mercancias») se descartaban;
 *  - «Analisis Completo IA» daba por «Listo para usar» un codigo no declarable.
 */
jest.mock('../../src/config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const mongoose = require('mongoose');
const aiService = require('../../src/services/aiService');
const TaricCode = require('../../src/models/TaricCode');
const { getCache } = require('../../src/services/cacheService');

const HOJAS = ['4202921100', '4202929110', '4202929190', '8544429010', '8544429090', '8517130000'];

const respuesta = (objeto) => ({ content: JSON.stringify(objeto), tokensUsed: 10 });

describe('clasificacion fiable', () => {
  let callSpy;
  let estadoOriginal;

  beforeAll(() => {
    estadoOriginal = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
    Object.defineProperty(mongoose.connection, 'readyState', { get: () => 1, configurable: true });
  });
  afterAll(() => {
    if (estadoOriginal) Object.defineProperty(mongoose.connection, 'readyState', estadoOriginal);
    else delete mongoose.connection.readyState;
  });

  beforeEach(async () => {
    const cache = getCache();
    if (cache.flushAll) await cache.flushAll();
    callSpy = jest.spyOn(aiService, 'callClaude');
    jest.spyOn(TaricCode, 'search').mockResolvedValue([]);
    jest.spyOn(TaricCode, 'findOne').mockImplementation(({ code }) => ({
      lean: () => Promise.resolve(HOJAS.includes(code) ? { code, isLeaf: true, isActive: true } : null)
    }));
    jest.spyOn(TaricCode, 'find').mockImplementation(({ code }) => ({
      sort: () => ({
        limit: () => ({
          lean: () => Promise.resolve(HOJAS.filter(h => code.test(h)).map(h => ({ code: h, description: { es: `Texto ${h}` } })))
        })
      })
    }));
  });
  afterEach(() => jest.restoreAllMocks());

  it('separa la cache cuando cambia el uso o la composicion', () => {
    const clave = (info) => aiService._classificationCacheKey('Bolsa', info);
    expect(clave({ use: 'viaje' })).not.toBe(clave({ use: 'compra' }));
    expect(clave({ composition: '100% algodon' })).not.toBe(clave({ composition: '100% PVC' }));
  });

  it('concreta la terminacion inexistente de la propuesta principal entre los codigos reales', async () => {
    callSpy
      .mockResolvedValueOnce(respuesta({
        suggestions: [
          { code: '4202929100', confidence: 80, reasoning: 'bolsa' },
          { code: '4202921100', confidence: 15, reasoning: 'otra' }
        ]
      }))
      .mockResolvedValueOnce(respuesta({ code: '4202929190', confidence: 75, reasoning: 'los demas' }));

    const r = await aiService.classifyProduct({ description: 'Bolsa isotermica' });

    const eleccion = r.find(s => s.code === '4202929190');
    expect(eleccion).toMatchObject({ verified: true, confidence: 75, codigoPropuestoIA: '4202929100' });
    expect(callSpy.mock.calls[1][2]).toContain('4202929110');
    expect(callSpy.mock.calls[1][2]).toContain('Bolsa isotermica');
  });

  it('no acepta una terminacion que no este entre las reales', async () => {
    callSpy
      .mockResolvedValueOnce(respuesta({ suggestions: [{ code: '4202929100', confidence: 80 }] }))
      .mockResolvedValueOnce(respuesta({ code: '4202929177', confidence: 99 }));

    const r = await aiService.classifyProduct({ description: 'Bolsa isotermica con cifras' });

    expect(r[0]).toMatchObject({ code: '4202929100', verified: false });
    expect(r[0].alternatives).toHaveLength(2);
  });

  it('si solo hay un codigo declarable en la subpartida NC, lo usa sin otra llamada', async () => {
    callSpy.mockResolvedValueOnce(respuesta({ suggestions: [{ code: '8517130007', confidence: 90 }] }));

    const r = await aiService.classifyProduct({ description: 'Telefono inteligente' });

    expect(r[0]).toMatchObject({ code: '8517130000', verified: true, codigoPropuestoIA: '8517130007' });
    expect(callSpy).toHaveBeenCalledTimes(1);
  });

  it('si falla la eleccion de la terminacion devuelve las sugerencias con sus alternativas', async () => {
    callSpy
      .mockResolvedValueOnce(respuesta({ suggestions: [{ code: '4202929100', confidence: 80 }] }))
      .mockRejectedValueOnce(new Error('Error en servicio de IA'));

    const r = await aiService.classifyProduct({ description: 'Bolsa isotermica sin servicio' });
    expect(r[0]).toMatchObject({ code: '4202929100', verified: false });
  });

  it('con conAvisos devuelve tambien los avisos de la IA, tambien desde la cache', async () => {
    callSpy.mockResolvedValueOnce(respuesta({
      suggestions: [{ code: '8517130000', confidence: 70 }],
      warnings: ['Son varios articulos: una partida por cada uno'],
      additionalInfoNeeded: ['Composicion']
    }));
    const peticion = { description: 'Cesta de regalo variada', conAvisos: true };

    const primera = await aiService.classifyProduct(peticion);
    const segunda = await aiService.classifyProduct(peticion);

    expect(primera.warnings).toEqual(['Son varios articulos: una partida por cada uno']);
    expect(primera.additionalInfoNeeded).toEqual(['Composicion']);
    expect(segunda).toEqual(primera);
    expect(callSpy).toHaveBeenCalledTimes(1);
  });

  describe('analisis completo', () => {
    const analizar = async (codigo) => {
      jest.spyOn(aiService, 'classifyProduct').mockResolvedValue([{ code: codigo, confidence: 95 }]);
      jest.spyOn(aiService, 'suggestBasedOnHistory').mockResolvedValue({ suggestions: [] });
      jest.spyOn(aiService, 'crossValidateWithRegulations').mockResolvedValue({ validationResult: { isValid: true } });
      return aiService.fullTaricAnalysis({ description: 'Cable', origin: 'CN' });
    };

    it('no da por listo un codigo que se subdivide y avisa con los codigos reales', async () => {
      const r = await analizar('8544429000');

      expect(r.finalAssessment.readyToUse).toBe(false);
      const aviso = r.alerts.find(a => a.message.includes('8544429000'));
      expect(aviso.action).toContain('8544429010');
      expect(aviso.action).toContain('8544429090');
    });

    it('da por listo el codigo declarable y pasa el origen a la clasificacion', async () => {
      const r = await analizar('8544429090');

      expect(r.finalAssessment.readyToUse).toBe(true);
      expect(aiService.classifyProduct.mock.calls[0][0].additionalInfo.origin).toBe('CN');
    });
  });
});
