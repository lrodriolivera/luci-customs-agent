/** Preguntas de texto al modelo de respaldo (llama.cpp, API compatible con OpenAI). */
const TIMEOUT_MS = 8 * 60 * 1000;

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
 * @param {{ url: string, modelo: string }} modelo
 * @param {string} system
 * @param {string} user
 * @param {{ razonamiento?: number, maxTokens: number, json?: boolean }} opciones - `razonamiento`: tope de tokens para pensar (0, sin razonar)
 * @returns {Promise<string>}
 */
async function preguntar({ url, modelo }, system, user, { razonamiento = 0, maxTokens, json = false }) {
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
