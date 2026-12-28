/**
 * Contraste del arancel y el IVA de una partida con el Arancel Integrado de la
 * AEAT (ver arancelIntegrado.js). Funciones puras: reciben el resultado de la
 * consulta y la partida, no llaman a la AEAT.
 *
 * - Arancel general: la medida 103 (derecho de terceros paises).
 * - Preferencias: medidas 1xx distintas de la 103 cuya area geografica es el
 *   origen consultado (p. ej. 142-PREF "VN Vietnam") o un grupo de paises que
 *   lo incluye ("SPGL SPG - Régimen general", "CAMER América Central"). Exigen
 *   prueba de origen, asi que usarlas es una decision de la agente, nunca
 *   automatica.
 * - IVA: la medida IVA.
 */
const { esAreaSpg } = require('../taric/gruposSpg');

// Tipos de medida preferenciales del TARIC (union aduanera y preferencias, con y sin
// contingente): en un grupo de paises, las demas 1xx no son preferencias.
const MEDIDA_PREFERENCIAL = /^(106|14[1-7])/;
// Todos los terceros paises (erga omnes) y los acuerdos sobre mercancias que se reimportan
// (areas 1006 y 1007 del TARIC): no son la preferencia por origen de la mercancia.
const GRUPO_NO_PREFERENCIAL = /^(TODOS|ALLTC|1011|1008|1006|1007)\b|reimportad/i;

/**
 * Grupo de paises por el que la medida da preferencia al origen consultado, o
 * null. La AEAT ya solo devuelve los grupos del pais que se le pregunta (con
 * Kenia: "KE Kenia" y "SPGL SPG - Régimen general"; 26/12/2026), pero un pais
 * puede estar excluido de la medida del grupo («Exclusiones: … (IN)»).
 */
function grupoPreferente(medida, origen) {
  const area = String(medida.areaGeografica || '').trim();
  if (!/^[A-Z]{2}$/.test(origen) || !MEDIDA_PREFERENCIAL.test(medida.codigo)) return null;
  // Dos letras: es otro pais, no un grupo.
  if (!area || /^[A-Z]{2}(\s|$)/.test(area) || GRUPO_NO_PREFERENCIAL.test(area)) return null;
  return String(medida.exclusiones || '').includes(`(${origen})`) ? null : area;
}

/** Preferencias del origen: las del pais y, despues, las de sus grupos (con `grupo` y si es del SPG). */
function preferenciasDe(medidas, origen) {
  const conTipo = (m) => ({ codigo: m.codigo, tipo: porcentaje(m.derecho) });
  // «CA Canadá», pero no «CAMER América Central».
  const delPais = medidas
    .filter((m) => /^1\d\d/.test(m.codigo) && !m.codigo.startsWith('103') && origen && String(m.areaGeografica || '').split(/\s/)[0] === origen)
    .map(conTipo);
  const deGrupos = medidas
    .map((m) => ({ m, grupo: grupoPreferente(m, origen) }))
    .filter(({ grupo }) => grupo)
    .map(({ m, grupo }) => ({ ...conTipo(m), grupo, spg: esAreaSpg(grupo) }));
  return [...delPais, ...deGrupos];
}

// Union aduanera y preferencias sin contingente ni destino especial: las demas
// (143, 145…) dependen de un saldo o de una autorizacion que hay que comprobar.
const esPreferenciaDirecta = (p) => /^(106|142)/.test(p.codigo);

/** "12,000%" -> 12; un derecho que no es un porcentaje (EUR, unidades) -> null. */
function porcentaje(derecho) {
  const m = String(derecho || '').match(/^\s*([\d.,]+)\s*%\s*$/);
  return m ? Number(m[1].replace(/\./g, '').replace(',', '.')) : null;
}

/**
 * Tipos que da la AEAT para el origen consultado.
 * `generalNoPorcentual`: texto del derecho general cuando no es un porcentaje («124,500 EUR/100 KG»).
 * @returns {{ general: number|null, generalNoPorcentual?: string, preferencias: {codigo: string, tipo: number, grupo?: string, spg?: boolean}[], sinPorcentaje?: string[], iva: number|null }}
 */
