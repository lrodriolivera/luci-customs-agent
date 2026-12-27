/**
 * Respaldo para clasificar cuando Claude no responde: Qwen 4 en local, con los
 * textos legales delante (27/12/2026).
 *
 *  1. Propone las partidas que hay que estudiar, con la lista del arancel.
 *  2. LUCI le da las notas de seccion y capitulo y todos sus codigos.
 *  3. Elige un codigo de esa lista, razonando con un limite de tokens.
 *
 * Tarda minutos: se usa en segundo plano (trabajosClasificacion.js). Se activa
 * con LLM_LOCAL_CLASIFICA=1 ademas de LLM_LOCAL_URL.
 */
const { bloqueCriteriosOficiales } = require('./criteriosOficiales');
const { catalogoVigente, listaDePartidas, textosLegales } = require('./nomenclatura');

const SISTEMA = 'Eres clasificador arancelario de la UE. Aplicas las Reglas Generales de Interpretacion (RGI). Respondes solo con JSON.';
const TIMEOUT_MS = 8 * 60 * 1000;
const TOKENS_RAZONAMIENTO = 2500;
const MAX_TOKENS = 8000;
const MAX_TOKENS_PROPUESTA = 1500;
const MAX_PARTIDAS = 7;
const MAX_DESCRIPCION = 2500;
// Medido con 62 productos: con 80 o mas acerto 16 de 16; por debajo, 26 de 46.
const CONFIANZA_FIABLE = 80;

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

const leerJson = (texto) => JSON.parse(texto.slice(texto.indexOf('{'), texto.lastIndexOf('}') + 1));

async function preguntar({ url, modelo }, system, user, { razonar, maxTokens }) {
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
      response_format: { type: 'json_object' },
      chat_template_kwargs: { enable_thinking: razonar },
      ...(razonar ? { thinking_budget_tokens: TOKENS_RAZONAMIENTO } : {})
    })
  });
  if (!respuesta.ok) throw new Error(`el modelo local respondio ${respuesta.status}`);
  return leerJson(await leerFlujo(respuesta));
}

async function proponerPartidas(modelo, catalogo, producto) {
  const r = await preguntar(modelo, `${SISTEMA}\n\nPARTIDAS DEL ARANCEL:\n${listaDePartidas(catalogo)}`, `PRODUCTO: ${producto}

Piensa que ES el producto, para que sirve y que le da su caracter esencial. Da las partidas de 4 cifras que hay que estudiar, de la mas a la menos probable: entre 3 y 6. Incluye siempre la partida por funcion y la partida por materia si las dos son posibles.
JSON: {"esencia":"...","partidas":["dddd"]}`, { razonar: false, maxTokens: MAX_TOKENS_PROPUESTA });
  const partidas = [...new Set((r.partidas || []).map((p) => String(p).replace(/\D/g, '').slice(0, 4)))].filter((p) => catalogo.partidas.has(p));
  if (partidas.length === 0) throw new Error('el modelo local no propuso ninguna partida del arancel');
  return partidas.slice(0, MAX_PARTIDAS);
}

const ETIQUETAS = { material: 'Material', use: 'Uso', composition: 'Composicion', origin: 'Origen', quantity: 'Cantidad total', netWeight: 'Peso neto total' };
const textoDelProducto = (descripcion, datos = {}) => [
  String(descripcion).slice(0, MAX_DESCRIPCION),
  ...Object.entries(ETIQUETAS).filter(([campo]) => datos?.[campo]).map(([campo, etiqueta]) => `${etiqueta}: ${datos[campo]}`)
].join('\n');

/**
 * @param {{ url: string, modelo: string }} modelo
 * @param {{ description: string, additionalInfo?: object }} peticion
 * @returns {Promise<{ suggestions: object[], warnings: string[], additionalInfoNeeded: string[], respaldoLocal: true }>}
 */
async function clasificarConModeloLocal(modelo, { description, additionalInfo }) {
  const catalogo = await catalogoVigente();
  const producto = textoDelProducto(description, additionalInfo);
  const partidas = await proponerPartidas(modelo, catalogo, producto);
  const textos = textosLegales(catalogo, partidas);
  const elegir = (extra = '') => preguntar(modelo, `${SISTEMA}\n${bloqueCriteriosOficiales()}`, `PRODUCTO: ${producto}

TEXTOS LEGALES VIGENTES (nomenclatura combinada y TARIC):
${textos}

Metodo:
1. RGI 1: decide la partida por su texto y por las notas de seccion y capitulo. Comprueba las exclusiones («no comprende»).
2. Si es un articulo compuesto o un surtido, RGI 3 b): el caracter esencial.
3. RGI 6: baja nivel a nivel. Una linea reservada a caracteristicas concretas (hecho a mano, para un uso, con un peso) solo vale si la descripcion las acredita; si no, la residual «los demas».
4. Solo valen los codigos entre corchetes.
${extra}
JSON: {"code":"10 cifras","alternativa":"10 cifras o null","confidence":0-100,"nota_aplicada":"nota o RGI en que te apoyas","reasoning":"breve, en espanol","falta":"dato que haria cambiar el codigo o null"}`, { razonar: true, maxTokens: MAX_TOKENS });

  let r = await elegir();
  if (!catalogo.codigos.has(String(r.code))) r = await elegir(`Tu respuesta anterior, ${r.code}, no existe en la lista. Copia uno de los codigos entre corchetes.`);
  const code = String(r.code);
  if (!catalogo.codigos.has(code)) throw new Error('el modelo local no eligio un codigo del catalogo');

  const confidence = Math.min(100, Math.max(0, Math.round(Number(r.confidence) || 0)));
  const alternativa = String(r.alternativa || '');
  const conTexto = (v) => typeof v === 'string' && v.trim() && !/^(null|ninguno|no)$/i.test(v.trim());
  return {
    suggestions: [{ code, confidence, verified: true, reasoning: [r.reasoning, conTexto(r.nota_aplicada) && `Base legal: ${r.nota_aplicada}`].filter(Boolean).join(' ') }],
    warnings: [
      'La IA principal no está disponible: ha clasificado el modelo de respaldo. Revisa el código antes de usarlo.',
      confidence < CONFIANZA_FIABLE && 'La confianza es insuficiente para darlo por bueno: compara las partidas posibles.',
      catalogo.codigos.has(alternativa) && alternativa !== code && `Otro código posible: ${alternativa}.`
    ].filter(Boolean),
    additionalInfoNeeded: conTexto(r.falta) ? [r.falta.trim()] : [],
    respaldoLocal: true
  };
}

module.exports = { clasificarConModeloLocal, CONFIANZA_FIABLE };
