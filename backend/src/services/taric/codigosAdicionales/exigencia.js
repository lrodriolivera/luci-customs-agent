/**
 * Codigos adicionales comunitarios (casilla 33, D.E. 18 09 058) y derechos
 * antidumping y antisubvencion de cada partida del H1. Todo sale de las medidas
 * del TARIC cargadas; aqui no hay listas de codigos ni de empresas.
 *
 * Comprobado en la AEAT de pruebas el 29/12/2026:
 * - Definitivos: tributo A30 (antidumping) y A40 (antisubvencion), por porcentaje,
 *   KGM, TNE, NAR o TNEI; su cuota entra en la base del IVA (26ES002801I01D4KR8,
 *   26ES002801I01D42R5, 26ES002801I01D4BR6, 26ES002801I01D4IR0).
 * - Sin el certificado de la empresa (D008) se cobra el tipo general (26ES002801I01D4NR4).
 * - Provisionales: A35 y A45. Se garantizan, no se pagan ni entran en la base del
 *   IVA a pagar, y sin garantia se rechazan (26ES002801I01D5BR0, 26ES002801I01D5CR0).
 *   Los pendientes de percepcion (555) tambien van como A35 (26ES002801I01D5LR0).
 * - Sin el codigo: error 50212, salvo F15. Con dos de la misma medida: 21508.
 * - Con el derecho fijo de las ventas a distancia no se cobran (26ES002801I01D5YR8).
 */
const mongoose = require('mongoose');
const logger = require('../../../config/logger');
const { regimenDelExpediente } = require('../../../config/regimenesH1');
const { prefijosDe, hoyOrdenable } = require('../controles/medidasControl');
const { leerDerecho, ramaAplicable } = require('./derechoCondicionado');
const { sinTributo } = require('../../aeat/reglasDelRegimen');
const { esVentaADistanciaH1 } = require('../../aeat/ventaADistanciaH1');

const CONECTADA = 1;
const TRIBUTOS = { 551: 'A35', 552: 'A30', 553: 'A45', 554: 'A40', 555: 'A35' };
const PROVISIONALES = new Set(['551', '553', '555']);
const TRIBUTOS_PROVISIONALES = new Set([...PROVISIONALES].map((t) => TRIBUTOS[t]));
const NOMBRES = { 551: 'antidumping provisional', 552: 'antidumping', 553: 'antisubvención provisional', 554: 'antisubvención', 555: 'antidumping pendiente de percepción' };
const ESTADISTICA = '566';
const DERECHO_GENERAL = '103';
const DERECHO_DESTINO_FINAL = '105';
const DESTINO_FINAL = '44';
// Desde este formato de la carga mensual (`sincronizacionControles`) hay medidas antidumping.
const FORMATO_CON_DEFENSA = 4;
/** Partida cuyas medidas no se han podido consultar: no se presenta, porque podria deber un derecho. */
const SIN_COMPROBAR = Object.freeze({ sinComprobar: true });
// Franquicia de retorno y otras (F15): el codigo es opcional (error 50212, condicion C869).
const ADICIONAL_SIN_CODIGO = 'F15';

/**
 * Medidas que comparten codigo, y si la AEAT rechaza la declaracion sin el. En las
 * de control (sanidad vegetal, CITES, restricciones) lo admite sin codigo
 * (26ES002801I01D5PR7, 26ES002801I01D52R0): se ofrece, pero no se exige.
 */
const FAMILIAS = [
  { clave: 'defensa', tipos: [...Object.keys(TRIBUTOS), ESTADISTICA], obligatorio: true },
  { clave: 'arancel', tipos: [DERECHO_GENERAL, DERECHO_DESTINO_FINAL], obligatorio: true },
  { clave: 'fitosanitario', tipos: ['415'], obligatorio: false },
  { clave: 'restriccion', tipos: ['465', '707', '714'], obligatorio: false },
  { clave: 'especies', tipos: ['475', '762'], obligatorio: false },
  { clave: 'cantidad', tipos: ['474'], obligatorio: false },
  { clave: 'destino', tipos: ['464'], obligatorio: false }
];

