/**
 * Carga en Mongo las medidas de control de importacion del TARIC y sus tablas
 * de apoyo desde los ficheros mensuales de la Comision Europea (CIRCABC).
 * Sustituye el conjunto entero: los datos no se editan a mano.
 */
const logger = require('../../../config/logger');
const { leerPrimeraHoja } = require('../xlsxSimple');
const circabc = require('../circabcTaric');
const {
  leerMedidasControl, leerExclusiones, leerAreas, leerDescripciones, claveDeMedida
} = require('./medidasControl');
const { leerDobleUso } = require('./dobleUso');
const { leerDescripcionesCodigosAdicionales } = require('../codigosAdicionales');
const { DEFENSA, leerMedidasContingente, leerExclusionesDeContingente, leerCertificadosDeContingente } = require('../contingentes/medidasContingente');

const FICHEROS = {
  medidas: 'duties import 01-99.xlsx',
  exportacion: 'duties export 01-99.xlsx',
  exclusiones: 'measure exclusions.xlsx',
  condiciones: 'measure conditions.xlsx',
  areas: 'geographical areas composition.xlsx',
  certificados: 'box 44 codes of the sad.xlsx',
  codigosAdicionales: 'additional codes descriptions.xlsx'
};
// Menos medidas que estas indica un fichero incompleto: no se sustituye nada.
const MINIMO_DE_MEDIDAS = 5000;
const MINIMO_DE_CONTINGENTES = 5000;
// En diciembre de 2026 hay unas 22.600 medidas antidumping y antisubvencion.
const MINIMO_DE_DEFENSA = 5000;
const TAMANO_DE_LOTE = 2000;
// De exportacion solo se cargan las que LUCI comprueba al presentar el AES; las
// demas (licencias, sanciones de salida) se consultan en el Arancel Integrado.
const TIPOS_DE_EXPORTACION = ['777'];
// Sube cuando cambia lo que se guarda: obliga a recargar aunque el mes sea el mismo.
const FORMATO = 4;

const etiquetaDeMes = (mes) => `${mes.anio}-${String(mes.mes).padStart(2, '0')}`;

/**
 * Ficheros del mes mas reciente que los tenga todos. Si `yaCargado(mes)` dice
 * que ese mes ya esta en Mongo, no descarga nada.
 */
async function ficherosDeControles({ yaCargado = () => false, ...opciones } = {}) {
  for (const mes of await circabc.mesesPublicados(opciones)) {
    const hijos = await circabc.hijos(mes.id, opciones);
    const buscar = (nombre) => hijos.find((f) => !f.carpeta && f.name.toLowerCase() === nombre);
    const hallados = Object.fromEntries(Object.entries(FICHEROS).map(([k, nombre]) => [k, buscar(nombre)]));
    if (!Object.values(hallados).every(Boolean)) continue;
    if (yaCargado(etiquetaDeMes(mes))) return { mes: etiquetaDeMes(mes), omitido: true };
    const contenido = {};
    for (const [k, fichero] of Object.entries(hallados)) contenido[k] = await circabc.descargar(fichero.id, opciones);
    return { mes: etiquetaDeMes(mes), ...contenido };
  }
  throw new Error('CIRCABC: ningún mes tiene todos los ficheros de medidas de control');
}

/** Documentos a guardar a partir de los ficheros (calculo puro). */
function prepararControles(ficheros, { fecha = new Date() } = {}) {
  const filasDeExclusiones = leerPrimeraHoja(ficheros.exclusiones);
  const filasDeMedidas = leerPrimeraHoja(ficheros.medidas);
  const exclusiones = leerExclusiones(filasDeExclusiones);
  const medidas = [
    ...leerMedidasControl(filasDeMedidas, { fecha }),
    ...leerMedidasControl(leerPrimeraHoja(ficheros.exportacion), { fecha, flujo: 'export', tipos: TIPOS_DE_EXPORTACION })
  ]
    .map((m) => ({ ...m, excluidos: exclusiones[claveDeMedida(m)] || [] }));
  const contingentes = leerMedidasContingente(filasDeMedidas, {
    fecha,
    exclusiones: leerExclusionesDeContingente(filasDeExclusiones),
    certificados: leerCertificadosDeContingente(leerPrimeraHoja(ficheros.condiciones))
  });
  const areas = leerAreas(leerPrimeraHoja(ficheros.areas));
  const todos = leerDescripciones(leerPrimeraHoja(ficheros.certificados), 'ES');
  const citados = new Set(medidas.flatMap((m) => m.condiciones.flatMap((g) => g.certificados)));
  const certificados = Object.fromEntries([...citados].filter((c) => todos[c]).map((c) => [c, todos[c]]));
  const usados = new Set(contingentes.map((m) => m.codigoAdicional).filter(Boolean));
  const nombres = leerDescripcionesCodigosAdicionales(leerPrimeraHoja(ficheros.codigosAdicionales), { fecha });
  const codigosAdicionales = Object.fromEntries([...usados].filter((c) => nombres.has(c)).map((c) => [c, nombres.get(c)]));
  return { medidas, contingentes, areas, certificados, codigosAdicionales, certificadosSinDescripcion: [...citados].filter((c) => !todos[c]).sort() };
}

