/** Preguntas de texto al modelo de respaldo (llama.cpp, API compatible con OpenAI). */
const logger = require('../config/logger');

const TIMEOUT_MS = 8 * 60 * 1000;
// Palabra con caracteres chinos, japoneses o coreanos. Los escapes de JSON («\\n») se saltan enteros, para no romperlo.
const PALABRA_AJENA = /\\.|[^\s"\\]*[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af][^\s"\\]*/g;
const CARACTER_AJENO = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]+/g;
const CONTEXTO = 80;

/** Respuesta en streaming: con el razonamiento, la cabecera tardaria mas de lo que espera fetch. */
async function leerFlujo(respuesta) {
  let pendiente = '';
  let texto = '';
  let fin = null;
  const decodificador = new TextDecoder();
  for await (const trozo of respuesta.body) {
    pendiente += decodificador.decode(trozo, { stream: true });
    const lineas = pendiente.split('\n');
    pendiente = lineas.pop();
    for (const linea of lineas) {
      const dato = linea.startsWith('data:') ? linea.slice(5).trim() : '';
      if (!dato || dato === '[DONE]') continue;
      const { choices, error } = JSON.parse(dato);
      if (error) throw new Error(`el modelo local fallo: ${error.message || 'sin motivo'}`);
      texto += choices?.[0]?.delta?.content || '';
      fin = choices?.[0]?.finish_reason || fin;
    }
  }
  if (fin !== 'stop') throw new Error(`la respuesta del modelo local quedo cortada (${fin || 'sin final'})`);
  return texto;
}

/**
 * Qwen cuela a veces una palabra en chino en una respuesta en español («y可能的
 * retención»). Se le pide solo esa palabra en el idioma del texto; si no la da,
 * se quitan los caracteres. Lo que ya venia en la pregunta no se toca.
 */
async function sinPalabrasAjenas(modelo, texto, entrada) {
  const ajenas = [...new Set(texto.match(PALABRA_AJENA) || [])].filter((p) => (p.match(CARACTER_AJENO) || []).some((c) => !entrada.includes(c)));
  if (ajenas.length === 0) return texto;
  logger.warn(`Modelo local: ${ajenas.length} palabra(s) en otro alfabeto en la respuesta`);
  const casos = ajenas.map((palabra) => {
    const i = texto.indexOf(palabra);
    return { palabra, contexto: texto.slice(Math.max(0, i - CONTEXTO), i + palabra.length + CONTEXTO) };
  });
  let nuevas = [];
  try {
    const r = await completar(modelo, 'Corriges textos. Respondes solo con JSON.', `En cada caso, «palabra» tiene caracteres chinos por error. Da lo que hay que escribir en su lugar, en el idioma del contexto y para que la frase se lea bien, sin repetir lo que ya hay alrededor.
CASOS: ${JSON.stringify(casos)}
JSON: {"palabras":["..."]}, en el mismo orden.`, { maxTokens: 400, json: true });
    nuevas = JSON.parse(r).palabras;
  } catch (error) {
    logger.warn(`Modelo local: no se pudieron traducir (${error.message}); se quitan`);
  }
  const cambios = new Map(ajenas.map((palabra, i) => {
    const nueva = typeof nuevas?.[i] === 'string' ? nuevas[i].replace(/["\\\n]/g, '') : palabra;
    return [palabra, nueva.replace(CARACTER_AJENO, ' ').trim()];
  }));
  return texto.replace(PALABRA_AJENA, (palabra) => cambios.get(palabra) ?? palabra);
}

/**
 * @param {{ url: string, modelo: string }} modelo
 * @param {string} system
 * @param {string} user
 * @param {{ razonamiento?: number, maxTokens: number, json?: boolean }} opciones - `razonamiento`: tope de tokens para pensar (0, sin razonar)
 * @returns {Promise<string>}
 */
async function preguntar(modelo, system, user, opciones) {
  return sinPalabrasAjenas(modelo, await completar(modelo, system, user, opciones), system + user);
}

async function completar({ url, modelo }, system, user, { razonamiento = 0, maxTokens, json = false }) {
  const respuesta = await fetch(`${url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      model: modelo,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      stream: true,
      temperature: 0.6,
      top_p: 0.95,
      max_tokens: maxTokens,
      chat_template_kwargs: { enable_thinking: razonamiento > 0 },
      ...(razonamiento > 0 ? { thinking_budget_tokens: razonamiento } : {}),
      ...(json ? { response_format: { type: 'json_object' } } : {})
    })
  });
  if (!respuesta.ok) throw new Error(`el modelo local respondio ${respuesta.status}`);
  return leerFlujo(respuesta);
}

async function preguntarJson(modelo, system, user, opciones) {
  const texto = await preguntar(modelo, system, user, { ...opciones, json: true });
  return JSON.parse(texto.slice(texto.indexOf('{'), texto.lastIndexOf('}') + 1));
}

module.exports = { preguntar, preguntarJson };
