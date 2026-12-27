/**
 * Textos legales para clasificar: notas de seccion y capitulo de la
 * Nomenclatura Combinada y arbol de codigos declarables del catalogo TARIC.
 *
 * Las notas salen del Reglamento (CEE) 2658/87 consolidado de cada ano
 * (data/notasNomenclatura/<ano>.json). La nomenclatura cambia el 1 de enero.
 */
const logger = require('../../config/logger');
const { sinSaltosHtml } = require('../../utils/descripcionTaric');

const NOTAS = { 2026: () => require('../../data/notasNomenclatura/2026.json'), 2027: () => require('../../data/notasNomenclatura/2027.json') };
const ROMANOS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI'];
// Ultimo capitulo de cada seccion.
const FIN_DE_SECCION = [5, 14, 15, 24, 27, 38, 40, 43, 46, 49, 63, 67, 70, 71, 83, 85, 89, 92, 93, 96, 97];
const MAX_NOTA_SECCION = 9000;
const MAX_NOTA_CAPITULO = 14000;
const MAX_ARBOL = 16000;
const MAX_TEXTOS = 130000; // ~40.000 tokens: cabe en un hueco de 65.536 con la respuesta
const MAX_TITULO = 420;
const MAX_TITULO_LISTA = 120;
const VIGENCIA_CATALOGO_MS = 6 * 60 * 60 * 1000;

const limpio = (t) => sinSaltosHtml(String(t || '')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const recortar = (t, max) => (t.length > max ? `${t.slice(0, max)}\n(…)` : t);
const seccionDe = (capitulo) => ROMANOS[FIN_DE_SECCION.findIndex((fin) => Number(capitulo) <= fin)];

function notasVigentes(hoy = new Date()) {
  const anio = hoy.getFullYear();
  if (NOTAS[anio]) return NOTAS[anio]().notas;
  const ultimo = Math.max(...Object.keys(NOTAS).map(Number));
  logger.warn(`Clasificacion: faltan las notas de la nomenclatura de ${anio}; se usan las de ${ultimo}`);
  return NOTAS[ultimo]().notas;
}

/** @param {{ code: string, legalDescription?: string, description?: object }[]} filas hojas activas ordenadas por codigo */
function construirCatalogo(filas) {
  const partidas = new Map();
  for (const f of filas) {
    const niveles = limpio(f.legalDescription).split(' > ');
    const hoja = { code: f.code, niveles, texto: limpio(f.description?.es) };
    const partida = f.code.slice(0, 4);
    if (!partidas.has(partida)) partidas.set(partida, []);
    partidas.get(partida).push(hoja);
  }
  return { partidas, codigos: new Set(filas.map((f) => f.code)) };
}

let guardado = null;
/** Catalogo en memoria (unas 17.000 hojas); se relee cada seis horas. */
async function catalogoVigente(ahora = Date.now()) {
  if (guardado && ahora - guardado.leido < VIGENCIA_CATALOGO_MS) return guardado.catalogo;
  const TaricCode = require('../../models/TaricCode');
  const filas = await TaricCode.find({ isLeaf: true, isActive: true }, { code: 1, legalDescription: 1, 'description.es': 1 }).sort({ code: 1 }).lean();
  if (filas.length === 0) throw new Error('el catalogo TARIC esta vacio');
  guardado = { leido: ahora, catalogo: construirCatalogo(filas) };
  return guardado.catalogo;
}

const tituloPartida = (catalogo, partida) => {
  const hoja = catalogo.partidas.get(partida)?.[0];
  return hoja ? hoja.niveles.slice(0, 2).join(' > ').slice(0, MAX_TITULO) : null;
};

/** Todas las partidas en una linea cada una. */
const listaDePartidas = (catalogo) => [...catalogo.partidas].map(([partida, [hoja]]) => {
  const titulo = hoja.niveles[1] || hoja.texto;
  return `${partida} ${titulo.length > MAX_TITULO_LISTA ? `${titulo.slice(0, MAX_TITULO_LISTA)}…` : titulo}`;
}).join('\n');

/** Codigos de una partida, sin repetir los niveles comunes. */
function arbolDe(catalogo, partida) {
  let previo = [];
  const lineas = [];
  for (const { code, niveles: ruta, texto } of catalogo.partidas.get(partida)) {
    const niveles = ruta.slice(2);
    let comunes = 0;
    while (comunes < niveles.length - 1 && niveles[comunes] === previo[comunes]) comunes += 1;
    for (let j = comunes; j < niveles.length - 1; j += 1) lineas.push('  '.repeat(j + 1) + niveles[j]);
    lineas.push(`${'  '.repeat(Math.max(1, niveles.length))}[${code}] ${niveles[niveles.length - 1] || texto}`);
    previo = niveles;
  }
  return `PARTIDA ${partida}: ${tituloPartida(catalogo, partida)}\n${lineas.join('\n')}`;
}

/** Notas legales y codigos de las partidas en estudio. */
function textosLegales(catalogo, partidas, notas = notasVigentes()) {
  const montar = (elegidas) => {
    const capitulos = [...new Set(elegidas.map((p) => p.slice(0, 2)))];
    const secciones = [...new Set(capitulos.map(seccionDe))];
    const nota = (clave, rotulo, max) => (notas[clave] ? `NOTAS ${rotulo}\n${recortar(notas[clave], max)}` : null);
    return [
      ...secciones.map((s) => nota(`SECCIÓN ${s}`, `DE LA SECCION ${s}`, MAX_NOTA_SECCION)),
      ...capitulos.map((c) => nota(`CAPÍTULO ${Number(c)}`, `DEL CAPITULO ${c}`, MAX_NOTA_CAPITULO)),
      ...elegidas.map((p) => recortar(arbolDe(catalogo, p), MAX_ARBOL))
    ].filter(Boolean).join('\n\n');
  };
  const completo = montar(partidas);
  return completo.length <= MAX_TEXTOS ? completo : montar(partidas.slice(0, 4)).slice(0, MAX_TEXTOS);
}

module.exports = { notasVigentes, construirCatalogo, catalogoVigente, listaDePartidas, textosLegales, seccionDe };