const norma = (base) => String(base || '').replace(/^(?:Regulation|Decision) (\d{4})\/(\d\d)$/, (t, n, a) => `${t.startsWith('R') ? 'Reglamento' : 'Decisión'} ${Number(a) > 50 ? 19 : 20}${a}/${Number(n)}`);
const redondear = (n) => Math.round(n * 100) / 100;
const legible = (n) => String(n).replace('.', ',');
const tiposC44 = (good) => new Set(Array.from(good.documentosC44 || []).map((d) => d.tipo));
const elegidosDe = (good) => Array.from(good.codigosAdicionalesTaric || []);

function modelosPorDefecto() {
  return { TaricQuotaMeasure: require('../../../models/TaricQuotaMeasure'), TaricReference: require('../../../models/TaricReference') };
}

/** Familias con algo que elegir o liquidar para un codigo y un origen; [] si no hay ninguna. */
async function codigosAdicionalesPara(codigo, pais, { fecha = new Date(), solicitado = '40', modelos = modelosPorDefecto() } = {}) {
  const { TaricQuotaMeasure, TaricReference } = modelos;
  const hoy = hoyOrdenable(fecha);
  const grupos = await TaricReference.find({ clase: 'area', miembros: pais }, { codigo: 1 }).lean();
  const medidas = (await TaricQuotaMeasure.find({
    prefijo: { $in: prefijosDe(codigo) }, origen: { $in: [pais, ...grupos.map((g) => g.codigo)] }, excluidos: { $ne: pais },
    tipo: { $in: FAMILIAS.flatMap((f) => f.tipos) }
  }).lean()).filter((m) => m.desde <= hoy && (!m.hasta || m.hasta >= hoy) && (m.tipo !== DERECHO_DESTINO_FINAL || solicitado === DESTINO_FINAL));

  const codigos = [...new Set(medidas.map((m) => m.codigoAdicional).filter(Boolean))];
  const nombres = codigos.length > 0
    ? Object.fromEntries((await TaricReference.find({ clase: 'codigoAdicional', codigo: { $in: codigos } }).lean()).map((c) => [c.codigo, c.descripcion])) : {};
  return FAMILIAS.map(({ clave, tipos, obligatorio }) => {
    const propias = medidas.filter((m) => tipos.includes(m.tipo)).map((m) => ({
      tipo: m.tipo, codigo: m.codigoAdicional || '', norma: norma(m.baseLegal), derecho: m.derecho || '', porcentaje: m.porcentaje ?? null,
      ...(TRIBUTOS[m.tipo] ? { ramas: leerDerecho(m.derecho) } : {})
    }));
    const opciones = [...new Set(propias.map((m) => m.codigo).filter(Boolean))].sort()
      .map((c) => ({ codigo: c, descripcion: nombres[c] || '', medidas: propias.filter((m) => m.codigo === c) }));
    return { clave, obligatorio, opciones, sinCodigo: propias.filter((m) => !m.codigo && TRIBUTOS[m.tipo]) };
  }).filter((f) => f.opciones.length > 0 || f.sinCodigo.length > 0);
}

/** Hay medidas cargadas, pero de antes de que se guardaran las antidumping. */
async function faltaRecargar() {
  const { TaricReference } = modelosPorDefecto();
  const meta = await TaricReference.findOne({ clase: 'meta', codigo: 'controles' }).lean();
  return Boolean(meta?.datos?.mes) && !(meta.datos.formato >= FORMATO_CON_DEFENSA);
}

/**
 * Exigencia de cada partida, en el orden de `expedition.goods`; null si no hay
 * nada. Si no se puede consultar el TARIC, `SIN_COMPROBAR` en todas.
 */
