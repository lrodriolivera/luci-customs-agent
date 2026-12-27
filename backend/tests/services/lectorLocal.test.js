/**
 * Lector local (Qwen 4): ultimo respaldo, solo para leer documentos.
 */
jest.mock('child_process', () => ({ execFile: jest.fn() }));
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearLectorLocal, leerConLocal, sinPuntosDeMiles, MAX_PAGINAS } = require('../../src/services/lectorLocal');
const aiService = require('../../src/services/aiService');

const LECTOR = { url: 'http://local:8082', modelo: 'qwen4-35b-a3b' };
const JSON_LEIDO = JSON.stringify({ legible: true, tipoDetectado: 'commercial_invoice', confianza: 88, notas: ['Total dudoso'], factura: { numero: 'F-1' } });
const respuesta = (cambios = {}) => ({
  ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content: JSON_LEIDO }, finish_reason: 'stop', ...cambios }], usage: { total_tokens: 120 } })
});
const entrada = (bloque) => ({ system: [{ text: 'transcribe' }], messages: [{ role: 'user', content: [bloque, { text: 'lee' }] }] });
const PDF = { document: { format: 'pdf', source: { bytes: Buffer.from('%PDF') } } };
const conPaginas = (n, texto = '') => execFile.mockImplementation((programa, args, _o, listo) => {
  if (programa === 'pdftotext') { listo(null, texto); return; }
  for (let i = 1; i <= n; i += 1) fs.writeFileSync(`${args[args.length - 1]}-${i}.png`, `p${i}`);
  listo(null);
});

const fetchOriginal = global.fetch;
beforeEach(() => { global.fetch = jest.fn().mockResolvedValue(respuesta()); execFile.mockReset(); });
afterEach(() => { global.fetch = fetchOriginal; jest.restoreAllMocks(); });

describe('crearLectorLocal', () => {
  test('sin LLM_LOCAL_URL no existe', () => {
    expect(crearLectorLocal({})).toBeNull();
  });
  test('con URL usa el modelo por defecto y quita la barra final', () => {
    expect(crearLectorLocal({ LLM_LOCAL_URL: 'http://local:8082/' })).toEqual(LECTOR);
  });
});

describe('sinPuntosDeMiles', () => {
  test.each([
    ['1 CTN Insulina 6.000 180,00 192,60', '1 CTN Insulina 6000 180,00 192,60'],
    ['TOTAL 375 pkgs 15.000,00 16.050,00', 'TOTAL 375 pkgs 15000,00 16050,00'],
    ['Valor 1.250.000 EUR, flete 10,50', 'Valor 1250000 EUR, flete 10,50'],
    // Decimales de punto, notacion mezclada o sin pistas: no se toca.
    ['Net 1.250 kg, total 16,050.00', 'Net 1.250 kg, total 16,050.00'],
    ['Net 1.250 kg, price 3.50, 10,00', 'Net 1.250 kg, price 3.50, 10,00'],
    ['Net 1.250 kg', 'Net 1.250 kg'],
    // Decimales de tres cifras y referencias: no son miles.
    ['Volume 0.125 m3 Total 10,00', 'Volume 0.125 m3 Total 10,00'],
    ['Ref: 100.200.300 importe 10,00', 'Ref: 100.200.300 importe 10,00'],
    ['Art. 310.205 Insulina 6.000 10,00', 'Art. 310.205 Insulina 6000 10,00'],
    ['Invoice No: 2.026 total 1.250,00', 'Invoice No: 2.026 total 1250,00'],
    // Fechas y codigos con puntos.
    ['18.05.2026 HS 0306.17.92 total 10,00', '18.05.2026 HS 0306.17.92 total 10,00']
  ])('%s', (entra, sale) => { expect(sinPuntosDeMiles(entra)).toBe(sale); });
});

