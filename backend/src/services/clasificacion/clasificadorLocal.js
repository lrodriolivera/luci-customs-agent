/**
 * Respaldo para clasificar cuando Claude no responde: Qwen 4 en local, con los
 * textos legales delante (27/12/2026).
 *
 *  1. Propone las partidas que hay que estudiar, con la lista del arancel.
 *  2. LUCI le da las notas de seccion y capitulo y todos sus codigos.
 *  3. Elige un codigo de esa lista, razonando con un limite de tokens.
 *
 * Tarda minutos: se usa en segundo plano (trabajosRespaldo.js). Se activa
 * con LLM_LOCAL_RESPALDO=1 ademas de LLM_LOCAL_URL.
 */
const { bloqueCriteriosOficiales } = require('./criteriosOficiales');
const { catalogoVigente, listaDePartidas, textosLegales } = require('./nomenclatura');
const { preguntarJson } = require('../modeloLocal');
const logger = require('../../config/logger');

const SISTEMA = 'Eres clasificador arancelario de la UE. Aplicas las Reglas Generales de Interpretacion (RGI). Respondes solo con JSON.';
const TOKENS_RAZONAMIENTO = 2500;
const MAX_TOKENS = 8000;
const MAX_TOKENS_PROPUESTA = 1500;
const MAX_PARTIDAS = 7;
const MAX_DESCRIPCION = 2500;
// Medido dos veces con 64 productos (28/12/2026): con 80 o mas acerto 31 de 31; por debajo, 52 de 97.
const CONFIANZA_FIABLE = 80;
// Notas 9 de los capitulos 61 y 62: una prenda que no se identifica como de hombre
// o de mujer va con las de mujer. El modelo la lee y aun asi a veces elige las de
// hombre (H1-42); recordarsela en la peticion no lo mejoro, asi que se comprueba.
const DE_HOMBRE = /para hombres o niños|partidas? 6[12]01\b/i;
const DICE_PARA_QUIEN = /\b(hombres?|mujer(es)?|niñ[oa]s?|caballeros?|señoras?|masculin[oa]s?|femenin[oa]s?|var[oó]n(es)?|calzoncillos?|b[oó]xers?|man(?![- ]?made)|homme|uomo|herren|men|mens|women|womens|boys?|girls?|ladies|male|female)(?![a-zñ])/i;
const esPrendaDeHombre = (catalogo, code) => /^6[12]/.test(code)
  && DE_HOMBRE.test(catalogo.partidas.get(code.slice(0, 4))?.find((h) => h.code === code)?.niveles.join(' > ') || '');

// Un articulo con dos funciones de partidas distintas y ninguna principal va en la
// ultima partida por numeracion (RGI 3 c). El modelo se queda con la primera funcion
// (silla que se abate en mesa: 9401 en vez de 9403). La regla en la peticion general
// no lo mejoro, asi que se le pregunta aparte y la aplica LUCI.
const DOS_FUNCIONES = /\b(doble|dos|2) (funci[oó]n(es)?|usos?)\b|\b(convertible|transformable|se (convierte|transforma) en|(2|dos) en (1|uno))\b/i;

/** @returns {Promise<string|null>} la partida que toca por la RGI 3 c), o null si no es el caso */
async function partidaPorTresC(modelo, catalogo, producto) {
  const r = await preguntarJson(modelo, SISTEMA, `PRODUCTO: ${producto}

Da cada funcion del articulo con su partida de 4 cifras. En "accesoria" pon true solo si es un añadido menor que nadie compraria por si mismo en ese articulo (el reloj de un horno, la luz de un espejo); pon false si se puede usar el articulo entero para esa funcion.
En "partida_que_lo_nombra" pon la partida cuyo texto ya comprende el articulo con todas sus funciones (los asientos transformables en cama, 9401; las maquinas que imprimen, copian y escanean, 8443), o null. Una partida que solo nombra una de las funciones no vale.
JSON: {"funciones":[{"funcion":"...","partida":"dddd","accesoria":true}],"partida_que_lo_nombra":"dddd o null"}`, { razonamiento: 1000, maxTokens: 3000 });
  if (catalogo.partidas.has(String(r.partida_que_lo_nombra))) return null;
  const partidas = [...new Set((Array.isArray(r.funciones) ? r.funciones : []).filter((f) => f?.accesoria === false).map((f) => String(f.partida)))].filter((p) => catalogo.partidas.has(p)).sort();
  return partidas.length > 1 ? partidas[partidas.length - 1] : null;
}

