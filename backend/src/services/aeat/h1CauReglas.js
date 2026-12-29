/**
 * Comprobaciones del H1 CAU que se hacen antes de enviarlo: lo que la AEAT
 * rechazaria, o liquidaria mal, y LUCI puede decir con antelacion.
 *
 * Fuentes (consultadas el 26/12/2026):
 * - [IC] AEAT, «Informacion complementaria H1» v3.26, de 14/09/2026:
 *   https://sede.agenciatributaria.gob.es/static_files/Sede/Tema/Aduanas/adu_electronica/info/guias_tecnicas/InfCAUGENERAL.pdf
 * - [UE] Reglamento de Ejecucion (UE) 2015/2447, anexo B, D.E. 14 11 000 000
 *   (texto del Reglamento (UE) 2021/235): https://www.boe.es/doue/2021/063/L00386-00531.pdf
 * - [CAU] Reglamento (UE) 952/2013, articulo 170, apartados 2 y 3:
 *   https://eur-lex.europa.eu/legal-content/ES/TXT/?uri=CELEX:02013R0952-20221212
 */
const { regimenDelExpediente } = require('../../config/regimenesH1');
const { avisoRpet } = require('../paraduanero/rpetContactoAlimentario');
const { grupoSpgDelPais, esAreaSpg, datosSpg } = require('../taric/gruposSpg');

