/**
 * Estimacion del circuito de un despacho por reglas de riesgo.
 *
 * Es la unica del programa: la usan el monitor de la AEAT y ML Insights. Antes
 * cada pantalla tenia sus propios pesos y daban circuitos distintos para la
 * misma mercancia (HUMO-13 y HUMO-14). Los pesos son orientativos: no salen de
 * un modelo entrenado ni de datos de la AEAT, y NOTA_ESTIMACION lo dice.
 *
 * Solo puntua lo que se sabe: un dato que no se ha pedido no suma riesgo.
 */

const { repartirEnPorcentajes } = require('../../utils/porcentajes');

const NOTA_ESTIMACION = 'Estimación por reglas de riesgo (origen, valor y código). No es un modelo entrenado ni una respuesta de la AEAT.';

const RIESGO_BASE = 20;
const ORIGENES_DE_RIESGO = ['CN', 'HK', 'VN', 'BD', 'PK'];
const VALOR_ELEVADO = 100000;
const VALOR_MEDIO = 50000;
const EUR_POR_KG_SOSPECHOSO = 1;

const empiezaPor = (codigo, capitulos) => capitulos.some((c) => String(codigo || '').startsWith(c));

/** Reglas: puntos que suma (o resta) cada una y como se explica en pantalla. */
const REGLAS = [
  { cumple: (d) => ORIGENES_DE_RIESGO.includes(d.originCountry), puntos: 15, factor: 'País de origen de alto riesgo', impact: 'medium' },
  { cumple: (d) => d.customsValue > VALOR_ELEVADO, puntos: 20, factor: 'Valor aduanero elevado', impact: 'high' },
  { cumple: (d) => d.customsValue > VALOR_MEDIO && d.customsValue <= VALOR_ELEVADO, puntos: 10, factor: 'Valor aduanero superior a 50.000 EUR', impact: 'medium' },
  { cumple: (d) => empiezaPor(d.commodityCode, ['84', '85']), puntos: 5, factor: 'Maquinaria o material eléctrico (capítulos 84 y 85)', impact: 'low' },
  { cumple: (d) => empiezaPor(d.commodityCode, ['61', '62']), puntos: 8, factor: 'Prendas de vestir (capítulos 61 y 62)', impact: 'low' },
  { cumple: (d) => Boolean(d.firstTimeImporter), puntos: 25, factor: 'Importador sin histórico', impact: 'high' },
  { cumple: (d) => d.documentsComplete === false, puntos: 15, factor: 'Documentación incompleta', impact: 'medium' },
  { cumple: (d) => d.weight > 0 && d.customsValue > 0 && d.customsValue / d.weight < EUR_POR_KG_SOSPECHOSO, puntos: 10, factor: 'Valor por kilo muy bajo', impact: 'high' },
  { cumple: (d) => Boolean(d.oea), puntos: -15, factor: 'Operador económico autorizado (OEA)', impact: 'positive' }
];

function calcularRiesgo(datos) {
  const puntos = REGLAS.filter((r) => r.cumple(datos)).reduce((n, r) => n + r.puntos, RIESGO_BASE);
  return Math.max(0, Math.min(100, puntos));
}

function factoresDeRiesgo(datos) {
  return REGLAS.filter((r) => r.cumple(datos)).map(({ factor, impact }) => ({ factor, impact }));
}

/** @returns {{ riskScore, probabilities, predictedChannel, factors }} */
function estimarCircuito(datos) {
  const riskScore = calcularRiesgo(datos);
  const probabilities = repartirEnPorcentajes({
    green: Math.max(0, Math.min(100, 85 - riskScore * 0.8)),
    orange: Math.min(30, riskScore * 0.4),
    red: Math.min(20, riskScore * 0.3),
    yellow: Math.min(15, riskScore * 0.2)
  });
  const [predictedChannel] = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0];
  return { riskScore, probabilities, predictedChannel, factors: factoresDeRiesgo(datos) };
}

module.exports = { estimarCircuito, calcularRiesgo, NOTA_ESTIMACION };
