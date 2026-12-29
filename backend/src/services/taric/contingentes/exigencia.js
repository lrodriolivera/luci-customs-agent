/**
 * Contingentes, derechos adicionales y pais de fusion del acero de cada partida
 * del H1. Todo sale de las medidas del TARIC cargadas; aqui no hay listas de codigos.
 *
 * Normas que lo motivan (consultadas el 28/12/2026):
 * - Hibridos: Reglamento de Ejecucion (UE) 2026/2614. Agotado el contingente no
 *   se permite la entrada: el TARIC no publica derecho de terceros paises (103)
 *   para esos origenes, y de ahi se deduce que pedirlo es obligatorio.
 * - Acero: Reglamento (UE) 2026/1384, 50 % adicional fuera del contingente, y
 *   Reglamento de Ejecucion (UE) 2026/1963, pais de fusion y colada (medida 764).
 * - Acero electrico y transformadores: Reglamento de Ejecucion (UE) 2026/2133.
 * - AEAT: NI 30/2026 (el contingente se pide al presentar, no despues) e
 *   «Informacion complementaria H1» v3.26, pag. 46 (el derecho adicional va como otro A00).
 */
const mongoose = require('mongoose');
const logger = require('../../../config/logger');
const { regimenDelExpediente } = require('../../../config/regimenesH1');
const { prefijosDe, hoyOrdenable } = require('../controles/medidasControl');
const { controlesPara } = require('../controles/controlesOficiales');
const { CONTINGENTES, ADICIONALES, TERCEROS_PAISES } = require('./medidasContingente');
const { esAreaSpg } = require('../gruposSpg');

const CONECTADA = 1;
const SIN_LIBRE_PRACTICA = new Set(['51', '53', '71']);
const DESTINO_FINAL = new Set(['123', '146']);
const PREFERENCIALES = new Set(['143', '146']);
const SIN_CONTINGENTE_DECLARABLE = 'Y143'; // no se importa para consumo: solo fuera de estos regimenes
const REGIMENES_SIN_Y143 = new Set(['01', '07', '40', '42', '44']);
const UE = new Set(['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK']);
// Reglamento de Ejecucion (UE) 2026/2819, considerando 18: no se aplica al acero originario de la Union.
const ACERO_UE_EXCLUIDO_DESDE = '20270101';
const FUSION_Y_COLADA = { tipo: '764', base: '1963/26' };

const regimenDe = (expedition) => regimenDelExpediente(expedition.declaration).slice(0, 2);
const tiposC44 = (good) => new Set(Array.from(good.documentosC44 || []).map((d) => d.tipo));
/** «Regulation 1384/26» -> «Reglamento (UE) 2026/1384». */
const norma = (base) => String(base || '').replace(/^Regulation (\d{4})\/(\d\d)$/, 'Reglamento (UE) 20$2/$1');
const numero = (t) => Number(String(t).replace(/,/g, ''));

/**
 * Derecho adicional de una medida 695 o 696.
 * `porcentaje`: siempre se debe; `exime`: certificado que lo quita; `umbral`:
 * precio por tonelada desde el que no se debe. `soloCon`: solo se debe con ese codigo.
 */
function interpretarAdicional(medida) {
  const base = { medida: medida.tipo, norma: norma(medida.baseLegal), porcentaje: medida.porcentaje };
  if (medida.porcentaje !== null) return base;
  const texto = String(medida.derecho || '');
  const exime = [...texto.matchAll(/cert:\s*([A-Z])-?(\d{3})\s*\((?:07\)|01\):\s*NIHIL)/g)].map((m) => m[1] + m[2]);
  const umbral = /\bF\s+([\d.,]+)\s+EUR\/TNE\s*\(01\):\s*0(?:\.0+)?\s+EUR/.exec(texto);
  const soloCon = /cert:\s*([A-Z])-?(\d{3})\s*\(01\):\s*([\d.]+)\s*%.*\(01\):\s*0(?:\.0+)?\s*%/.exec(texto);
  return {
    ...base, exime, umbral: umbral ? numero(umbral[1]) : null,
    ...(soloCon ? { soloCon: soloCon[1] + soloCon[2], porcentajeSoloCon: Number(soloCon[3]) } : {})
  };
}

function modelosPorDefecto() {
  return {
    TaricQuotaMeasure: require('../../../models/TaricQuotaMeasure'),
    TaricReference: require('../../../models/TaricReference'),
    TariffQuota: require('../../../models/TariffQuota')
  };
}