const DOCUMENTO_TRANSPORTE = { BL: 'N705', AWB: 'N740', CMR: 'N730', CIM: 'N720' };
const DOCUMENTO_DEL_MODO = { sea: 'BL', maritime: 'BL', air: 'AWB', road: 'CMR', rail: 'CIM' };
// Territorio aduanero de la Union: los 27 Estados miembros y Monaco (art. 4 CAU).
const TERRITORIO_ADUANERO_UE = new Set(['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE',
  'IT', 'LT', 'LU', 'LV', 'MC', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK']);
const PAISES_UNION_ADUANERA = ['AD', 'SM', 'TR']; // [IC] separata 13, tabla H1REG372
const REGIMENES_CON_F16 = ['07', '40', '44'];
const DOCUMENTOS_DESTINO_FINAL = ['1503', '1501', '1502']; // [IC] separatas 4 y 15 (via nacional; 1501 y 1502, solo Canarias)
const MAXIMO_DESCRIPCION = 512; // FreeTextContentType del XSD de la AEAT

// Preferencia (D.E. 14 11): primera cifra y las dos siguientes [UE], con las
// reducciones que el H1 mantiene ([IC] separata 15: las antiguas 15 y 18 pasan a
// 10; 23, 25 y 28 a 20; 40 y 50 a 00). La preferencia 0 y la 5 no se declaran.
const REGIMEN_ARANCELARIO = {
  1: 'Régimen arancelario erga omnes', 2: 'Sistema de preferencias generalizadas (SPG)',
  3: 'Otras preferencias arancelarias (acuerdos)', 4: 'Unión aduanera'
};
const REDUCCION = { '00': '', 10: ' · suspensión arancelaria', 19: ' · suspensión con certificado de aptitud (EASA 1)', 20: ' · contingente arancelario' };
const PREFERENCIAS_H1 = Object.freeze(Object.fromEntries(Object.entries(REGIMEN_ARANCELARIO).flatMap(([cifra, texto]) => (
  ['00', '10', ...(cifra === '1' ? ['19'] : []), '20'].map((r) => [`${cifra}${r}`, `${texto}${REDUCCION[r]}`])
))));

const mayusculas = (v) => String(v || '').trim().toUpperCase();
const tiposC44 = (good) => (good.documentosC44 || []).map((d) => d.tipo);

/** Tipo del documento de transporte: solo el del expediente (leido del documento o elegido por la agente). */
const tipoDocumentoTransporte = (expedition) => DOCUMENTO_TRANSPORTE[mayusculas(expedition.transport?.documentType)] || null;

/** Tipo que suele llevar el modo de transporte (BL, AWB, CMR, CIM): se propone, no se declara hasta que se confirme. */
const documentoPropuestoPorElModo = (expedition) => DOCUMENTO_DEL_MODO[String(expedition.transportMode || '').toLowerCase()] || null;

/** Tipo y numero del documento de transporte; lo que falte se dice por separado. */
function documentoDeTransporte(expedition, faltan) {
  const tipo = tipoDocumentoTransporte(expedition);
  const referencia = String(expedition.transport?.documentNumber || '').trim();
  if (tipo && referencia) return { tipo, referencia };
  if (!tipo && !referencia) faltan.push('documento de transporte (tipo y número)');
  else if (!referencia) faltan.push('número del documento de transporte');
  else {
    const propuesto = documentoPropuestoPorElModo(expedition);
    faltan.push(`tipo del documento de transporte${propuesto ? `: por el modo de transporte parece ${propuesto} (${DOCUMENTO_TRANSPORTE[propuesto]})` : ''}; confírmalo en «Datos para presentar el H1»`);
  }
  return null;
}

/** Derecho aplicado a la partida desde el Arancel Integrado: 'preferencia', 'union' (aduanera), 'general' o null. */
function clasePorMedida(good) {
  const { medidaArancel, dutyRate } = good.aeatTariff || {};
  if (!medidaArancel || dutyRate !== good.dutyRate) return null;
  if (/^14[2356]/.test(medidaArancel)) return 'preferencia';
  if (/^(106|147)/.test(medidaArancel)) return 'union';
  return /^103/.test(medidaArancel) ? 'general' : null;
}

/**
 * La primera cifra 2 es solo del SPG [UE]: exige un origen beneficiario (grupos
 * 2005, 2020 y 2027 del TARIC) y, si se aplico una medida de la AEAT, que sea la
 * del SPG. Al reves, una medida del SPG no se declara con un 3 (acuerdos).
 */
function comprobarSpg(elegida, clase, good, n, faltan) {
  const esMedidaSpg = clase === 'preferencia' && esAreaSpg(good.aeatTariff.grupoMedida);
  if (elegida.startsWith('3') && esMedidaSpg) {
    faltan.push(`código de preferencia de la partida ${n}: lleva el tipo del SPG (medida ${good.aeatTariff.medidaArancel}) y la preferencia declarada es ${elegida}, de un acuerdo; debe empezar por 2`);
  }
  if (!elegida.startsWith('2') || esMedidaSpg) return;
  const origen = mayusculas(good.originCountry);
  if (origen && !grupoSpgDelPais(origen)) {
    faltan.push(`código de preferencia de la partida ${n}: ${elegida} es del Sistema de Preferencias Generalizadas (SPG) y el origen ${origen} no es país beneficiario según el TARIC (${datosSpg().fuente.mes}); si la prueba de origen es de un acuerdo, usa un código que empiece por 3`);
  } else if (clase === 'preferencia') {
    faltan.push(`código de preferencia de la partida ${n}: ${elegida} es del SPG, pero el tipo aplicado (medida ${good.aeatTariff.medidaArancel}) es el de un acuerdo con ${origen || 'el país de origen'}; usa un código que empiece por 3 o aplica la preferencia del SPG`);
  }
}

/**
 * Preferencia (D.E. 14 11) de la partida. La primera cifra dice el regimen: 1
 * erga omnes, 2 SPG, 3 otras preferencias, 4 union aduanera [UE]. Un tipo
 * preferencial con «100» es una declaracion contradictoria: LUCI no adivina
 * el codigo, lo pide.
 */
function preferenciaDeLaPartida(declaration, good, n, faltan) {
  const elegida = String(declaration?.preference || '100');
  const clase = clasePorMedida(good);
  // En un envio mixto, la partida que va por el arancel general no lleva la preferencia de las demas.
  if (clase === 'general' && /^[234]/.test(elegida)) return '100';
  if (clase === 'preferencia' && !/^[23]/.test(elegida)) {
    faltan.push(`código de preferencia de la partida ${n}: lleva el tipo preferencial de la medida ${good.aeatTariff.medidaArancel} y la preferencia declarada es ${elegida}; indica la que ampara la prueba de origen (2xx SPG, 3xx acuerdo) o vuelve al arancel general`);
  }
  if (clase === 'union' && !/^4/.test(elegida)) {
    faltan.push(`código de preferencia de la partida ${n}: lleva el tipo de la unión aduanera (medida ${good.aeatTariff.medidaArancel}) y la preferencia declarada es ${elegida}; debe empezar por 4`);
  }
  comprobarSpg(elegida, clase, good, n, faltan);
  return elegida;
}

/** Tipo del arancel: sin el no hay liquidacion. Un 0 % solo vale si alguien lo ha puesto. */
function tipoArancelDe(good, n, faltan) {
  if (typeof good.dutyRate === 'number') return good.dutyRate;
  faltan.push(`tipo de arancel de la partida ${n}: no está calculado; consulta el Arancel Integrado de la AEAT y aplica el tipo que corresponda (los derechos que no son un porcentaje, como EUR/100 kg, LUCI aún no los liquida)`);
  return 0;
}

/** F15 y F16: tipo de declaracion, preferencia, pais y regimen que exige la AEAT ([IC] separata 13, pags. 69 y 70). */
function comprobarComercioEspecial(expedition, paisExpedicion, faltan) {
  const decl = expedition.declaration || {};
  const adicional = mayusculas(decl.additionalProcedure);
  if (adicional === 'F15') {
    faltan.push('declaración de tipo CO: el régimen adicional F15 (territorios fiscales especiales) solo se admite en ese tipo, con expedición desde un Estado miembro; LUCI presenta declaraciones de tipo IM, quita el F15 o presenta este H1 fuera de LUCI');
  }
  if (adicional !== 'F16') return;
  const solicitado = regimenDelExpediente(decl).slice(0, 2);
  if (!REGIMENES_CON_F16.includes(solicitado)) faltan.push(`régimen compatible con el adicional F16 (07, 40 o 44): el declarado es ${solicitado}`);
  if (!/^4/.test(String(decl.preference || '100'))) faltan.push('código de preferencia que empiece por 4: lo exige el régimen adicional F16 (unión aduanera)');
  if (!PAISES_UNION_ADUANERA.includes(paisExpedicion)) {
    faltan.push(`país de expedición de la unión aduanera (Andorra, San Marino o Turquía) para el régimen adicional F16: el del expediente es ${paisExpedicion || 'desconocido'}`);
  }
}

/**
 * El declarante debe estar establecido en el territorio aduanero de la Union
 * (art. 170.2 CAU). En la representacion directa el declarante es el
 * importador. La importacion temporal (53) esta exceptuada (art. 170.3).
 */
function comprobarDeclaranteEstablecido(expedition, forma, faltan) {
  const pais = mayusculas(expedition.client?.address?.country);
  if (forma !== '2' || !pais || TERRITORIO_ADUANERO_UE.has(pais)) return;
  if (regimenDelExpediente(expedition.declaration).startsWith('53')) return;
  faltan.push(`declarante establecido en la Unión: con representación directa el declarante es el importador, que está en ${pais} (artículo 170.2 del Código Aduanero de la Unión); usa la representación indirecta`);
}

/** Destino final (44): autorizacion obligatoria ([IC] separatas 4 y 15). */
function comprobarDestinoFinal(declaration, good, n, faltan, autorizacion = null) {
  if (!regimenDelExpediente(declaration).startsWith('44')) return;
  if (autorizacion || tiposC44(good).some((t) => DOCUMENTOS_DESTINO_FINAL.includes(t))) return;
  faltan.push(`autorización de destino final de la partida ${n}: indica su número en los datos del régimen o, si es la nacional por medida TARIC, declara el documento 1503 (en Canarias, también 1501 o 1502) en la casilla 44`);
}

function comprobarDescripcion(descripcion, n, faltan) {
  if (descripcion && descripcion.length > MAXIMO_DESCRIPCION) {
    faltan.push(`descripción de la partida ${n} de ${MAXIMO_DESCRIPCION} caracteres como máximo (tiene ${descripcion.length})`);
  }
}

const DOCUMENTOS_DE_TRANSPORTE_SUBIDOS = ['bill_of_lading', 'air_waybill', 'cmr'];
const soloLetrasYCifras = (v) => mayusculas(v).replace(/[^A-Z0-9]/g, '');

/** Aviso si el numero del documento de transporte no es ninguno de los leidos en los adjuntos (principal o hijo). */
function avisoNumeroDeTransporte(expedition) {
  const declarado = String(expedition.transport?.documentNumber || '').trim();
  const leidos = (expedition.documents || [])
    .filter((d) => DOCUMENTOS_DE_TRANSPORTE_SUBIDOS.includes(d.type) && d.extractedData?.legible !== false)
    .flatMap((d) => [d.extractedData?.transporte?.numeroDocumento, d.extractedData?.transporte?.documentoHijo])
    .filter((v) => soloLetrasYCifras(v));
  if (!declarado || leidos.length === 0 || leidos.some((v) => soloLetrasYCifras(v) === soloLetrasYCifras(declarado))) return null;
  return {
    codigo: 'DOCUMENTO_DE_TRANSPORTE_DISTINTO',
    texto: `El número del documento de transporte del expediente (${declarado}) no coincide con el leído en el documento adjunto (${[...new Set(leidos)].join(', ')}): compruébalo antes de presentar.`
  };
}

const partidasQue = (expedition, condicion) => (expedition.goods || []).map((g, i) => (condicion(g) ? i + 1 : null)).filter(Boolean).join(', ');

/**
 * Avisos de la preferencia pedida: el codigo dice contingente (x20) y la medida
 * aplicada no lo es, o al reves (medidas 143, 146 y 147 del TARIC); o el tipo no
 * sale de una medida de la AEAT y LUCI no puede saber si la preferencia existe.
 */
function avisosDeLaPreferencia(expedition) {
  const preferencia = String(expedition.declaration?.preference || '');
  if (!/^[234]/.test(preferencia)) return [];
  const pideContingente = preferencia.endsWith('20');
  const conMedida = (g) => ['preferencia', 'union'].includes(clasePorMedida(g));
  const incoherentes = partidasQue(expedition, (g) => conMedida(g) && /^14[367]/.test(g.aeatTariff.medidaArancel) !== pideContingente);
  const sinContrastar = partidasQue(expedition, (g) => clasePorMedida(g) === null && !g.contingente?.numeroOrden);
  return [
    incoherentes && {
      codigo: 'CONTINGENTE_INCOHERENTE',
      texto: pideContingente
        ? `La preferencia ${preferencia} es la de un contingente arancelario y la medida de la AEAT aplicada en la partida ${incoherentes} no lo es: comprueba el código.`
        : `La medida de la AEAT aplicada en la partida ${incoherentes} es un contingente arancelario y la preferencia ${preferencia} no: comprueba el código (los de contingente acaban en 20).`
    },
    sinContrastar && {
      codigo: 'PREFERENCIA_SIN_CONTRASTAR',
      texto: `Se pide la preferencia ${preferencia} y el arancel de la partida ${sinContrastar} no se ha tomado de una medida preferencial de la AEAT: LUCI no puede asegurar que exista para ese código y origen. Compruébalo en el Arancel Integrado y aplícala desde la partida.`
    }
  ].filter(Boolean);
}

/** Avisos que no impiden presentar el H1. */
function avisosDelH1(expedition) {
  const avisos = [avisoNumeroDeTransporte(expedition), ...avisosDeLaPreferencia(expedition), avisoRpet(expedition)].filter(Boolean);
  if (!String(expedition.transport?.vehicleId || '').trim()) {
    avisos.push({ codigo: 'SIN_MEDIO_DE_TRANSPORTE', texto: 'El expediente no dice el buque, vuelo, tren o matrícula en que llegó la mercancía. El mensaje a la AEAT no lo lleva, pero conviene completarlo en Transporte.' });
  }
  const conPreferencia = /^[234]/.test(String(expedition.declaration?.preference || ''));
  const sinPrueba = (expedition.goods || [])
    .map((g, i) => ({ n: i + 1, g }))
    .filter(({ g }) => clasePorMedida(g) !== 'general' && !(g.documentosC44 || []).some((d) => d.tipo !== 'N380' && !/^Y/.test(d.tipo)));
  if (conPreferencia && sinPrueba.length > 0) {
    avisos.push({ codigo: 'SIN_PRUEBA_DE_ORIGEN', texto: `Se pide la preferencia ${expedition.declaration.preference} y no hay prueba de origen en la casilla 44 de la partida ${sinPrueba.map((p) => p.n).join(', ')}.` });
  }
  return avisos;
}

module.exports = {
  PREFERENCIAS_H1,
  DOCUMENTO_TRANSPORTE, tipoDocumentoTransporte, documentoPropuestoPorElModo, documentoDeTransporte, preferenciaDeLaPartida, tipoArancelDe, comprobarComercioEspecial, comprobarDeclaranteEstablecido,
  comprobarDestinoFinal, comprobarDescripcion, avisosDelH1, TERRITORIO_ADUANERO_UE
};