async function exigenciasCodigoAdicional(expedition, { fecha = new Date() } = {}) {
  if (expedition.operationType === 'export' || mongoose.connection.readyState !== CONECTADA) return [];
  const solicitado = regimenDelExpediente(expedition.declaration).slice(0, 2);
  try {
    if (await faltaRecargar()) {
      logger.warn('[Códigos adicionales] Las medidas del TARIC cargadas no traen el antidumping: hay que recargarlas');
      return Array.from(expedition.goods || [], () => SIN_COMPROBAR);
    }
    const exigencias = [];
    for (const good of expedition.goods || []) {
      const codigo = String(good.taricCode || '').replace(/\D/g, '');
      const pais = String(good.originCountry || '').trim().toUpperCase();
      const familias = codigo.length === 10 && /^[A-Z]{2}$/.test(pais) ? await codigosAdicionalesPara(codigo, pais, { fecha, solicitado }) : [];
      exigencias.push(familias.length > 0 ? familias : null);
    }
    return exigencias;
  } catch (error) {
    logger.error(`[Códigos adicionales] No se pudieron consultar las medidas de las partidas: ${error.message}`);
    return Array.from(expedition.goods || [], () => SIN_COMPROBAR);
  }
}

/** Cantidad de la partida en la unidad del derecho; null si falta el dato (y se dice en `problemas`). */
function cantidadEn(unidad, good, problemas) {
  if (unidad === 'KGM') return good.netWeight || 0;
  if (unidad === 'TNE') return (good.netWeight || 0) / 1000;
  if (unidad === 'NAR') {
    if (good.supplementaryUnits > 0) return good.supplementaryUnits;
    problemas.push('faltan las unidades suplementarias (número de piezas): el derecho antidumping o antisubvención se paga por unidad');
    return null;
  }
  const contenido = Number(good.contenidoBiodiesel);
  if (contenido > 0 && contenido <= 100) return (good.netWeight || 0) / 1000 * contenido / 100;
  problemas.push('falta el contenido de biodiésel en % del peso: el derecho antidumping o antisubvención se paga por tonelada de ese contenido');
  return null;
}

const enTexto = ({ importe, unidad }) => (importe === null ? 'importe que LUCI no calcula' : unidad ? `${legible(importe)} EUR por ${{ KGM: 'kg', TNE: 'tonelada', NAR: 'unidad', TNEI: 'tonelada de biodiésel' }[unidad]}` : `${legible(importe)} %`);

/** Lo que se debe por una medida de defensa: base del tributo, o null si no se debe nada. */
function liquidar(medida, good, { valorEuros, documentos }, problemas, avisos) {
  const nombre = `derecho ${NOMBRES[medida.tipo]} (${medida.norma})`;
  const rama = medida.ramas && ramaAplicable(medida.ramas, documentos);
  if (!rama || rama.importe === null) {
    problemas.push(`lleva un ${nombre} que LUCI aún no liquida (${medida.derecho || 'sin importe publicado'}): presenta este H1 fuera de LUCI`);
    return null;
  }
  const mejor = rama.certificado ? null : medida.ramas.find((r) => r.certificado && r.importe !== null && r.unidad === rama.unidad && r.importe < rama.importe);
  if (mejor) avisos.push(`Sin el certificado ${mejor.certificado} en la casilla 44 se aplica el tipo general, ${enTexto(rama)}; con él, ${enTexto(mejor)}.`);
  if (rama.importe === 0) return null;
  if (!rama.unidad) return { tipoImpositivo: rama.importe, importe: valorEuros, cuota: redondear(valorEuros * rama.importe / 100), texto: enTexto(rama), nombre };
  const cantidad = cantidadEn(rama.unidad, good, problemas);
  return cantidad === null ? null : { tipoImpositivo: rama.importe, unidad: rama.unidad, cantidad, cuota: redondear(cantidad * rama.importe), texto: enTexto(rama), nombre };
}

const conDerechos = (familia) => familia.opciones.some((o) => o.medidas.some((m) => TRIBUTOS[m.tipo]));

