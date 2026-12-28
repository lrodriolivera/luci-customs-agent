/**
 * Articulos de la normativa aduanera, sanitaria, de sustancias quimicas y de
 * mercancias peligrosas (scripts/trocearNormativa.py y trocearPeligrosas.py) y
 * tres formas de encontrarlos: un indice de titulos, para que elija el modelo;
 * una busqueda por palabras (BM25), porque hay titulos que no dicen de que
 * tratan («Ambito de aplicacion y efectos»), y el numero ONU de la pregunta.
 */
const { preciosDeEntrada } = require('./preciosDeEntrada');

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
function entradasDe(norma, { nombre, celex, enlace = `${EURLEX}${celex}`, articulos }) {
  const comun = { norma, nombre, enlace };
  return articulos.flatMap(({ articulo, texto, porNumero }) => {
    const entero = [{ ...comun, porNumero, id: `${norma} ${articulo}`, titulo: texto.split('\n')[0].slice(0, MAX_TITULO), texto }];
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
  const indice = normas.map(([norma, { nombre }]) => [
    `== ${norma}: ${nombre}`,
    ...buscables.filter((a) => a.norma === norma).map((a) => `${a.id} · ${a.titulo}`)
  ].join('\n')).join('\n');

  const trozos = buscables.flatMap(({ id, titulo, texto }) => {
    const partes = [];
    for (let i = 0; i < texto.length; i += PASO) {
      const lista = palabras(`${titulo} ${texto.slice(i, i + TROZO)}`);
      const veces = new Map();
      lista.forEach((p) => veces.set(p, (veces.get(p) || 0) + 1));
      partes.push({ id, veces, largo: lista.length, enTitulo: new Set(palabras(titulo)) });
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

/** Fichas de los numeros ONU que nombra la pregunta («UN 1090», «un1950»; no «un 1500 por ciento»). */
const buscarPorNumeroOnu = (pregunta) => [...new Set([...pregunta.matchAll(/\b(?:(?:UN|ONU|Onu|onu)[\s-]*|un)(\d{4})\b/g)].map((m) => m[1]))]
  .flatMap((n) => [`ADR ONU ${n}`, `IMDG ONU ${n}`]).filter((id) => cargar().articulos.has(id));

/**
 * Referencias de los articulos que mas palabras de la pregunta contienen, y
 * delante la del titulo con las palabras menos corrientes: «plagas» y
 * «requisitos» estan en muchos articulos y tapaban el de las «naranjas».
 */
function buscarPorPalabras(pregunta, cuantos) {
  const { trozos, apariciones, media } = cargar();
  const buscadas = [...new Set(palabras(pregunta))].filter((p) => apariciones.has(p));
  const rareza = (p) => Math.log(1 + (trozos.length - apariciones.get(p) + 0.5) / (apariciones.get(p) + 0.5));
  const puntuados = trozos.map(({ id, veces, largo, enTitulo }) => {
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

module.exports = { articulo, indiceDeArticulos, buscarPorPalabras, buscarPorNumeroOnu };
