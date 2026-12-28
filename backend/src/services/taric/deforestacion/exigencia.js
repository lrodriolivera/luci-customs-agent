/**
 * Exigencia del certificado de deforestacion (EUDR) en cada partida.
 *
 * La decide la medida del TARIC que alcance al codigo en la fecha: 776 al
 * importar (codigo de diez cifras y pais de origen) y 777 al exportar (ocho
 * cifras y pais de destino). Sin uno de sus certificados la AEAT no admite la
 * declaracion (NI 29/2026). No se decide por la partida arancelaria: el anexo I
 * tiene productos que no se exigen hasta el 30/12/2027.
 */
const mongoose = require('mongoose');
const logger = require('../../../config/logger');
const { controlesPara } = require('../controles/controlesOficiales');
const { regimenDelExpediente } = require('../../../config/regimenesH1');
const { CERTIFICADOS, DE_CONTINGENCIA, esCertificadoEudr, problemaDelNumero, motivoNoAdmitido } = require('./certificados');

const CONECTADA = 1;
const MEDIDA = { import: '776', export: '777' };
// Perfeccionamiento activo, importacion temporal y deposito: no hay despacho a
// libre practica y el reglamento no se aplica todavia (art. 2, punto 10).
const SIN_LIBRE_PRACTICA = new Set(['51', '53', '71']);
const REIMPORTACION = new Set(['61', '63', '68']);

const operacionDe = (expedition) => (expedition.operationType === 'export' ? 'export' : 'import');
const regimenDe = (expedition) => String(regimenDelExpediente(expedition.declaration) || '').slice(0, 2);
const soloCifras = (codigo) => String(codigo || '').replace(/\D/g, '');

/** Codigo y pais con los que se busca la medida; null si falta alguno. */
function claveDe(expedition, good) {
  const exporta = operacionDe(expedition) === 'export';
  const codigo = soloCifras(good.taricCode).slice(0, exporta ? 8 : 10);
  const pais = String((exporta ? expedition.consignee?.address?.country : good.originCountry) || '').trim().toUpperCase();
  return codigo.length >= 8 && /^[A-Z]{2}$/.test(pais) ? { codigo, pais } : null;
}

async function medidaDe({ codigo, pais }, operacion, fecha) {
  const { medidas, proximas } = await controlesPara(codigo, pais, undefined, { fecha, flujo: operacion });
  const esLaDelReglamento = (m) => m.tipo === MEDIDA[operacion];
  const vigente = medidas.find(esLaDelReglamento);
  const medida = vigente || proximas.find(esLaDelReglamento);
  if (!medida) return null;
  return {
    medida: medida.tipo, nombre: medida.nombre, desde: medida.desde, vigente: !!vigente,
    certificados: [...new Set(medida.condiciones.flatMap((g) => g.certificados.map((c) => c.codigo)))]
  };
}

/**
 * Exigencia de cada partida, en el orden de `expedition.goods`; null donde no la hay.
 * Si no se puede consultar el TARIC devuelve [] y lo anota: la AEAT lo comprueba igual.
 *
 * @returns {Promise<Array<{ medida: string, nombre: string, desde: string|null, vigente: boolean, certificados: string[] }|null>>}
 */
async function exigenciasDeforestacion(expedition, { fecha = new Date() } = {}) {
  const operacion = operacionDe(expedition);
  if (operacion === 'import' && SIN_LIBRE_PRACTICA.has(regimenDe(expedition))) return [];
  if (mongoose.connection.readyState !== CONECTADA) return [];
  try {
    const exigencias = [];
    for (const good of expedition.goods || []) {
      const clave = claveDe(expedition, good);
      exigencias.push(clave ? await medidaDe(clave, operacion, fecha) : null);
    }
    return exigencias;
  } catch (error) {
    logger.error(`[EUDR] No se pudo consultar si las partidas exigen certificado de deforestación: ${error.message}`);
    return [];
  }
}

/** Avisos que no impiden presentar. */
function avisosDe(documentos, { reimportacion, exporta }) {
  const avisos = [];
  for (const d of documentos) {
    if (DE_CONTINGENCIA.has(d.referencia)) {
      avisos.push(`${d.tipo}: ${d.referencia} es el número de contingencia; solo vale si la Comisión ha declarado caído el sistema EUDR`);
    }
    if (CERTIFICADOS[d.tipo].soloReimportacion && !reimportacion && !exporta) {
      avisos.push(`${d.tipo} es para reimportaciones y el régimen del expediente no lo es`);
    }
  }
  return avisos;
}