/**
 * No se cobra arancel, y por tanto tampoco antidumping: regimen o adicional sin
 * arancel, o derecho fijo de las ventas a distancia. El codigo se exige igual
 * (50212 sin el; 26ES002801I01D62R4 con el, sin A30).
 */
function sinDerechos(declaration) {
  const adicional = String(declaration?.additionalProcedure || '').toUpperCase();
  const conOrigen = adicional === 'F53' && /^[234]/.test(String(declaration?.preference || ''));
  return (esVentaADistanciaH1(declaration) && !conOrigen) || sinTributo('arancel', regimenDelExpediente(declaration), /^[A-Z0-9]{3}$/.test(adicional) && adicional !== '000' ? adicional : '');
}

/** El codigo elegido de una familia; dice lo que falta o sobra. */
function elegidoEn(familia, elegidos, { opcional }, problemas) {
  const suyos = familia.opciones.filter((o) => elegidos.includes(o.codigo));
  if (suyos.length > 1) problemas.push(`solo se admite un código adicional TARIC por medida: deja uno de ${suyos.map((o) => o.codigo).join(', ')}`);
  if (suyos.length === 0 && familia.opciones.length > 0 && familia.obligatorio && !opcional) {
    problemas.push(familia.clave === 'defensa'
      ? conDerechos(familia)
        ? 'falta el código adicional TARIC del fabricante: esta mercancía tiene medidas antidumping o antisubvención para ese origen'
        : 'falta el código adicional TARIC: la vigilancia estadística de esta mercancía lo exige para ese origen'
      : 'falta el código adicional TARIC: el arancel de esta mercancía depende de él');
  }
  return suyos[0] || null;
}

/**
 * Codigos que se declaran, derechos que se liquidan, lo que impide presentar y
 * lo que solo se avisa.
 *
 * @param {object[]|null|undefined} exigencia familias de la partida; null si no hay, `SIN_COMPROBAR` si no se pudo consultar
 * @param {{ valorEuros?: number }} opciones valor en aduana de la partida
 */
function evaluarCodigosAdicionales(expedition, good, exigencia, { valorEuros = good.invoiceValue || 0 } = {}) {
  const elegidos = elegidosDe(good);
  const problemas = [];
  const avisos = [];
  if (exigencia === SIN_COMPROBAR || (exigencia === undefined && elegidos.length > 0)) {
    problemas.push('no se ha podido comprobar en el TARIC si lleva derechos antidumping o código adicional: inténtalo de nuevo en unos minutos');
  }
  if (exigencia === SIN_COMPROBAR || exigencia === undefined) {
    return { codigos: elegidos, derechos: [], problemas, avisos, arancelDecidido: false };
  }
  const disponibles = new Set((exigencia || []).flatMap((f) => f.opciones.map((o) => o.codigo)));
  const ajenos = elegidos.filter((c) => !disponibles.has(c));
  if (ajenos.length > 0) problemas.push(`el código adicional TARIC ${ajenos.join(', ')} no corresponde a este código y origen: vuelve a elegirlo`);

  const opcional = String(expedition.declaration?.additionalProcedure || '').toUpperCase() === ADICIONAL_SIN_CODIGO;
  const documentos = tiposC44(good);
  const seCobra = !sinDerechos(expedition.declaration);
  const derechos = [];
  // Si el arancel depende del codigo, ya se pide el codigo: no hace falta avisar tambien del derecho.
  let arancelDecidido = false;
  for (const familia of exigencia || []) {
    const elegido = elegidoEn(familia, elegidos, { opcional }, problemas);
    if (familia.clave === 'defensa' && seCobra) {
      for (const medida of [...familia.sinCodigo, ...(elegido?.medidas || [])].filter((m) => TRIBUTOS[m.tipo])) {
        const debido = liquidar(medida, good, { valorEuros, documentos }, problemas, avisos);
        if (!debido) continue;
        const { texto, nombre, ...base } = debido;
        const provisional = PROVISIONALES.has(medida.tipo);
        derechos.push({ tributo: TRIBUTOS[medida.tipo], provisional, base });
        avisos.push(provisional ? `Lleva un ${nombre} de ${texto}: no se paga, se garantiza.` : `Se liquida un ${nombre} de ${texto}.`);
      }
    }
    if (familia.clave === 'arancel' && !elegido) arancelDecidido = !opcional;
    if (familia.clave === 'arancel' && elegido) {
      const { porcentaje } = elegido.medidas[0];
      arancelDecidido = porcentaje !== null;
      const general = String(expedition.declaration?.preference || '100') === '100' && !good.contingente?.numeroOrden;
      if (seCobra && general && porcentaje !== null && good.dutyRate !== porcentaje) {
        problemas.push(`el código adicional ${elegido.codigo} lleva un arancel del ${legible(porcentaje)} % y la partida tiene ${good.dutyRate == null ? 'el tipo sin poner' : `un ${legible(good.dutyRate)} %`}: quita el código y vuelve a elegirlo`);
      }
    }
  }
  return { codigos: elegidos.filter((c) => disponibles.has(c)), derechos, problemas, avisos: [...new Set(avisos)], arancelDecidido };
}

