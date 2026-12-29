/**
 * Lee el derecho de una medida antidumping o antisubvencion tal como lo escribe
 * el TARIC: un porcentaje, un importe por unidad, «NIHIL» o condiciones con
 * certificado («Cond: A cert: D-008 (01):6.600 % ; A (01):24.200 %»). Solo calculo puro.
 */
const APLICA = '01';
const numero = (t) => Number(String(t).replace(/,/g, ''));

// Unidades del TARIC que LUCI sabe calcular, y la clave con que las admite la AEAT.
// «TNE I»: tonelada neta de contenido en biodiesel (comprobado en PRE con TNEI el 29/12/2026).
const UNIDADES = { TNE: 'TNE', KGM: 'KGM', NAR: 'NAR', 'TNE I': 'TNEI' };

/** «6.600 %» | «0.740 EUR KGM» | «NIHIL» -> importe; null si LUCI no sabe liquidarlo. */
function importeDe(texto) {
  const t = String(texto || '').trim();
  if (t === 'NIHIL') return { importe: 0, unidad: null };
  const porcentaje = /^([\d.,]+)\s*%$/.exec(t);
  if (porcentaje) return { importe: numero(porcentaje[1]), unidad: null };
  const especifico = /^([\d.,]+)\s+EUR\s+(.+)$/.exec(t);
  if (especifico && Object.hasOwn(UNIDADES, especifico[2])) return { importe: numero(especifico[1]), unidad: UNIDADES[especifico[2]] };
  return null;
}

/**
 * Ramas del derecho, en el orden del TARIC: { certificado|null, importe, unidad }.
 * `importe` es null si la rama no se sabe liquidar (unidad desconocida); todo es
 * null si las condiciones no son de certificado (precio minimo…).
 */
function leerDerecho(derecho) {
  const texto = String(derecho || '').trim();
  if (!/^Cond:/.test(texto)) {
    const simple = importeDe(texto);
    return simple && [{ certificado: null, ...simple }];
  }
  const ramas = texto.replace(/^Cond:\s*/, '').split(';').map((r) => r.trim()).filter(Boolean).map((rama) => {
    const m = /^[A-Z]\s+(?:cert:\s*([A-Z])-?(\d{3})\s*)?\((\d\d)\):\s*(.*)$/.exec(rama);
    if (!m || m[3] !== APLICA) return null;
    // Un importe que no se entiende solo impide presentar si es esa rama la que se aplica.
    return { certificado: m[1] ? m[1] + m[2] : null, ...(importeDe(m[4]) || { importe: null, unidad: null }) };
  });
  return ramas.length > 0 && ramas.every(Boolean) ? ramas : null;
}

/** Rama que se aplica con los documentos declarados: la primera cuyo certificado este, o la que no pide ninguno. */
const ramaAplicable = (ramas, documentos) => ramas.find((r) => r.certificado && documentos.has(r.certificado)) || ramas.find((r) => !r.certificado) || null;

module.exports = { leerDerecho, ramaAplicable };
