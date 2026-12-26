/**
 * Limpieza de los textos de la IA al clasificar, antes de ensenarlos
 * (UAT por IA, 26/Dic/2026):
 *  - comentaban la lista interna de codigos candidatos, que la agente no ve;
 *  - pedian certificado fitosanitario para frutos exentos (pina), en contra de
 *    lo que dice el panel de controles.
 */
const { empiezaPor } = require('../paraduanero/codigos');
const { FRUTOS_EXENTOS } = require('../paraduanero/reglasImportacion');

// «La lista» a secas es la interna; con apellido (REACH, doble uso, CITES...) es una
// lista oficial y el aviso hace falta.
const LISTA_INTERNA = new RegExp([
  'lista\\s+(?:orientativa|facilitada|suministrada|proporcionada|recibida|de\\s+(?:c[oó]digos|candidatos))',
  'cat[aá]logo\\s+(?:orientativo|facilitado|suministrado|proporcionado)',
  'c[oó]digos?\\s+(?:\\d+\\s+)?de\\s+la\\s+lista(?!\\s+de)', 'c[oó]digos?\\s+candidatos?', '\\b(?:los|las|el|ning[uú]n|otros?)\\s+candidatos?\\b', 'ninguno\\s+de\\s+los\\s+candidatos',
  '(?:fuera|est[aá]n?|figura(?:n|ba|ban)?|aparecen?|proceden?|incluid[oa]s?)\\s+(?:de|en)\\s+(?:la|esa|esta)\\s+lista(?=\\s*(?:[.,;:)]|$))',
  'confirmar\\s+con\\s+la\\s+lista'
].join('|'), 'i');
const FITOSANITARIO = /fitosanitari/i;

// Fin de frase: punto seguido de espacio y mayuscula, para no partir «9405.41» ni «p. ej.».
const enFrases = (texto) => String(texto).split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡«"])/);
const sinFrases = (texto, patron) => enFrases(texto).filter((f) => !patron.test(f)).join(' ').trim();

/** Razonamiento sin las frases que comentan la lista interna. */
const limpiarRazonamiento = (texto) => (typeof texto === 'string' ? sinFrases(texto, LISTA_INTERNA) : texto);

/**
 * Avisos sin las menciones a la lista interna. Si el aviso empieza por ella,
 * todo el trata de por que no valen esos codigos y se quita entero; si solo la
 * cita de pasada, se quita esa frase y se conserva el resto.
 */
const quitarListaInterna = (avisos) => avisos
  .map((a) => (LISTA_INTERNA.test(enFrases(a)[0]) ? '' : sinFrases(a, LISTA_INTERNA)))
  .filter(Boolean);

/**
 * Avisos para la agente.
 * @param {string[]} avisos
 * @param {{ codigo?: string, exportacion?: boolean }} [contexto] codigo principal propuesto
 */
function limpiarAvisos(avisos, { codigo, exportacion = false } = {}) {
  const visibles = quitarListaInterna(avisos);
  // Reglamento de Ejecucion (UE) 2019/2072, anexo XI, parte C: exentos en la
  // entrada en la Union. En una exportacion manda el pais de destino.
  const exento = !exportacion && empiezaPor(codigo, FRUTOS_EXENTOS);
  return exento ? visibles.map((a) => sinFrases(a, FITOSANITARIO)).filter(Boolean) : visibles;
}

module.exports = { limpiarAvisos, limpiarRazonamiento };
