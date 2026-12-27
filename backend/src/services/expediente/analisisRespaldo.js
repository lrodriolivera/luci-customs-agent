/**
 * Analisis de IA del expediente con el modelo de respaldo (Qwen 4 en local).
 * De memoria inventa normas y no tiene datos para predecir el canal: ninguna
 * de las dos cosas se le pide ni se enseña.
 */
const { preguntar } = require('../modeloLocal');

const MODELO = 'Qwen 4 (respaldo)';
const OPCIONES = { razonamiento: 1500, maxTokens: 6000, json: true };
const REGLAS = `Eres revisor de expedientes aduaneros en España. Respondes en español y solo con el JSON pedido.
- Usa solo los datos del expediente. Un dato que ya consta no falta: compruebalo antes de decirlo.
- No cites normas, articulos ni plazos.
- En una exportacion no se piden datos de la aduana de entrada del pais de destino ni documentos de importacion.
- Los documentos ya subidos no faltan. Los certificados que dependan del producto o del destino son recomendados, no obligatorios.
- Un dato opcional sin rellenar no es un problema grave: como mucho, INFO.
- La declaracion de exportacion o importacion la genera LUCI: no la pidas como documento.
- Señala solo problemas reales, de mas a menos grave. Si no hay, deja las listas vacias.`;

/** @returns {Promise<{ content: string, tokensUsed: number }>} con la forma de callClaude */
async function analizarConRespaldo(modelo, prompt) {
  return { content: await preguntar(modelo, REGLAS, prompt, OPCIONES), tokensUsed: 0 };
}

const lista = (valor) => (Array.isArray(valor) ? valor : []);
const sinNorma = ({ regulation, ...documento }) => documento;

/**
 * Quita del analisis lo que el modelo de respaldo no puede saber y lo que
 * contradice al expediente. No modifica el analisis recibido.
 */
function depurarAnalisis(analisis, expedition) {
  const { channelPrediction, estimatedProcessingTime, ...resto } = analisis;
  const subidos = new Set(lista(expedition.documents).map((d) => d.type));
  const pendientes = (documentos) => lista(documentos)
    .filter((d) => d && typeof d === 'object' && !subidos.has(d.documentType)).map(sinNorma);
  const incoherencias = lista(resto.inconsistencies).filter((i) => i && (i.description || i.message));
  return {
    ...resto,
    ...(resto.missingRequired || resto.recommended
      ? { missingRequired: pendientes(resto.missingRequired), recommended: pendientes(resto.recommended) } : {}),
    ...(resto.inconsistencies ? {
      inconsistencies: incoherencias,
      hasInconsistencies: resto.analysisFailed ? null : incoherencias.length > 0,
      totalIssues: resto.analysisFailed ? null : incoherencias.length,
      criticalIssues: resto.analysisFailed ? null : incoherencias.filter((i) => i.severity === 'CRITICAL').length
    } : {}),
    model: MODELO,
    respaldoLocal: true
  };
}

module.exports = { analizarConRespaldo, depurarAnalisis };