/** Saldo publicado del contingente que cubre la fecha, o null. */
async function saldoDe(orden, fecha, TariffQuota) {
  const dia = hoyOrdenable(fecha).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
  const q = await TariffQuota.findOne({ orderNumber: orden, startDate: { $lte: dia }, endDate: { $gte: dia } }).lean();
  return q ? { disponible: q.balance?.amount ?? null, unidad: q.balance?.unit || null, agotado: q.exhaustionDate || null, consultado: q.syncedAt } : null;
}

/**
 * Contingentes y derechos adicionales de un codigo y un origen en una fecha.
 * @returns {Promise<{ candidatos: object[], obligatorio: boolean, adicionales: object[], alDia: boolean }>}
 */
async function contingentesPara(codigo, pais, { fecha = new Date(), solicitado = '40', modelos = modelosPorDefecto() } = {}) {
  const { TaricQuotaMeasure, TaricReference, TariffQuota } = modelos;
  const hoy = hoyOrdenable(fecha);
  const [meta, grupos] = await Promise.all([
    TaricReference.findOne({ clase: 'meta', codigo: 'controles' }).lean(),
    TaricReference.find({ clase: 'area', miembros: pais }, { codigo: 1 }).lean()
  ]);
  const vigentes = (await TaricQuotaMeasure.find({
    prefijo: { $in: prefijosDe(codigo) }, origen: { $in: [pais, ...grupos.map((g) => g.codigo)] }, excluidos: { $ne: pais }
  }).lean()).filter((m) => m.desde <= hoy && (!m.hasta || m.hasta >= hoy));

  const deContingente = vigentes.filter((m) => CONTINGENTES.has(m.tipo) && (solicitado === '44' || !DESTINO_FINAL.has(m.tipo)));
  const saldos = new Map();
  for (const orden of new Set(deContingente.map((m) => m.orden))) saldos.set(orden, await saldoDe(orden, fecha, TariffQuota));
  const candidatos = deContingente.map((m) => ({
    numeroOrden: m.orden, medida: m.tipo, origen: m.origen, origenNombre: m.origenNombre, norma: norma(m.baseLegal),
    derecho: m.derecho, porcentaje: m.porcentaje ?? null, certificados: (m.certificados || []).map((g) => g.codigos),
    preferencia: preferenciaDe(m), saldo: saldos.get(m.orden)
  }));
  const aceroDeLaUnion = UE.has(pais) && hoy >= ACERO_UE_EXCLUIDO_DESDE;
  return {
    candidatos,
    obligatorio: deContingente.some((m) => m.tipo === '122') && !vigentes.some((m) => m.tipo === TERCEROS_PAISES),
    adicionales: vigentes.filter((m) => ADICIONALES.has(m.tipo) && !(m.tipo === '696' && aceroDeLaUnion)).map(interpretarAdicional),
    // Con los datos de otro mes no se puede asegurar que un numero de orden no exista.
    alDia: String(meta?.datos?.mes || '').replace('-', '') === hoy.slice(0, 6)
  };
}

/** Codigo de preferencia (D.E. 14 11) que corresponde a la medida del contingente. */
function preferenciaDe({ tipo, origen }) {
  if (tipo === '147') return '420';
  if (PREFERENCIALES.has(tipo)) return esAreaSpg(origen) ? '220' : '320';
  return '120';
}

/** Lo que exige la medida 764 del acero: un documento de cada grupo. */
async function fusionYColadaPara(codigo, pais, fecha) {
  const { medidas } = await controlesPara(codigo, pais, undefined, { fecha });
  const medida = medidas.find((m) => m.tipo === FUSION_Y_COLADA.tipo && String(m.baseLegal).includes(FUSION_Y_COLADA.base));
  if (!medida) return null;
  return medida.condiciones.filter((g) => g.impideSinCertificado).map((g) => g.certificados.map((c) => c.codigo));
}

/**
 * Exigencia de cada partida, en el orden de `expedition.goods`; null si no hay
 * nada que comprobar. Si no se puede consultar el TARIC devuelve [] y lo anota.
 */
