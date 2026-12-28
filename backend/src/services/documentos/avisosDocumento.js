/**
 * Avisos que salen de contrastar lo leido con la norma, sin preguntar a la IA.
 *
 * UAT H1-46: LUCI leia un certificado fitosanitario de naranjas de Sudafrica
 * con la formula general y no avisaba de que faltaba la declaracion adicional.
 */

const MAX_DECLARACION = 4000;
const MAX_NUMEROS_ONU = 20;

const sinTildes = (valor) => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Citricos del anexo VII del Reglamento de Ejecucion (UE) 2019/2072, puntos 58 a 60.
const CITRICOS = /\b(citrus|citric[oa]s?|naranjas?|mandarinas?|clementinas?|limon(es)?|limas?|pomelos?|toronjas?|oranges?|mandarins?|tangerines?|lemons?|limes?|grapefruits?)\b/;
// El anexo VII es de frutos: un zumo, una esencia o una planta van por otros puntos.
const NO_ES_FRUTO_FRESCO = /\b(zumos?|jugos?|juices?|aceites?|oils?|esencias?|mermeladas?|conservas?|congelad[oa]s?|frozen|plantas?|plants?|semillas?|seeds?)\b/;
// El punto 60 no alcanza a la naranja amarga ni a la lima de Tahiti.
const SIN_MANCHA_NEGRA = /\b(aurantium|latifolia|naranjas? amargas?|limas? (de )?(tahiti|persas?)|persian limes?|tahiti limes?)\b/;
const PLAGAS_CITRICOS = [
  { punto: 58, nombre: 'cancro de los cítricos (Xanthomonas citri)', mencion: /xanthomonas|cancro|citrus canker/, numero: /\b58\b/ },
  { punto: 59, nombre: 'Pseudocercospora angolensis', mencion: /angolensis/, numero: /\b59\b/ },
  { punto: 60, nombre: 'mancha negra (Phyllosticta citricarpa)', mencion: /citricarpa|mancha negra|black spot/, numero: /\b60\b/ }
];
// «Complies with points 58, 59 and 60 of Annex VII» tambien vale.
const CITA_PUNTOS = /\b(points?|puntos?|annex|anexo)\b/;
// Estos paises no son «terceros paises» para el anexo VII.
const UE_Y_SUIZA = [
  'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE',
  'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'
];

/** Numeros ONU escritos en el documento: «UN 1090», «UN1090», «1090». */
function numerosOnu(valor) {
  const leidos = (Array.isArray(valor) ? valor : [])
    .map((v) => /^(?:(?:UN|ONU)[\s-]*(?:N[.ºo°]*\s*)?)?(\d{4})$/i.exec(String(v ?? '').trim()))
    .filter(Boolean)
    .map(([, numero]) => numero);
  return [...new Set(leidos)].slice(0, MAX_NUMEROS_ONU);
}

/** Texto de la declaracion adicional; no se recorta como los demas: puede ser largo. */
function declaracionAdicional(valor) {
  if (typeof valor !== 'string') return null;
  const limpio = valor.trim().slice(0, MAX_DECLARACION);
  return limpio === '' || /^(null|none|ninguna|n\/a|-)$/i.test(limpio) ? null : limpio;
}

/**
 * Aviso si un fitosanitario de citricos de un tercer pais no menciona en su
 * declaracion adicional las plagas del anexo VII.
 *
 * @param {{ tipo: string, declaracion: string|null, partidas: Array<{ descripcion: string, paisOrigen: string }>, paisExportador: string|null }} lectura
 * @returns {string[]} notas para el agente (vacio si no hay nada que avisar)
 */
function notasFitosanitario({ tipo, declaracion, partidas, paisExportador }) {
  if (tipo !== 'phytosanitary_certificate') return [];
  const citricos = partidas.filter((p) => {
    const descripcion = sinTildes(p.descripcion);
    const origen = p.paisOrigen || paisExportador;
    return CITRICOS.test(descripcion) && !NO_ES_FRUTO_FRESCO.test(descripcion) && origen && !UE_Y_SUIZA.includes(origen);
  });
  if (citricos.length === 0) return [];

  const declarado = sinTildes(declaracion);
  const conManchaNegra = citricos.some((p) => !SIN_MANCHA_NEGRA.test(sinTildes(p.descripcion)));
  const mencionada = (p) => p.mencion.test(declarado) || (CITA_PUNTOS.test(declarado) && p.numero.test(declarado));
  const faltan = PLAGAS_CITRICOS.filter((p) => (p.punto !== 60 || conManchaNegra) && !mencionada(p));
  if (faltan.length === 0) return [];
  const motivo = declaracion ? 'La declaración adicional no menciona' : 'No se ha leído ninguna declaración adicional sobre';
  return [
    `${motivo}: ${faltan.map((p) => p.nombre).join('; ')}. La fórmula general no basta para los cítricos de terceros países ` +
    `(Reglamento 2019/2072, anexo VII, puntos ${faltan.map((p) => p.punto).join(', ')}): compruébalo en el certificado y, si falta, ` +
    'pide uno corregido antes del embarque, salvo que el país esté reconocido como libre de la plaga.'
  ];
}

module.exports = { numerosOnu, declaracionAdicional, notasFitosanitario };
