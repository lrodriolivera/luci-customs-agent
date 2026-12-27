/**
 * Ultimo respaldo para LEER documentos: un modelo local con vision (Qwen 4)
 * servido por llama.cpp con la API de chat de OpenAI. Decidido el 27/12/2026.
 *
 * Solo lee documentos: no clasifica, no valida ni asesora.
 *
 * De un PDF se le dan las paginas como imagen Y su texto digital, si lo tiene.
 * Solo con la imagen cambiaba letras en los nombres («Camaronesa») y leia
 * «15.000» unidades como 15 (muestra de 32 documentos del 27/12/2026).
 *
 * Se activa con LLM_LOCAL_URL (p. ej. http://host:8082). Sin ella, no existe.
 * El servidor es compartido: LUCI ocupa como mucho dos de sus cuatro huecos.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MODELO_POR_DEFECTO = 'qwen4-35b-a3b';
const TIMEOUT_MS = 80 * 1000;
const TIMEOUT_CONVERSION_MS = 20 * 1000;
const MAX_PAGINAS = 6;
const RESOLUCION_PPP = 130;
const MAX_TOKENS = 8192;
const MAX_CARACTERES_TEXTO = 24000;
const MIN_CARACTERES_TEXTO = 50; // menos es un PDF escaneado
const NOTA_LECTURA = `Ademas, para este documento:
- Si recibes el texto digital del PDF, copia de ahi los nombres, codigos, fechas y numeros, letra a letra; usa la imagen para saber a que casilla o columna pertenece cada dato.
- Separadores: en «15.000» o «6.000» de un documento con decimales de coma («16.050,00»), el punto separa miles: son 15000 y 6000. En el texto digital ya van sin ese punto. Comprueba cada cantidad con los pesos, precios y totales de su linea.
- "medio": copia la casilla entera, con el numero de viaje («EVERGREEN VOY. 81696719E»), y el numero de vuelo tal como esta escrito.`;
const TEXTO_PLANO = new Set(['txt', 'csv']);

/** @returns {{ url: string, modelo: string } | null} null si no esta configurado */
function crearLectorLocal(env = process.env) {
  const url = String(env.LLM_LOCAL_URL || '').trim().replace(/\/+$/, '');
  if (!url) return null;
  return { url, modelo: String(env.LLM_LOCAL_MODEL || '').trim() || MODELO_POR_DEFECTO };
}

const ejecutar = (programa, args) => new Promise((resolve, reject) => {
  execFile(programa, args, { timeout: TIMEOUT_CONVERSION_MS, maxBuffer: 8 * 1024 * 1024 }, (error, salida) => (
    error ? reject(new Error(`no se pudo convertir el PDF (${error.code || error.message})`)) : resolve(String(salida || ''))
  ));
});

/**
 * Paginas de un PDF como PNG y su texto digital ('' si es un escaneado).
 * Falla si hay mas de MAX_PAGINAS: no se lee a medias.
 */