async function exigenciasContingente(expedition, { fecha = new Date() } = {}) {
  if (expedition.operationType === 'export' || mongoose.connection.readyState !== CONECTADA) return [];
  const solicitado = regimenDe(expedition);
  try {
    const exigencias = [];
    for (const good of expedition.goods || []) {
      const codigo = String(good.taricCode || '').replace(/\D/g, '');
      const pais = String(good.originCountry || '').trim().toUpperCase();
      if (codigo.length !== 10 || !/^[A-Z]{2}$/.test(pais)) { exigencias.push(null); continue; }
      const contingentes = await contingentesPara(codigo, pais, { fecha, solicitado });
      const fusion = SIN_LIBRE_PRACTICA.has(solicitado) ? null : await fusionYColadaPara(codigo, pais, fecha);
      const hayAlgo = contingentes.candidatos.length > 0 || contingentes.adicionales.length > 0 || fusion;
      exigencias.push(hayAlgo ? { ...contingentes, fusion } : null);
    }
    return exigencias;
  } catch (error) {
    logger.error(`[Contingentes] No se pudieron consultar las medidas de las partidas: ${error.message}`);
    return [];
  }
}

const pct = (n) => `${String(n).replace('.', ',')} %`;
const lista = (codigos) => (codigos.length > 4 ? `${codigos[0]} a ${codigos[codigos.length - 1]}` : codigos.join(', '));

function problemasDelContingente(elegido, exigencia, good, solicitado) {
  const problemas = [];
  const documentos = tiposC44(good);
  if (SIN_LIBRE_PRACTICA.has(solicitado)) problemas.push(`el régimen ${solicitado} no admite un número de contingente`);
  elegido.certificados.filter((codigos) => !codigos.some((c) => documentos.has(c)))
    .forEach((codigos) => problemas.push(`el contingente ${elegido.numeroOrden} exige en la casilla 44 uno de estos documentos: ${codigos.join(', ')}`));
  if (elegido.porcentaje === null) problemas.push(`el derecho del contingente ${elegido.numeroOrden} no es un porcentaje (${elegido.derecho}) y LUCI aún no lo liquida; presenta este H1 fuera de LUCI`);
  if (exigencia.obligatorio && elegido.saldo?.agotado) problemas.push(`el contingente ${elegido.numeroOrden} consta agotado desde el ${elegido.saldo.agotado}: esta mercancía no puede entrar en la Unión`);
  return problemas;
}

/** Derechos adicionales que se deben sin contingente, y lo que no se puede liquidar. */
function adicionalesDe(exigencia, good, valorEuros) {
  const documentos = tiposC44(good);
  const toneladas = (good.netWeight || 0) / 1000;
  const aplicados = [];
  const problemas = [];
  for (const a of exigencia.adicionales) {
    if (a.porcentaje !== null) aplicados.push(a);
    else if (a.soloCon) { if (documentos.has(a.soloCon)) aplicados.push({ ...a, porcentaje: a.porcentajeSoloCon }); }
    else if (a.exime.some((c) => documentos.has(c))) continue;
    else if (a.umbral && toneladas > 0 && valorEuros / toneladas >= a.umbral) continue;
    else {
      const salidas = [a.exime.length > 0 && `si no le corresponde, declara ${a.exime.join(' o ')} en la casilla 44`,
        a.umbral && `solo se libra desde ${a.umbral} EUR por tonelada${toneladas > 0 ? ` (la partida sale a ${(valorEuros / toneladas).toFixed(2)})` : ''}`].filter(Boolean);
      problemas.push(`lleva un derecho adicional de salvaguardia (${a.norma}) que LUCI aún no liquida; ${salidas.join('; ') || 'presenta este H1 fuera de LUCI'}`);
    }
  }
  return { aplicados: aplicados.filter((a) => a.porcentaje > 0), problemas };
}

/**
 * Estado de una partida: contingente elegido, derechos adicionales que se
 * liquidan, lo que impide presentar y lo que solo se avisa.
 */