function tiposAeat(resultado) {
  const medidas = resultado?.medidas || [];
  const area = resultado?.areaGeografica || '';
  const derechoGeneral = medidas.find((m) => m.codigo.startsWith('103'))?.derecho;
  const general = porcentaje(derechoGeneral);
  const todas = preferenciasDe(medidas, area);
  const preferencias = todas.filter((p) => p.tipo !== null);
  // Las que dependen del precio de entrada no traen un porcentaje (tomate de Marruecos, H1-47).
  const sinPorcentaje = [...new Set(todas.filter((p) => p.tipo === null && MEDIDA_PREFERENCIAL.test(p.codigo)).map((p) => p.codigo))];
  const iva = porcentaje(medidas.find((m) => m.tipo === 'iva')?.derecho);
  return { general, ...(derechoGeneral && general === null ? { generalNoPorcentual: derechoGeneral } : {}), preferencias, ...(sinPorcentaje.length > 0 ? { sinPorcentaje } : {}), iva };
}

/**
 * Diferencias entre la partida y la AEAT. Un arancel igual a una preferencia
 * del origen no es diferencia (la agente la eligio con su prueba de origen).
 * @returns {{ campo: 'arancel'|'iva', expediente: number|string, aeat: number|string }[]}
 */
function diferencias(partida, resultado) {
  if (!resultado?.existe) return [];
  const { general, generalNoPorcentual, preferencias, iva } = tiposAeat(resultado);
  const salida = [];
  const arancel = typeof partida?.dutyRate === 'number' ? partida.dutyRate : null;
  // Un derecho por peso no cabe en el porcentaje de la partida: siempre hay que mirarlo.
  if (arancel !== null && generalNoPorcentual && !preferencias.some((p) => p.tipo === arancel)) {
    salida.push({ campo: 'arancel', expediente: arancel, aeat: generalNoPorcentual });
  }
  if (arancel !== null && general !== null && arancel !== general && !preferencias.some((p) => p.tipo === arancel)) {
    salida.push({ campo: 'arancel', expediente: arancel, aeat: general });
  }
  const ivaPartida = typeof partida?.vatRate === 'number' ? partida.vatRate : null;
  if (ivaPartida !== null && iva !== null && ivaPartida !== iva) {
    salida.push({ campo: 'iva', expediente: ivaPartida, aeat: iva });
  }
  return salida;
}

/**
 * Tipos que se guardan en la partida al "usar los datos de la AEAT".
 * @param {object} resultado  - consulta del Arancel Integrado
 * @param {string} [medida]   - codigo de una preferencia del origen; sin el, el general
 * @param {string} [grupo]    - grupo de paises de esa preferencia: un origen puede tener la
 *   del pais y la de un grupo con el mismo codigo de medida (Kenia: 142-PREF 0 % y SPG 6,9 %)
 * @returns {{ dutyRate: number, vatRate: number|null, medidaArancel: string, grupoMedida?: string }}
 * @throws {Error} con `codigo` 'SIN_ARANCEL' o 'PREFERENCIA_NO_VALIDA'
 */
function tiposParaAplicar(resultado, medida, grupo) {
  const { general, generalNoPorcentual, preferencias, iva } = tiposAeat(resultado);
  if (medida) {
    const preferencia = preferencias.find((p) => p.codigo === medida && (!grupo || p.grupo === grupo));
    if (!preferencia) {
      const error = new Error(`La medida ${medida} no es una preferencia de este origen en la AEAT`);
      error.codigo = 'PREFERENCIA_NO_VALIDA';
      throw error;
    }
    return { dutyRate: preferencia.tipo, vatRate: iva, medidaArancel: preferencia.codigo, ...(preferencia.grupo ? { grupoMedida: preferencia.grupo } : {}) };
  }
  if (general === null) {
    const error = new Error(generalNoPorcentual
      ? `El derecho de terceros países de este código es ${generalNoPorcentual}, no un porcentaje: LUCI no puede guardarlo en la partida`
      : 'La AEAT no da un derecho de terceros países en porcentaje para este código');
    error.codigo = 'SIN_ARANCEL';
    throw error;
  }
  const codigoGeneral = (resultado.medidas || []).find((m) => m.codigo.startsWith('103')).codigo;
  return { dutyRate: general, vatRate: iva, medidaArancel: codigoGeneral };
}

module.exports = { esPreferenciaDirecta, porcentaje, tiposAeat, diferencias, tiposParaAplicar };