async function abrirPdf(bytes) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'luci-pdf-'));
  try {
    const entrada = path.join(dir, 'entrada.pdf');
    await fs.promises.writeFile(entrada, bytes);
    await ejecutar('pdftoppm', ['-png', '-r', String(RESOLUCION_PPP), '-l', String(MAX_PAGINAS + 1), entrada, path.join(dir, 'pagina')]);
    const ficheros = (await fs.promises.readdir(dir)).filter((f) => f.endsWith('.png')).sort();
    if (ficheros.length === 0) throw new Error('el PDF no tiene paginas');
    if (ficheros.length > MAX_PAGINAS) throw new Error(`el PDF tiene mas de ${MAX_PAGINAS} paginas`);
    const paginas = await Promise.all(ficheros.map((f) => fs.promises.readFile(path.join(dir, f))));
    const texto = (await ejecutar('pdftotext', ['-layout', '-enc', 'UTF-8', entrada, '-'])).trim();
    // Un texto cortado haria perder partidas: si no cabe, mandan las imagenes.
    const util = texto.length >= MIN_CARACTERES_TEXTO && texto.length <= MAX_CARACTERES_TEXTO;
    return { paginas, texto: util ? texto : '' };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

const ETIQUETA_DE_REFERENCIA = /(?:^|[^\p{L}])(?:ref(?:erencia|erence)?|art(?:[ií]culo|icle)?|n[oº°]|n[uú]m(?:ero)?|number|invoice|factura|c[oó]d(?:igo)?|code|sku|hs|taric|lot|lote)\s*[.:#º°]*\s*$/iu;

/**
 * En un documento con decimales de coma («16.050,00»), quita el punto de los
 * miles: «6.000» pasa a «6000». El modelo lo leia a veces como 6 unidades.
 * Si el documento mezcla las dos notaciones no se toca nada.
 */
function sinPuntosDeMiles(texto) {
  const decimalesDeComa = /(^|[^\d.,])\d{1,3}(\.\d{3})*,\d{2}(?!\d|[.,]\d)/m.test(texto);
  const decimalesDePunto = /\d,\d{3}(\.\d+)?(?![\d,])/.test(texto) || /(^|[^\d.,])\d+\.\d{2}(?!\d|[.,]\d)/m.test(texto);
  if (!decimalesDeComa || decimalesDePunto) return texto;
  return texto.replace(/(^|[\s(:])([1-9]\d{0,2}(?:\.\d{3})+)(?=,\d|[\s);:]|$)/gm, (todo, antes, n, posicion) => (
    // Una referencia («Art. 310.205», «Ref: 100.200.300») no es una cantidad.
    ETIQUETA_DE_REFERENCIA.test(texto.slice(Math.max(0, posicion - 25), posicion + antes.length))
      ? todo : antes + n.replace(/\./g, '')
  ));
}

const imagen = (bytes, formato) => ({
  type: 'image_url',
  image_url: { url: `data:image/${formato};base64,${Buffer.from(bytes).toString('base64')}` }
});

/** Bloque de Bedrock Converse -> bloques del chat de OpenAI. */
async function bloquesLocales(bloque) {
  if (typeof bloque?.text === 'string') return [{ type: 'text', text: bloque.text }];
  if (bloque?.image) return [imagen(bloque.image.source.bytes, bloque.image.format)];
  const { format, source } = bloque?.document || {};
  if (format === 'pdf') {
    const { paginas, texto } = await abrirPdf(source.bytes);
    const digital = texto ? [{ type: 'text', text: `TEXTO DIGITAL DEL PDF:\n${sinPuntosDeMiles(texto)}\nFIN DEL TEXTO DIGITAL` }] : [];
    return [...paginas.map((p) => imagen(p, 'png')), ...digital];
  }
  if (TEXTO_PLANO.has(format)) return [{ type: 'text', text: Buffer.from(source.bytes).toString('utf8') }];
  throw new Error(`formato ${format || 'desconocido'} no admitido por el lector local`);
}

async function enviar(lector, entrada) {
  const messages = [{ role: 'system', content: [...(entrada.system || []).map((b) => b.text), NOTA_LECTURA].filter(Boolean).join('\n\n') }];
  for (const m of entrada.messages || []) {
    const bloques = [];
    for (const b of m.content || []) bloques.push(...await bloquesLocales(b));
    messages.push({ role: m.role, content: bloques });
  }
  const respuesta = await fetch(`${lector.url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      model: lector.modelo,
      messages,
      temperature: 0, // transcripcion: siempre la misma lectura
      max_tokens: MAX_TOKENS,
      chat_template_kwargs: { enable_thinking: false }
    })
  });
  if (!respuesta.ok) throw new Error(`el lector local respondio ${respuesta.status}`);
  const datos = await respuesta.json();
  const eleccion = datos.choices?.[0];
  // Una transcripcion cortada perderia partidas sin avisar.
  if (eleccion?.finish_reason === 'length') throw new Error('la lectura local quedo cortada');
  const content = eleccion?.message?.content;
  if (!content) throw new Error('el lector local no devolvio texto');
  return {
    content,
    model: lector.modelo,
    tokensUsed: datos.usage?.total_tokens || 0,
    stopReason: eleccion.finish_reason,
    lectorLocal: true
  };
}

// Dos lecturas a la vez y otras dos en espera. Mas alla se rechaza en el acto:
// el navegador corta a los 120 s y la lectura llegaria cuando ya no hay nadie.
const LECTURAS_A_LA_VEZ = 2;
const MAX_PENDIENTES = 4;
const colas = Array.from({ length: LECTURAS_A_LA_VEZ }, () => ({ ultima: Promise.resolve(), pendientes: 0 }));

async function leerConLocal(lector, entrada) {
  if (colas.reduce((n, c) => n + c.pendientes, 0) >= MAX_PENDIENTES) throw new Error('el lector local esta ocupado');
  const cola = colas.reduce((a, b) => (b.pendientes < a.pendientes ? b : a));
  cola.pendientes += 1;
  const turno = cola.ultima.then(() => enviar(lector, entrada)).finally(() => { cola.pendientes -= 1; });
  cola.ultima = turno.catch(() => {});
  return turno;
}

module.exports = { crearLectorLocal, leerConLocal, sinPuntosDeMiles, MAX_PAGINAS };
