/**
 * Paises beneficiarios del Sistema de Preferencias Generalizadas (SPG) segun el
 * TARIC: grupos 2005 (EBA), 2020 (regimen general) y 2027 (SPG+).
 *
 * La composicion es la del fichero oficial «Geographical areas composition.xlsx»
 * de la Comision Europea (CIRCABC, «TARIC data»), guardada en
 * src/data/taric/gruposSpg.json con sus fechas; la genera
 * src/scripts/extraerGruposSpg.js. No hay ninguna lista escrita a mano.
 */
const { nombresDeAreas } = require('./controles/textosOficialesEs');

const GRUPOS_SPG = ['2005', '2020', '2027'];

const normalizar = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** «31-12-2026» -> «2026-12-31»; vacio -> null. */
const fechaIso = (v) => {
  const m = /^(\d{2})-(\d{2})-(\d{4})/.exec(String(v || '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

/**
 * @param {string[][]} filas  hoja de «Geographical areas composition.xlsx»
 * @returns {Object<string, Object<string, { desde: string|null, hasta: string|null }[]>>} { grupo: { pais: periodos } }
 */
function leerComposicionSpg(filas) {
  const cabecera = (filas?.[0] || []).map((c) => String(c).trim());
  const k = {
    grupo: cabecera.indexOf('Country group'), idioma: cabecera.indexOf('Language'), pais: cabecera.indexOf('Member country'),
    desde: cabecera.indexOf('Mbship start date'), hasta: cabecera.indexOf('Mbship end date')
  };
  if (Object.values(k).some((i) => i < 0)) throw new Error('El fichero de composición de áreas geográficas no tiene las columnas esperadas');
  const grupos = Object.fromEntries(GRUPOS_SPG.map((g) => [g, {}]));
  for (const fila of filas.slice(1)) {
    const grupo = grupos[String(fila[k.grupo] || '').trim()];
    const pais = String(fila[k.pais] || '').trim();
    if (!grupo || String(fila[k.idioma] || '').trim() !== 'EN' || !/^[A-Z]{2}$/.test(pais)) continue;
    grupo[pais] = [...(grupo[pais] || []), { desde: fechaIso(fila[k.desde]), hasta: fechaIso(fila[k.hasta]) }];
  }
  if (GRUPOS_SPG.some((g) => Object.keys(grupos[g]).length === 0)) throw new Error('Falta la composición de algún grupo del SPG');
  return grupos;
}

const datosSpg = () => require('../../data/taric/gruposSpg.json');

const diaDe = (fecha) => fecha.toISOString().slice(0, 10);
const vigente = (dia) => (p) => (!p.desde || p.desde <= dia) && (!p.hasta || p.hasta >= dia);

/** Grupo del SPG al que pertenece el pais en la fecha, o null. */
function grupoSpgDelPais(pais, fecha = new Date(), datos = datosSpg()) {
  const codigo = String(pais || '').trim().toUpperCase();
  return GRUPOS_SPG.find((g) => (datos.grupos[g][codigo] || []).some(vigente(diaDe(fecha)))) || null;
}

/** Paises que son beneficiarios de un grupo del SPG en la fecha. */
function paisesDelGrupoSpg(grupo, fecha = new Date(), datos = datosSpg()) {
  return Object.entries(datos.grupos[grupo])
    .filter(([, periodos]) => periodos.some(vigente(diaDe(fecha))))
    .map(([pais]) => pais);
}

/**
 * Indica si el area de una medida es un grupo del SPG. El TARIC lo da por numero
 * («2027») y la AEAT con su abreviatura y el nombre oficial en español
 * («SPGL SPG - Régimen general», visto en la sede el 26/12/2026).
 */
function esAreaSpg(area) {
  const [codigo, ...resto] = String(area || '').trim().split(/\s+/);
  if (GRUPOS_SPG.includes(codigo) || /^SPG/.test(codigo)) return true;
  const nombre = normalizar(resto.join(' '));
  return nombre !== '' && GRUPOS_SPG.some((g) => normalizar(nombresDeAreas().areas[g]) === nombre);
}

module.exports = { leerComposicionSpg, grupoSpgDelPais, paisesDelGrupoSpg, esAreaSpg, datosSpg, GRUPOS_SPG };
