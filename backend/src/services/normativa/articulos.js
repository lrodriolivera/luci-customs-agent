/**
 * Articulos de la normativa aduanera (textos consolidados de EUR-Lex) y dos
 * formas de encontrarlos: un indice de titulos, para que elija el modelo, y una
 * busqueda por palabras (BM25), porque hay titulos que no dicen de que tratan
 * («Ambito de aplicacion y efectos»). Juntas encontraron 15 de 15 articulos.
 */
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

/** Un articulo de definiciones se parte: se busca y se cita cada definicion. */
function entradasDe(norma, { nombre, celex, articulos }) {
  const comun = { norma, nombre, enlace: `${EURLEX}${celex}` };
  return articulos.flatMap(({ articulo, texto }) => {
    if (!/^Definiciones/.test(texto)) return [{ ...comun, id: `${norma} ${articulo}`, titulo: texto.split('\n')[0].slice(0, MAX_TITULO), texto }];
    return texto.split(/\n(?=\d+(?: ?bis|a)?\)\n«)/).slice(1).flatMap((t) => {
      const m = t.match(/^(\S+?)\)\n«([^»]+)»/);
      return m ? [{ ...comun, id: `${norma} ${articulo}, punto ${m[1]}`, titulo: `Definición de ${m[2]}`, texto: t.slice(t.indexOf('«')) }] : [];
    });
  });
}

let cargado = null;
function cargar() {
  if (cargado) return cargado;
  const normas = Object.entries(require('../../data/normativa/articulos.json'));
  const articulos = new Map(normas.flatMap(([norma, datos]) => entradasDe(norma, datos)).map((a) => [a.id, a]));
  const indice = normas.map(([norma, { nombre }]) => [
    `== ${norma}: ${nombre}`,
    ...[...articulos.values()].filter((a) => a.norma === norma).map((a) => `${a.id} · ${a.titulo}`)
  ].join('\n')).join('\n');

  const trozos = [...articulos.values()].flatMap(({ id, titulo, texto }) => {
    const partes = [];
    for (let i = 0; i < texto.length; i += PASO) {
      const lista = palabras(`${titulo} ${texto.slice(i, i + TROZO)}`);
      const veces = new Map();
      lista.forEach((p) => veces.set(p, (veces.get(p) || 0) + 1));
      partes.push({ id, veces, largo: lista.length });
    }
    return partes;
  });
  const apariciones = new Map();
  trozos.forEach(({ veces }) => veces.forEach((_, p) => apariciones.set(p, (apariciones.get(p) || 0) + 1)));
  const media = trozos.reduce((n, t) => n + t.largo, 0) / trozos.length;
  cargado = { articulos, indice, trozos, apariciones, media };
  return cargado;
}

const articulo = (id) => cargar().articulos.get(id);
const indiceDeArticulos = () => cargar().indice;

/** Referencias de los articulos que mas palabras de la pregunta contienen. */
function buscarPorPalabras(pregunta, cuantos) {
  const { trozos, apariciones, media } = cargar();
  const buscadas = [...new Set(palabras(pregunta))].filter((p) => apariciones.has(p));
  const puntuados = trozos.map(({ id, veces, largo }) => {
    const puntos = buscadas.reduce((suma, p) => {
      const f = veces.get(p) || 0;
      if (f === 0) return suma;
      const n = apariciones.get(p);
      return suma + (Math.log(1 + (trozos.length - n + 0.5) / (n + 0.5)) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * largo) / media));
    }, 0);
    return { id, puntos };
  }).filter((t) => t.puntos > 0).sort((a, b) => b.puntos - a.puntos);
  return [...new Set(puntuados.map((t) => t.id))].slice(0, cuantos);
}

module.exports = { articulo, indiceDeArticulos, buscarPorPalabras };