/**
 * Que le falta a una partida para cumplir el reglamento.
 * @returns {{ cumplida: boolean, problemas: string[], avisos: string[] }}
 */
function evaluarPartida(expedition, good, exigencia, { fecha = new Date() } = {}) {
  const documentos = Array.from(good.documentosC44 || [])
    .filter((d) => esCertificadoEudr(d.tipo))
    .map((d) => ({ tipo: d.tipo, referencia: d.referencia }));
  const conMalNumero = documentos.map(problemaDelNumero).filter(Boolean);
  const avisos = avisosDe(documentos, { reimportacion: REIMPORTACION.has(regimenDe(expedition)), exporta: operacionDe(expedition) === 'export' });
  if (!exigencia) return { cumplida: conMalNumero.length === 0, problemas: conMalNumero, avisos };

  const codigo = soloCifras(good.taricCode);
  const noAdmitidos = documentos.map((d) => (
    exigencia.certificados.includes(d.tipo)
      ? motivoNoAdmitido(d.tipo, { codigo, fecha })
      : `${d.tipo}: el TARIC no lo admite para este código`
  )).filter(Boolean);
  const problemas = [...conMalNumero, ...noAdmitidos];
  if (documentos.length === 0) {
    problemas.push('falta el certificado de deforestación (Reglamento (UE) 2023/1115): sin él la AEAT no admite la declaración');
  }
  return { cumplida: problemas.length === 0, problemas, avisos };
}

/**
 * Lo que impide presentar, para la lista «Faltan datos» del H1 y del AES. Una
 * medida que aun no se aplica no exige nada, pero un numero mal escrito se dice.
 */
function comprobarDeforestacion(expedition, good, indice, exigencias, fecha, faltan) {
  const exigencia = exigencias?.[indice] || null;
  const { problemas } = evaluarPartida(expedition, good, exigencia?.vigente ? exigencia : null, { fecha });
  problemas.forEach((p) => faltan.push(`deforestación, partida ${indice + 1}: ${p}. Elígelo en «Certificado de deforestación» de la partida`));
}

/**
 * La AEAT no permite el H7 para mercancia del reglamento, lleve o no certificado
 * (seminario del 3/12/2026): hay que presentar un H1.
 * @returns {Promise<Array<{ field: string, code: string, message: string }>>}
 */
async function deforestacionEnH7(items, { fecha = new Date() } = {}) {
  const goods = Array.from(items || []).map((i) => ({ taricCode: i.taricCode, originCountry: i.countryOfOrigin }));
  const exigencias = await exigenciasDeforestacion({ operationType: 'import', goods }, { fecha });
  return exigencias.flatMap((e, i) => (e?.vigente ? [{
    field: `items.${i}.taricCode`,
    code: 'H7_DEFORESTACION',
    message: `Partida ${i + 1}: el código ${goods[i].taricCode} está sujeto al reglamento de deforestación (UE) 2023/1115 y la AEAT no admite el H7 para esta mercancía. Preséntala con un H1 y su certificado.`
  }] : []));
}

/** Lo que enseña la pantalla: por partida, si se exige, que opciones hay y que falta. */
async function deforestacionDelExpediente(expedition, { fecha = new Date() } = {}) {
  const exigencias = await exigenciasDeforestacion(expedition, { fecha });
  return (expedition.goods || []).map((good, i) => ({ good, exigencia: exigencias[i] || null }))
    .filter(({ exigencia }) => exigencia)
    .map(({ good, exigencia }) => ({
      goodId: String(good._id),
      itemNumber: good.itemNumber,
      ...exigencia,
      certificados: exigencia.certificados.filter(esCertificadoEudr)
        .filter((tipo) => !motivoNoAdmitido(tipo, { codigo: soloCifras(good.taricCode), fecha }))
        .map((tipo) => {
          const { nombre, explicacion, numero = null, numeroFijo = null } = CERTIFICADOS[tipo];
          return { tipo, nombre, explicacion, numero, numeroFijo };
        })
        .sort((a, b) => a.tipo.localeCompare(b.tipo)),
      puestos: Array.from(good.documentosC44 || []).map((d) => d.tipo).filter(esCertificadoEudr),
      ...evaluarPartida(expedition, good, exigencia, { fecha })
    }));
}

module.exports = { exigenciasDeforestacion, evaluarPartida, comprobarDeforestacion, deforestacionEnH7, deforestacionDelExpediente };