/** Texto corto del derecho de una opcion, para la lista: el mejor y el general si difieren. */
function derechoDeLaOpcion(medidas) {
  return medidas.flatMap((m) => {
    if (!m.ramas) return m.porcentaje !== null ? [`${legible(m.porcentaje)} %`] : [];
    const nihil = m.ramas.every((r) => r.importe === 0);
    return [`${NOMBRES[m.tipo]} ${nihil ? '0 %' : m.ramas.map((r) => `${enTexto(r)}${r.certificado ? ` con ${r.certificado}` : m.ramas.length > 1 ? ' sin él' : ''}`).join(', ')}`];
  }).join(' + ');
}

/** Lo que enseña la pantalla, por partida con algo que elegir o liquidar. */
async function codigosAdicionalesDelExpediente(expedition, { fecha = new Date() } = {}) {
  const exigencias = await exigenciasCodigoAdicional(expedition, { fecha });
  return Array.from(expedition.goods || []).flatMap((good, i) => {
    if (!exigencias[i] && elegidosDe(good).length === 0) return [];
    const familias = Array.isArray(exigencias[i]) ? exigencias[i] : [];
    const elegidos = elegidosDe(good);
    const { problemas, avisos } = evaluarCodigosAdicionales(expedition, good, exigencias[i]);
    return [{
      goodId: String(good._id), itemNumber: good.itemNumber, elegidos, problemas, avisos,
      pideBiodiesel: familias.some((f) => [...f.sinCodigo, ...f.opciones.flatMap((o) => o.medidas)].some((m) => m.ramas?.some((r) => r.unidad === 'TNEI'))),
      contenidoBiodiesel: good.contenidoBiodiesel ?? null,
      familias: familias.filter((f) => f.opciones.length > 0).map((f) => ({
        clave: f.clave, obligatorio: f.obligatorio, elegido: f.opciones.find((o) => elegidos.includes(o.codigo))?.codigo || null,
        opciones: f.opciones.map((o) => ({ codigo: o.codigo, descripcion: o.descripcion, derecho: derechoDeLaOpcion(o.medidas) }))
      }))
    }];
  });
}

/** Arancel (%) que fija el codigo elegido, o undefined si ninguno lo cambia. */
function arancelDelCodigo(exigencia, codigos) {
  const opcion = (Array.isArray(exigencia) ? exigencia : []).find((f) => f.clave === 'arancel')?.opciones.find((o) => codigos.includes(o.codigo));
  return opcion?.medidas[0].porcentaje ?? undefined;
}

module.exports = {
  FAMILIAS, TRIBUTOS_PROVISIONALES, SIN_COMPROBAR, FORMATO_CON_DEFENSA, codigosAdicionalesPara, exigenciasCodigoAdicional, evaluarCodigosAdicionales, codigosAdicionalesDelExpediente, arancelDelCodigo
};