async function proponerPartidas(modelo, catalogo, producto) {
  const r = await preguntarJson(modelo, `${SISTEMA}\n\nPARTIDAS DEL ARANCEL:\n${listaDePartidas(catalogo)}`, `PRODUCTO: ${producto}

Piensa que ES el producto, para que sirve y que le da su caracter esencial. Da las partidas de 4 cifras que hay que estudiar, de la mas a la menos probable: entre 3 y 6. Incluye siempre la partida por funcion y la partida por materia si las dos son posibles.
JSON: {"esencia":"...","partidas":["dddd"]}`, { maxTokens: MAX_TOKENS_PROPUESTA });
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
  const ultima = DOS_FUNCIONES.test(producto)
    ? await partidaPorTresC(modelo, catalogo, producto).catch((error) => {
      logger.warn(`[clasificador local] sin comprobar la RGI 3 c): ${error.message}`);
      return null;
    })
    : null;
  const partidas = [...new Set([...(ultima ? [ultima] : []), ...await proponerPartidas(modelo, catalogo, producto)])].slice(0, MAX_PARTIDAS);
  const textos = textosLegales(catalogo, partidas);
  const elegir = (extra = '') => preguntarJson(modelo, `${SISTEMA}\n${bloqueCriteriosOficiales()}`, `PRODUCTO: ${producto}

TEXTOS LEGALES VIGENTES (nomenclatura combinada y TARIC):
${textos}

Metodo:
1. RGI 1: decide la partida por su texto y por las notas de seccion y capitulo. Comprueba las exclusiones («no comprende»).
2. Si es un articulo compuesto o un surtido, RGI 3 b): el caracter esencial.
3. RGI 6: baja nivel a nivel. Compara solo lineas del mismo nivel (misma sangria): entra en «los demas» si el producto no cumple el texto de ninguna de sus hermanas, aunque dentro de «los demas» haya una linea que lo nombre. Si una nota explicativa cita la variedad o el modelo, siguela. Una linea reservada a caracteristicas concretas (hecho a mano, para un uso, con un peso) solo vale si la descripcion las acredita; si no, la residual «los demas».
4. Solo valen los codigos entre corchetes.
${extra}
JSON: {"code":"10 cifras","alternativa":"10 cifras o null","confidence":0-100,"nota_aplicada":"nota o RGI en que te apoyas","reasoning":"breve, en espanol","falta":"dato que haria cambiar el codigo o null"}`, { razonamiento: TOKENS_RAZONAMIENTO, maxTokens: MAX_TOKENS });

  const reglaTresC = ultima ? `5. Es un articulo con dos funciones de partidas distintas y ninguna es la principal: por la RGI 3 c) se clasifica en la ultima por numeracion, la ${ultima}. Elige el codigo dentro de esa partida.` : '';
  let r = await elegir(reglaTresC);
  if (!catalogo.codigos.has(String(r.code))) r = await elegir(`${reglaTresC}\nTu respuesta anterior, ${r.code}, no existe en la lista. Copia uno de los codigos entre corchetes.`);
  if (!DICE_PARA_QUIEN.test(producto) && esPrendaDeHombre(catalogo, String(r.code))) {
    const otra = await elegir(`Tu respuesta anterior, ${r.code}, es de prendas para hombres o niños, y la descripcion no dice para quien es. La nota 9 del capitulo manda clasificarla con las de mujeres o niñas: elige el codigo equivalente de esas prendas.`).catch((error) => {
      logger.warn(`[clasificador local] sin segunda respuesta para la nota 9: ${error.message}`);
      return null;
    });
    if (otra && catalogo.codigos.has(String(otra.code))) r = otra;
  }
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