/** Carga el lote nuevo y despues quita el anterior: la coleccion nunca queda vacia. */
async function sustituir(Modelo, documentos, lote) {
  for (let i = 0; i < documentos.length; i += TAMANO_DE_LOTE) {
    await Modelo.insertMany(documentos.slice(i, i + TAMANO_DE_LOTE).map((d) => ({ ...d, lote })), { ordered: false });
  }
  await Modelo.deleteMany({ lote: { $ne: lote } });
}

/**
 * Descarga y carga las medidas de control. Si el mes ya esta cargado no hace
 * nada (salvo `forzar`).
 *
 * @returns {Promise<{ omitido?: boolean, mes: string, medidas?: number, areas?: number, certificados?: number }>}
 */
async function sincronizarControles({
  TaricControlMeasure, TaricReference, TaricQuotaMeasure = require('../../../models/TaricQuotaMeasure'), descargar = ficherosDeControles, preparar = prepararControles, ahora = new Date(), forzar = false
} = {}) {
  const meta = await TaricReference.findOne({ clase: 'meta', codigo: 'controles' }).lean();
  const ficheros = await descargar({ yaCargado: (mes) => !forzar && meta?.datos?.mes === mes && meta.datos.formato === FORMATO });
  const { mes } = ficheros;
  if (ficheros.omitido) return { omitido: true, mes };
  // Si al mes nuevo le falta algun fichero se ofrece el anterior: no se vuelve atras.
  if (!forzar && meta?.datos?.mes > mes) return { omitido: true, mes: meta.datos.mes };

  const { medidas, contingentes, areas, certificados, codigosAdicionales = {}, certificadosSinDescripcion = [] } = preparar(ficheros, { fecha: ahora });
  if (medidas.length < MINIMO_DE_MEDIDAS) {
    throw new Error(`Solo ${medidas.length} medidas de control en el fichero de ${mes}: no se sustituye lo cargado`);
  }

  if (contingentes && contingentes.length < MINIMO_DE_CONTINGENTES) {
    throw new Error(`Solo ${contingentes.length} medidas de contingente en el fichero de ${mes}: no se sustituye lo cargado`);
  }

  const defensa = contingentes?.filter((m) => DEFENSA.has(m.tipo)).length;
  if (contingentes && defensa < MINIMO_DE_DEFENSA) {
    throw new Error(`Solo ${defensa} medidas antidumping y antisubvención en el fichero de ${mes}: no se sustituye lo cargado`);
  }

  if (!medidas.some((m) => m.flujo === 'export')) {
    logger.warn(`[TARIC] El fichero de exportación de ${mes} no trae ninguna medida ${TIPOS_DE_EXPORTACION.join(', ')}: el AES no pedirá el certificado de deforestación`);
  }

  const lote = `${mes}@${ahora.toISOString()}`;
  await sustituir(TaricControlMeasure, medidas, lote);
  if (contingentes) await sustituir(TaricQuotaMeasure, contingentes, lote);

  await TaricReference.deleteMany({ clase: { $in: ['area', 'certificado', 'codigoAdicional'] } });
  await TaricReference.insertMany([
    ...Object.entries(areas).map(([codigo, miembros]) => ({ clase: 'area', codigo, miembros })),
    ...Object.entries(certificados).map(([codigo, descripcion]) => ({ clase: 'certificado', codigo, descripcion })),
    ...Object.entries(codigosAdicionales).map(([codigo, descripcion]) => ({ clase: 'codigoAdicional', codigo, descripcion }))
  ], { ordered: false });

  const datos = {
    mes, formato: FORMATO, lote, actualizado: ahora, medidas: medidas.length, contingentes: contingentes?.length, defensa, codigosAdicionales: Object.keys(codigosAdicionales).length, areas: Object.keys(areas).length,
    certificados: Object.keys(certificados).length, certificadosSinDescripcion
  };
  await TaricReference.updateOne({ clase: 'meta', codigo: 'controles' }, { $set: { datos } }, { upsert: true });
  logger.info(`[TARIC] Medidas de control de ${mes} cargadas: ${medidas.length} medidas, ${datos.areas} grupos de países, ${datos.certificados} certificados`);
  return { mes, medidas: medidas.length, areas: datos.areas, certificados: datos.certificados };
}

