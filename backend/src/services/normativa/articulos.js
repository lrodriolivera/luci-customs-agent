/**
 * Articulos de la normativa aduanera, sanitaria, de sustancias quimicas y de
 * mercancias peligrosas, leyes espanolas y criterios de la AEAT (scripts/trocear*.py)
 * y tres formas de encontrarlos: indices de titulos por norma, para que elija el modelo;
 * una busqueda por palabras (BM25), porque hay titulos que no dicen de que
 * tratan («Ambito de aplicacion y efectos»), y el numero ONU de la pregunta.
 */
const { preciosDeEntrada } = require('./preciosDeEntrada');
const { TEMAS } = require('./normas');

const EURLEX = 'https://eur-lex.europa.eu/legal-content/ES/TXT/?uri=CELEX:';
const MAX_TITULO = 110;
const TROZO = 1500;
const PASO = 1300;
const RAIZ = 6; // letras por palabra: junta singular, plural y derivados
const K1 = 1.2;
const B = 0.75;
const VACIAS = new Set(('de la el en y a los las del que se por con para un una al o su lo como no es si cuando sobre esta este son ' +
  'cual puede hay cuanto cuantos quien plazo tiene desde hasta falta hace casos usa').split(' '));

const palabras = (t) => (t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{2,}/g) || [])
  .filter((p) => !VACIAS.has(p)).map((p) => p.slice(0, RAIZ));

/** El titulo es la primera linea; si solo es un numero («1.»), la frase que sigue. */
const tituloDe = (texto) => {
  const [primera, segunda = ''] = texto.split('\n');
  return (/^(\d+\.|[a-z]\))$/.test(primera) ? segunda : primera).slice(0, MAX_TITULO);
};

/** Un articulo de definiciones se parte: se busca y se cita cada definicion. */
function entradasDe(norma, { nombre, celex, enlace = `${EURLEX}${celex}`, articulos }) {
  const comun = { norma, nombre, enlace };
  return articulos.flatMap(({ articulo, texto, porNumero, enlace: suyo = enlace }) => {
    const entero = [{ ...comun, enlace: suyo, porNumero, id: `${norma} ${articulo}`, titulo: tituloDe(texto), texto }];
    if (!/^Definiciones/.test(texto)) return entero;
    const definiciones = texto.split(/\n(?=\d+(?: ?bis|a)?\)\n«)/).slice(1).flatMap((t) => {
      const m = t.match(/^(\S+?)\)\n«([^»]+)»/);
      return m ? [{ ...comun, id: `${norma} ${articulo}, punto ${m[1]}`, titulo: `Definición de ${m[2]}`, texto: t.slice(t.indexOf('«')) }] : [];
    });
    return definiciones.length > 0 ? definiciones : entero;
  });
}

let cargado = null;
function cargar() {
  if (cargado) return cargado;
  const normas = Object.entries({ ...require('../../data/normativa/articulos.json'), PE: preciosDeEntrada() });
  const articulos = new Map(normas.flatMap(([norma, datos]) => entradasDe(norma, datos)).map((a) => [a.id, a]));
  const buscables = [...articulos.values()].filter((a) => !a.porNumero);
  const indices = new Map(normas.map(([norma, { nombre }]) => [norma, [
    `== ${norma}: ${nombre}`,
    ...buscables.filter((a) => a.norma === norma).map((a) => `${a.id} · ${a.titulo}`)
  ].join('\n')]));
  const lista = normas.map(([norma, { nombre }]) => `${norma} · ${nombre}: ${TEMAS[norma]}`).join('\n');

  const trozos = buscables.flatMap(({ id, norma, titulo, texto }) => {
    const partes = [];
    for (let i = 0; i < texto.length; i += PASO) {
      const usadas = palabras(`${titulo} ${texto.slice(i, i + TROZO)}`);
      const veces = new Map();
      usadas.forEach((p) => veces.set(p, (veces.get(p) || 0) + 1));
      partes.push({ id, norma, veces, largo: usadas.length, enTitulo: new Set(palabras(titulo)) });
    }
    return partes;
  });
  const apariciones = new Map();
  trozos.forEach(({ veces }) => veces.forEach((_, p) => apariciones.set(p, (apariciones.get(p) || 0) + 1)));
  const media = trozos.reduce((n, t) => n + t.largo, 0) / trozos.length;
  cargado = { articulos, indices, lista, trozos, apariciones, media };
  return cargado;
}

const articulo = (id) => cargar().articulos.get(id);
const listaDeNormas = () => cargar().lista;
const existeNorma = (norma) => cargar().indices.has(norma);

/** Indices de esas normas, por orden, mientras quepan. */
function indiceDeArticulos(normas, maximo = Infinity) {
  let largo = 0;
  return normas.map((n) => cargar().indices.get(n)).filter((indice) => {
    if (!indice || largo + indice.length > maximo) return false;
    largo += indice.length;
    return true;
  }).join('\n');
}

/** Fichas de los numeros ONU que nombra la pregunta («UN 1090», «un1950»; no «un 1500 por ciento»). */
const buscarPorNumeroOnu = (pregunta) => [...new Set([...pregunta.matchAll(/\b(?:(?:UN|ONU|Onu|onu)[\s-]*|un)(\d{4})\b/g)].map((m) => m[1]))]
  .flatMap((n) => [`ADR ONU ${n}`, `IMDG ONU ${n}`]).filter((id) => cargar().articulos.has(id));

/**
 * Referencias de los articulos que mas palabras de la pregunta contienen, y
 * delante la del titulo con las palabras menos corrientes: «plagas» y
 * «requisitos» estan en muchos articulos y tapaban el de las «naranjas».
 * @param {string[]} [normas] - solo en estas; si falta, en todas
 */
function buscarPorPalabras(pregunta, cuantos, normas) {
  const { trozos, apariciones, media } = cargar();
  const buscadas = [...new Set(palabras(pregunta))].filter((p) => apariciones.has(p));
  const rareza = (p) => Math.log(1 + (trozos.length - apariciones.get(p) + 0.5) / (apariciones.get(p) + 0.5));
  const puntuados = trozos.filter((t) => !normas || normas.includes(t.norma)).map(({ id, veces, largo, enTitulo }) => {
    const titulo = buscadas.reduce((suma, p) => suma + (enTitulo.has(p) ? rareza(p) : 0), 0);
    const puntos = buscadas.reduce((suma, p) => {
      const f = veces.get(p) || 0;
      if (f === 0) return suma;
      return suma + (rareza(p) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * largo) / media));
    }, 0);
    return { id, puntos, titulo };
  }).filter((t) => t.puntos > 0).sort((a, b) => b.puntos - a.puntos);
  const porTitulo = puntuados.reduce((mejor, t) => (t.titulo > mejor.titulo ? t : mejor), { titulo: 0 });
  const primeros = [...new Set(puntuados.map((t) => t.id))].slice(0, cuantos);
  return porTitulo.id ? [...new Set([porTitulo.id, ...primeros])] : primeros;
}

module.exports = { articulo, listaDeNormas, existeNorma, indiceDeArticulos, buscarPorPalabras, buscarPorNumeroOnu };