function evaluarContingente(expedition, good, exigencia, { valorEuros = good.invoiceValue || 0 } = {}) {
  const eleccion = good.contingente || {};
  const solicitado = regimenDe(expedition);
  const preferencia = String(expedition.declaration?.preference || '100');
  const adicional9CO = String(expedition.declaration?.additionalProcedure || '').toUpperCase() === '9CO';
  const nada = { contingente: null, adicionales: [], problemas: [], avisos: [] };

  if (!eleccion.numeroOrden && /^\d20$/.test(preferencia)) {
    return { ...nada, problemas: [`la preferencia ${preferencia} es la de un contingente y no hay número de orden: elígelo en «Contingente» de la partida o cambia la preferencia`] };
  }
  if (!eleccion.numeroOrden && adicional9CO) return { ...nada, problemas: ['el régimen adicional 9CO es para mercancía con contingente: elige su número de orden en la partida'] };
  if (!exigencia) {
    return eleccion.numeroOrden
      ? { ...nada, problemas: [`no se ha podido comprobar el contingente ${eleccion.numeroOrden} en el TARIC: vuelve a elegirlo`] } : nada;
  }

  const problemas = [];
  const avisos = [];
  if (exigencia.fusion && !SIN_LIBRE_PRACTICA.has(solicitado)) {
    const documentos = tiposC44(good);
    const faltan = exigencia.fusion.filter((codigos) => !codigos.some((c) => documentos.has(c)));
    if (faltan.length > 0) problemas.push(`acero: falta en la casilla 44 el país de fusión y colada o su prueba (un documento de ${faltan.map(lista).join(' y otro de ')}); sin ellos se rechaza la importación (Reglamento de Ejecución (UE) 2026/1963)`);
  }

  if (eleccion.numeroOrden) {
    const elegido = exigencia.candidatos.find((c) => c.numeroOrden === eleccion.numeroOrden && c.medida === eleccion.medida);
    if (!elegido) {
      return { ...nada, avisos, problemas: [...problemas, `el contingente ${eleccion.numeroOrden} no corresponde a este código y origen según el TARIC${exigencia.alDia ? '' : ' cargado, que es de otro mes'}: elige otro`] };
    }
    problemas.push(...problemasDelContingente(elegido, exigencia, good, solicitado));
    if (/^0995/.test(elegido.numeroOrden)) avisos.push('Este contingente solo se abre cuando se agota el específico del país.');
    if (!exigencia.obligatorio && elegido.saldo?.agotado) avisos.push(`El contingente ${elegido.numeroOrden} consta agotado desde el ${elegido.saldo.agotado}.`);
    if (exigencia.obligatorio && adicional9CO) avisos.push('Con un contingente obligatorio, el levante sin esperar la concesión (9CO) puede no admitirse.');
    return { contingente: elegido, adicionales: [], problemas, avisos };
  }

  if (exigencia.obligatorio) {
    const exceptuada = tiposC44(good).has(SIN_CONTINGENTE_DECLARABLE) && !REGIMENES_SIN_Y143.has(solicitado);
    if (!exceptuada) problemas.push(`solo puede entrar con contingente (${exigencia.candidatos[0].norma}): elige el número de orden, porque después de presentar ya no se puede añadir`);
    return { ...nada, problemas, avisos };
  }
  const { aplicados, problemas: sinLiquidar } = adicionalesDe(exigencia, good, valorEuros);
  problemas.push(...sinLiquidar);
  if (aplicados.length > 0 && exigencia.candidatos.length > 0 && !eleccion.fueraDeContingente) {
    problemas.push(`sin contingente se paga un ${aplicados.map((a) => `${pct(a.porcentaje)} adicional (${a.norma})`).join(' y un ')}: elige el contingente o confirma que declaras fuera de él`);
  } else {
    aplicados.forEach((a) => avisos.push(`Se liquida un ${pct(a.porcentaje)} adicional (${a.norma}).`));
  }
  return { contingente: null, adicionales: aplicados, problemas, avisos };
}

/** Lo que enseña la pantalla, por partida con algo que decidir o completar. */
async function contingentesDelExpediente(expedition, { fecha = new Date() } = {}) {
  const exigencias = await exigenciasContingente(expedition, { fecha });
  return Array.from(expedition.goods || []).flatMap((good, i) => {
    const exigencia = exigencias[i];
    if (!exigencia) return [];
    const { problemas, avisos } = evaluarContingente(expedition, good, exigencia);
    return [{
      goodId: String(good._id), itemNumber: good.itemNumber, obligatorio: exigencia.obligatorio, candidatos: exigencia.candidatos,
      eleccion: good.contingente?.numeroOrden || good.contingente?.fueraDeContingente
        ? { numeroOrden: good.contingente.numeroOrden || null, medida: good.contingente.medida || null, fueraDeContingente: !!good.contingente.fueraDeContingente } : null,
      puedeQuedarFuera: !exigencia.obligatorio && exigencia.adicionales.some((a) => a.porcentaje > 0) && exigencia.candidatos.length > 0,
      problemas, avisos
    }];
  });
}

module.exports = { contingentesPara, exigenciasContingente, evaluarContingente, contingentesDelExpediente, interpretarAdicional };
