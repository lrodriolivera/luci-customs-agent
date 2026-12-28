/**
 * Respaldo del asistente cuando Claude no responde: Qwen 4 en local
 * (27/12/2026). De memoria inventaba articulos y plazos (24 meses de deposito
 * temporal en vez de 90 dias), asi que solo contesta con los articulos delante
 * y citandolos. Tarda uno o dos minutos: va en segundo plano.
 */
const { escapeRegex } = require('../../utils/escapeRegex');
const { preguntar, preguntarJson } = require('../modeloLocal');
const { articulo, indiceDeArticulos, buscarPorPalabras, buscarPorNumeroOnu } = require('./articulos');

const MAX_ELEGIDOS = 7;
const MAX_POR_PALABRAS = 5;
const MAX_TEXTOS = 130000; // ~40.000 tokens: cabe en un hueco de 65.536 con la respuesta
const MAX_TURNO = 1500;
const MAX_PREGUNTA = 6000;
const MAX_TURNOS = 4;
const TOKENS_RAZONAMIENTO = 1500;
const MAX_TOKENS = 5000;
const IDIOMAS = { es: 'español', ca: 'catalán', va: 'valenciano', en: 'inglés', fr: 'francés', it: 'italiano', pt: 'portugués' };

const AVISO = '**Respuesta del modelo de respaldo:** la IA principal no está disponible. Compruébala antes de usarla.';

const ELEGIR = 'Eres jurista aduanero de la UE. Eliges en el indice los articulos que responden a una pregunta. Respondes solo con JSON.\n\nINDICE:\n';
const responder = (idioma) => `Eres asesor aduanero en España. Respondes en ${idioma}, breve y preciso, SOLO con los articulos facilitados, y citas entre parentesis el articulo y apartado de cada afirmacion, siempre con la referencia de su encabezado: «(CAU 149, apartado 1)», nunca «(art. 149)». No comentes los articulos que no hagan falta. Si la norma por la que preguntan no se aplica pero otra de las facilitadas si obliga a esa mercancia, dilo en una frase. Si no resuelven la pregunta, dilo claramente y no completes de memoria.

Codigos de regimen que no estan en los articulos: 10 exportacion definitiva; 21 exportacion temporal para perfeccionamiento pasivo; 31 reexportacion; 40 despacho a libre practica y a consumo; 42 despacho a libre practica y a consumo con entrega exenta de IVA en otro Estado miembro (articulo 143, apartado 1, letra d), de la Directiva del IVA); 44 destino final; 51 perfeccionamiento activo; 53 importacion temporal; 61 reimportacion; 71 deposito aduanero.`;

// Una lista de sustancias no dice que tramite piden: lo dicen estos articulos. Y para
// descartar el PIC hacen falta sus tres partes, elija la que elija el modelo; lo que no
// es PIC puede ser precursor (AES-28).
const PRECURSORES = ['PREC anexo', 'PREC 11', 'PREC 12'];
const PIC_COMPLETO = ['PIC anexo I, parte 1', 'PIC anexo I, parte 2', 'PIC anexo I, parte 3', 'PIC 8', ...PRECURSORES];
const vanJuntos = (id) => {
  if (id === 'PREC anexo') return PRECURSORES;
  // La tabla de una partida no explica que pasa por debajo del precio de entrada (H1-47).
  if (id.startsWith('PE ')) return ['PE regla', 'FH 75'];
  return id.startsWith('PIC ') ? PIC_COMPLETO : [];
};
const conSusTramites = (ids) => ids.flatMap((id) => [id, ...vanJuntos(id)]);

/** El anexo VII va reunido por partidas, pero cada requisito se cita por su punto; y lo aereo, a veces sin «OACI». */
const esCitado = (respuesta) => ({ id, norma, texto }) => new RegExp(`${escapeRegex(id)}(?!\\d)`).test(respuesta)
  || (norma === 'OACI' && respuesta.toLowerCase().includes(id.slice(norma.length + 1).toLowerCase()))
  || (id.startsWith('SVE anexo VII, partida') && [...respuesta.matchAll(/SVE anexo VII, punto (\d+(?:\.\d+)?)/g)].some(([, n]) => texto.includes(`\nPunto ${n}. `)));