// Carpeta «Dual use codes» de las tablas de correlacion del TARIC en CIRCABC.
const CARPETA_DOBLE_USO = 'c3d06bd7-6ef0-4771-bbd7-f92b976ae9a0';
// Menos codigos que estos indica una tabla incompleta: no se sustituye nada.
const MINIMO_DE_CODIGOS_DOBLE_USO = 1000;

/** Tabla de doble uso mas reciente publicada; si `yaCargado(id)` no la descarga. */
async function ficheroDobleUso({ yaCargado = () => false, ...opciones } = {}) {
  const tablas = (await circabc.hijos(CARPETA_DOBLE_USO, opciones))
    .filter((f) => !f.carpeta && /dual use/i.test(f.name) && /\.xlsx$/i.test(f.name))
    .sort((a, b) => String(b.modificado || '').localeCompare(String(a.modificado || '')) || b.name.localeCompare(a.name));
  const reciente = tablas[0];
  if (!reciente) throw new Error('CIRCABC: no hay ninguna tabla de doble uso publicada');
  if (yaCargado(reciente.id)) return { id: reciente.id, nombre: reciente.name, omitido: true };
  return { id: reciente.id, nombre: reciente.name, contenido: await circabc.descargar(reciente.id, opciones) };
}

/**
 * Carga la tabla de correlacion de doble uso. Si la publicada ya esta cargada
 * no hace nada (salvo `forzar`).
 */
async function sincronizarDobleUso({ TaricReference, descargar = ficheroDobleUso, leer = (contenido) => leerDobleUso(leerPrimeraHoja(contenido)), ahora = new Date(), forzar = false } = {}) {
  const meta = await TaricReference.findOne({ clase: 'meta', codigo: 'dobleUso' }).lean();
  const fichero = await descargar({ yaCargado: (id) => !forzar && meta?.datos?.id === id });
  if (fichero.omitido) return { omitido: true, tabla: fichero.nombre };

  const tabla = leer(fichero.contenido);
  const codigos = Object.keys(tabla);
  if (codigos.length < MINIMO_DE_CODIGOS_DOBLE_USO) {
    throw new Error(`Solo ${codigos.length} códigos en la tabla de doble uso «${fichero.nombre}»: no se sustituye lo cargado`);
  }
  await TaricReference.deleteMany({ clase: 'dobleUso' });
  for (let i = 0; i < codigos.length; i += TAMANO_DE_LOTE) {
    await TaricReference.insertMany(
      codigos.slice(i, i + TAMANO_DE_LOTE).map((codigo) => ({ clase: 'dobleUso', codigo, datos: { entradas: tabla[codigo] } })),
      { ordered: false }
    );
  }
  await TaricReference.updateOne(
    { clase: 'meta', codigo: 'dobleUso' },
    { $set: { datos: { id: fichero.id, tabla: fichero.nombre, codigos: codigos.length, actualizado: ahora } } },
    { upsert: true }
  );
  logger.info(`[TARIC] Tabla de doble uso cargada: «${fichero.nombre}», ${codigos.length} códigos`);
  return { tabla: fichero.nombre, codigos: codigos.length };
}

module.exports = {
  sincronizarControles, prepararControles, ficherosDeControles, FICHEROS, MINIMO_DE_MEDIDAS,
  sincronizarDobleUso, ficheroDobleUso, MINIMO_DE_CODIGOS_DOBLE_USO
};