describe('leerConLocal', () => {
  test('envía cada página del PDF como imagen y sin razonamiento', async () => {
    conPaginas(2);
    const r = await leerConLocal(LECTOR, entrada(PDF));
    const [url, opciones] = global.fetch.mock.calls[0];
    const cuerpo = JSON.parse(opciones.body);
    expect(url).toBe('http://local:8082/v1/chat/completions');
    expect(cuerpo.messages[1].content.map((b) => b.type)).toEqual(['image_url', 'image_url', 'text']);
    expect(cuerpo.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(r).toMatchObject({ content: JSON_LEIDO, model: 'qwen4-35b-a3b', lectorLocal: true, tokensUsed: 120 });
  });

  test('añade el texto digital del PDF, y no si es un escaneado', async () => {
    const texto = 'PACKING LIST Camaronera del Golfo de Guayaquil S.A. Vessel EVERGREEN VOY. 81696719E';
    const textos = async (t) => {
      conPaginas(1, t);
      await leerConLocal(LECTOR, entrada(PDF));
      const { messages } = JSON.parse(global.fetch.mock.calls.pop()[1].body);
      return messages[1].content.filter((b) => b.type === 'text').map((b) => b.text);
    };
    expect((await textos(texto))[0]).toContain(texto);
    expect(await textos(' \f ')).toEqual(['lee']);
    expect(await textos('x'.repeat(24001))).toEqual(['lee']);
  });

  test('no lee a medias un PDF con demasiadas páginas', async () => {
    conPaginas(MAX_PAGINAS + 1);
    await expect(leerConLocal(LECTOR, entrada(PDF))).rejects.toThrow(/mas de 6 paginas/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('una respuesta cortada, un error HTTP o un Word se rechazan', async () => {
    const img = { image: { format: 'png', source: { bytes: Buffer.from('x') } } };
    global.fetch.mockResolvedValueOnce(respuesta({ finish_reason: 'length' }));
    await expect(leerConLocal(LECTOR, entrada(img))).rejects.toThrow(/cortada/);
    global.fetch.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(leerConLocal(LECTOR, entrada(img))).rejects.toThrow(/503/);
    await expect(leerConLocal(LECTOR, entrada({ document: { format: 'docx', source: { bytes: Buffer.from('x') } } }))).rejects.toThrow(/docx/);
  });

  test('lee dos a la vez, deja dos en espera y rechaza el quinto', async () => {
    const img = { image: { format: 'png', source: { bytes: Buffer.from('x') } } };
    const soltar = [];
    global.fetch.mockImplementation(() => new Promise((r) => { soltar.push(() => r(respuesta())); }));
    const espera = () => new Promise((r) => setTimeout(r, 20));
    const cuatro = [1, 2, 3, 4].map(() => leerConLocal(LECTOR, entrada(img)));
    await espera();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await expect(leerConLocal(LECTOR, entrada(img))).rejects.toThrow(/ocupado/);
    soltar.forEach((f) => f());
    await espera();
    expect(global.fetch).toHaveBeenCalledTimes(4);
    soltar.forEach((f) => f());
    await Promise.all(cuatro);
    global.fetch.mockResolvedValue(respuesta());
    await expect(leerConLocal(LECTOR, entrada(img))).resolves.toMatchObject({ lectorLocal: true });
  });
});

describe('aiService con lector local', () => {
  const previo = {};
  let fichero;
  beforeEach(() => {
    for (const k of ['client', 'anthropic', 'lectorLocal']) previo[k] = aiService[k];
    Object.assign(aiService, { client: {}, anthropic: {}, lectorLocal: LECTOR });
    fichero = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'luci-local-')), 'f.txt');
    fs.writeFileSync(fichero, 'INVOICE F-1');
  });
  afterEach(() => { Object.assign(aiService, previo); });
  const documento = () => ({ filePath: fichero, mimeType: 'text/plain', originalName: 'f.txt', type: 'commercial_invoice' });

  test('si falla la IA principal, lee con el local y lo avisa en las notas', async () => {
    jest.spyOn(aiService, '_enviarConverse').mockRejectedValue(new Error('Error en servicio de IA'));
    const r = await aiService.extractDocumentData(documento());
    expect(r).toMatchObject({ leido: true, modelo: 'qwen4-35b-a3b', lectorLocal: true, factura: { numero: 'F-1' } });
    expect(r.notas[0]).toMatch(/modelo de respaldo/);
    expect(r.notas).toContain('Total dudoso');
  });

  test('si la IA principal responde, el local no se usa', async () => {
    jest.spyOn(aiService, '_enviarConverse').mockResolvedValue({ content: JSON_LEIDO, model: 'claude-sonnet-5-5' });
    const r = await aiService.extractDocumentData(documento());
    expect(r.notas).toEqual(['Total dudoso']);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('ni las consultas ni la validación de documentos usan el local', async () => {
    jest.spyOn(aiService, '_enviarConverse').mockRejectedValue(new Error('Error en servicio de IA'));
    await expect(aiService.callClaude('m', 's', 'pregunta')).rejects.toThrow('Error en servicio de IA');
    await expect(aiService.callClaudeWithDocument('m', 's', 'valida', { text: 'x' })).rejects.toThrow('Error en servicio de IA');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