/** Articulos enteros mientras quepan: uno cortado podria dar una respuesta incompleta. */
function losQueCaben(articulos) {
  let largo = 0;
  return articulos.filter((a) => {
    if (largo + a.texto.length > MAX_TEXTOS) return false;
    largo += a.texto.length;
    return true;
  });
}

const turnosValidos = (historial) => historial
  .filter((t) => ['user', 'assistant'].includes(t?.role) && typeof t.content === 'string' && t.content.trim()).slice(-MAX_TURNOS);
const conversacion = (turnos) => turnos.map((t) => `${t.role === 'assistant' ? 'LUCI' : 'Agente'}: ${t.content.slice(0, MAX_TURNO)}`).join('\n');

/**
 * @param {{ url: string, modelo: string }} modelo
 * @param {{ pregunta: string, idioma?: string, historial?: object[], guiaDeUso: string }} peticion - `guiaDeUso`: instrucciones del asistente, para preguntas sobre la aplicacion
 * @returns {Promise<{ message: string, sources: object[] }>}
 */
async function consultarModeloLocal(modelo, { pregunta: preguntaCompleta, idioma = 'es', historial = [], guiaDeUso }) {
  const pregunta = preguntaCompleta.slice(0, MAX_PREGUNTA);
  const turnos = turnosValidos(historial);
  const previo = turnos.length > 0 ? `CONVERSACION ANTERIOR:\n${conversacion(turnos)}\n\n` : '';
  const eleccion = await preguntarJson(modelo, ELEGIR + indiceDeArticulos(), `${previo}PREGUNTA: ${pregunta}

Si pregunta como se usa la aplicacion LUCI (pantallas, botones, funciones), el tipo es "uso" y no des articulos. Si es de aduanas, el tipo es "normativa": da entre 3 y ${MAX_ELEGIDOS} entradas del indice que hay que leer, de la mas a la menos util, copiando su referencia exacta (por ejemplo «CAU 149»).
JSON: {"tipo":"normativa","articulos":["..."]}`, { maxTokens: 600 });

  const opciones = { razonamiento: TOKENS_RAZONAMIENTO, maxTokens: MAX_TOKENS };
  if (eleccion.tipo === 'uso') {
    return { message: `${AVISO}\n\n${await preguntar(modelo, guiaDeUso, `${previo}${pregunta}`, opciones)}`, sources: [] };
  }

  const elegidos = (Array.isArray(eleccion.articulos) ? eleccion.articulos : [])
    .map((x) => String(x).split(' · ')[0].trim()).filter(articulo).slice(0, MAX_ELEGIDOS);
  const articulos = losQueCaben([...new Set(conSusTramites([...buscarPorNumeroOnu(pregunta), ...elegidos, ...buscarPorPalabras(pregunta, MAX_POR_PALABRAS)]))].map(articulo));
  const textos = articulos.map((a) => `### ${a.id} (${a.nombre})\n${a.texto}`).join('\n\n');
  const respuesta = await preguntar(modelo, responder(IDIOMAS[idioma] || IDIOMAS.es), `${textos}\n\n${previo}PREGUNTA: ${pregunta}`, opciones);
  const citados = articulos.filter(esCitado(respuesta));
  const normativa = [...new Set(citados.map((a) => a.norma))].map((norma) => {
    const suyos = citados.filter((a) => a.norma === norma);
    return `- ${norma}: [${suyos[0].nombre}](${suyos[0].enlace}), ${suyos.map((a) => a.id.slice(norma.length + 1)).join('; ')}`;
  }).join('\n');
  return {
    message: `${AVISO}\n\n${respuesta}${normativa ? `\n\n**Normativa citada**\n${normativa}` : ''}`,
    sources: citados.map(({ id, titulo, nombre, enlace }) => ({ id, titulo, nombre, enlace }))
  };
}

module.exports = { consultarModeloLocal, AVISO };
