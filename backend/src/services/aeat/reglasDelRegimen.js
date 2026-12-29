/**
 * Lo que la AEAT admite y exige con cada regimen del H1, segun sus tablas
 * H1REG371 (casilla 37.1) y H1REG372 (37.2): adicionales compatibles, documentos
 * obligatorios y siglas de las autorizaciones de regimenes especiales.
 * Las tablas se leen con certificado en el servicio SvListaTablasCCI.
 */
const { regimenes: REGIMENES, adicionales: ADICIONALES_AEAT, fuente: FUENTE } = require('../../data/aeat/regimenesH1.json');

/** Filas de la tabla para un regimen de cuatro cifras; vacia si la AEAT no lo admite (error 50317). */
const filasDe = (codigo) => (Object.hasOwn(REGIMENES, codigo) ? REGIMENES[codigo] : []);

/** «D**», «1P*» o «F15» frente a un codigo de tres caracteres. */
const encaja = (patron, codigo) => patron.length === codigo.length && [...patron].every((c, i) => c === '*' || c === codigo[i]);
const encajaAlguno = (patrones, codigo) => patrones.some((p) => encaja(p, codigo));

/** Patrones de los adicionales que admite un regimen, de todas sus filas. */
const adicionalesDe = (codigo) => [...new Set(filasDe(codigo).flatMap((f) => f.adicionales || []))];
const legible = (codigo) => `${codigo.slice(0, 2)}.${codigo.slice(2)}`;

// 7016 y 7017 (autorizacion que se vincula o se ultima): los arma regimenEspecial, que ya dice lo que falta.
const LOS_PONE_LUCI = ['7016', '7017'];

function problemasDeLaFila(fila, { regimen, adicional, documentos }) {
  const problemas = [];
  if (adicional && fila.adicionales && !encajaAlguno(fila.adicionales, adicional)) {
    problemas.push(`un régimen adicional compatible con el ${legible(regimen)}: la AEAT no admite el ${adicional} (admite ${adicionalesDe(regimen).join(', ')})`);
  }
  if (fila.adicionalObligatorio && !encajaAlguno(fila.adicionalObligatorio, adicional || '')) {
    problemas.push(`régimen adicional ${fila.adicionalObligatorio.join(' o ')}: es obligatorio con el ${legible(regimen)}`);
  }
  const ausentes = (fila.documentos || []).filter((d) => !LOS_PONE_LUCI.includes(d) && !documentos.includes(d));
  if (ausentes.length > 0) problemas.push(`documento ${ausentes.join(' y ')} en la casilla 44: lo exige el régimen ${legible(regimen)}`);
  if (fila.unoDeDocumentos && !fila.unoDeDocumentos.some((d) => documentos.includes(d))) {
    problemas.push(`uno de estos documentos en la casilla 44, que exige el régimen ${legible(regimen)}: ${fila.unoDeDocumentos.join(', ')}`);
  }
  return problemas;
}

/**
 * Lo que le falta a una partida para que la AEAT admita su regimen. Si la tabla
 * tiene varias filas para el regimen, vale con cumplir una: se explica la mas cercana.
 *
 * @param {{ regimen: string, adicional?: string, documentos: string[] }} partida
 * @returns {string[]}
 */
function problemasDelRegimen(partida) {
  const filas = filasDe(partida.regimen);
  if (filas.length === 0) return [`un régimen que la AEAT admita: el ${legible(partida.regimen)} no está en su tabla de regímenes`];
  return filas.map((f) => problemasDeLaFila(f, partida)).sort((a, b) => a.length - b.length)[0];
}

/** Sigla de la autorizacion que se vincula (7016) o se ultima (7017) con el regimen, o ''. */
function siglaDe(codigo, sentido) {
  const sigla = filasDe(codigo).map((f) => f[sentido]).find(Boolean);
  if (sigla) return sigla;
  // El 51.54 exige el 7017 sin decir la sigla: el 54 es perfeccionamiento activo de otro Estado miembro.
  return sentido === 'desvincula' && filasDe(codigo).some((f) => (f.documentos || []).includes('7017')) ? 'IPO' : '';
}

// En el perfeccionamiento activo no se paga el IVA pero hay que declararlo (error 2802).
const DECLARA_IVA_SIN_PAGARLO = '51';

/**
 * Si un tributo ('arancel' o 'iva') no se paga ni se garantiza («NN» en las
 * tablas) con ese regimen y ese adicional, y por tanto no se declara.
 */
function sinTributo(tributo, codigo, adicional = '') {
  if (tributo === 'iva' && codigo.startsWith(DECLARA_IVA_SIN_PAGARLO)) return false;
  const filas = filasDe(codigo);
  if (filas.length > 0 && filas.every((f) => f[tributo] === 'NN')) return true;
  return Object.hasOwn(ADICIONALES_AEAT, adicional) && ADICIONALES_AEAT[adicional][tributo] === 'NN';
}

module.exports = { REGIMENES, ADICIONALES_AEAT, FUENTE, filasDe, encajaAlguno, adicionalesDe, problemasDelRegimen, siglaDe, sinTributo };
