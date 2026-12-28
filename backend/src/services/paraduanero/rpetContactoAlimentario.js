/**
 * PET reciclado (rPET) para contacto con alimentos: desde el 18/11/2026 el
 * despacho a libre practica pide una declaracion de conformidad.
 *
 * Fuente: Reglamento (UE) 2026/2376, que modifica el Reglamento (UE) 2022/1616
 * (articulo 5 bis y anexo I, cuadro 6): http://data.europa.eu/eli/reg/2026/2376/oj
 *
 * Es un aviso, no un bloqueo: los codigos del cuadro 6 llevan «ex» y solo la
 * agente sabe si la mercancia es rPET destinado al contacto con alimentos.
 */
const { regimenDelExpediente } = require('../../config/regimenesH1');

const DESDE = new Date('2026-11-17T23:00:00Z'); // 18/11/2026 a las 0:00 en la Peninsula
// Transitorio (art. 2) para lo que cumple la version anterior del Reglamento 2022/1616.
const TRANSITORIOS = [
  { letras: /[AB]/, hasta: new Date('2027-02-18T23:00:00Z'), texto: 'hasta el 18/2/2027 valen las declaraciones A o B aunque no cumplan las normas nuevas' },
  { letras: /[CP]/, hasta: new Date('2027-05-18T22:00:00Z'), texto: 'hasta el 18/5/2027 puede ir sin declaración C o P' }
];
const LIBRE_PRACTICA = new Set(['01', '07', '40', '42', '43', '44', '45', '46', '48', '61', '63', '68']);

/** Codigos NC del cuadro 6 y la declaracion que piden (anexo III). */
const DECLARACION_POR_CODIGO = Object.freeze({
  39076100: 'P, A o B', 39076900: 'P, A o B', 39159020: 'P',
  39191080: 'C', 39199080: 'C', 39206219: 'C', 39206290: 'C',
  39231090: 'C', 39233010: 'C', 39233090: 'C', 392390: 'C', 39241000: 'C', 39249000: 'C'
});

/** Declaracion de conformidad que pide el codigo TARIC, o null. */
function declaracionRpet(taricCode) {
  const codigo = String(taricCode || '').replace(/\D/g, '');
  const clave = Object.keys(DECLARACION_POR_CODIGO).find((c) => codigo.startsWith(c));
  return clave ? DECLARACION_POR_CODIGO[clave] : null;
}

function avisoRpet(expedition, fecha = new Date()) {
  if (fecha < DESDE || !LIBRE_PRACTICA.has(regimenDelExpediente(expedition.declaration).slice(0, 2))) return null;
  const partidas = (expedition.goods || [])
    .map((g, i) => ({ n: i + 1, declaracion: declaracionRpet(g.taricCode) }))
    .filter((p) => p.declaracion);
  if (partidas.length === 0) return null;
  const letras = partidas.map((p) => p.declaracion).join(' ').replace(/ o /g, ' ');
  const transitorios = TRANSITORIOS.filter((t) => fecha < t.hasta && t.letras.test(letras)).map((t) => t.texto);
  const plazo = transitorios.length > 0 ? ` Si el producto cumple la versión anterior del Reglamento, ${transitorios.join('; y ')}.` : '';
  return {
    codigo: 'RPET_CONTACTO_ALIMENTARIO',
    texto: `Si es PET reciclado para contacto con alimentos, hace falta la declaración de conformidad del Reglamento (UE) 2022/1616: ${partidas.map((p) => `partida ${p.n}, declaración ${p.declaracion}`).join('; ')}.${plazo} Si no lo es, no tienes que hacer nada.`
  };
}

module.exports = { avisoRpet, declaracionRpet };
