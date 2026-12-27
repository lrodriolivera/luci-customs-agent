/**
 * Restricciones de una operacion que hay que mirar antes de calcular nada:
 * sanciones del pais de origen o de destino, residuos y prohibiciones de entrada.
 *
 * Las medidas de importacion salen del TARIC sincronizado (`controlesPara`). Para
 * exportar no hay medidas por codigo en LUCI: se dice que no se ha comprobado y
 * se remite a la fuente.
 */
const logger = require('../config/logger');
const { controlesPara } = require('./taric/controles/controlesOficiales');

/**
 * Paises con medidas restrictivas de la UE. Textos consolidados consultados el
 * 26/12/2026 en publications.europa.eu:
 *  - total: no se despacha salvo las excepciones del reglamento.
 *  - sectorial: afecta a muchos codigos; decide la medida del TARIC de cada uno.
 *  - parcial: solo a mercancias o personas concretas; al resto no se le exige nada.
 */
const PAISES_SANCIONADOS = {
  KP: { level: 'total', nombre: 'Corea del Norte', norma: 'Reglamento (UE) 2017/1509' },
  IR: { level: 'sectorial', nombre: 'Irán', norma: 'Reglamento (UE) n.º 267/2012' },
  RU: { level: 'sectorial', nombre: 'Rusia', norma: 'Reglamento (UE) n.º 833/2014' },
  BY: { level: 'sectorial', nombre: 'Bielorrusia', norma: 'Reglamento (CE) n.º 765/2006' },
  // CELEX 02012R0036-20260520: el Reglamento (UE) 2025/1098 levanto las sanciones economicas.
  SY: {
    level: 'parcial', nombre: 'Siria', norma: 'Reglamento (UE) n.º 36/2012',
    alcance: 'material de represión interna y de vigilancia, armas, bienes culturales sirios y personas o entidades incluidas en las listas'
  },
  // CELEX 02017R2063-20251217, arts. 2 a 8.
  VE: {
    level: 'parcial', nombre: 'Venezuela', norma: 'Reglamento (UE) 2017/2063',
    alcance: 'armas, material de represión interna y de vigilancia, y personas o entidades incluidas en las listas'
  },
  // CELEX 02013R0401-20260429.
  MM: {
    level: 'parcial', nombre: 'Myanmar', norma: 'Reglamento (UE) n.º 401/2013',
    alcance: 'armas, material de represión interna y de vigilancia, productos de doble uso para uso militar, y personas o entidades incluidas en las listas'
  }
};

const ACCION = { total: 'block_operation', sectorial: 'check_measures', parcial: 'check_scope' };

// Medidas dirigidas a un pais sancionado que NO son sanciones: sanidad vegetal y
// control reforzado de alimentos.
const BASES_NO_SANCION = new Set(['Regulation 2072/19', 'Regulation 1793/19']);

// Partidas cuyo texto en la nomenclatura es de desperdicios, desechos o residuos.
// El TARIC les aplica la medida 755 (Reglamento (UE) 2024/1157, desde el 21/5/2026).
const PARTIDAS_DE_RESIDUOS = new Set([
  '3825', '3915', '4004', '4707', '6310', '7112', '7204', '7404', '7503', '7602', '7802', '7902', '8002', '8549'
]);

const PAISES_UE = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU',
  'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'
]);

const soloDigitos = (codigo) => String(codigo || '').replace(/\D/g, '');

/** Sanciones de un pais, sin mirar la mercancia. */
function sancionDePais(pais) {
  const s = PAISES_SANCIONADOS[String(pais || '').trim().toUpperCase()];
  if (!s) return { sanctioned: false };
  return {
    sanctioned: true,
    country: String(pais).trim().toUpperCase(),
    nombre: s.nombre,
    level: s.level,
    reason: s.level === 'parcial'
      ? `${s.nombre}: sanciones limitadas a ${s.alcance} (${s.norma})`
      : `${s.nombre}: ${s.level === 'total' ? 'embargo de la ONU y de la UE' : 'sanciones de la UE por mercancías'} (${s.norma})`,
    norma: s.norma,
    action: ACCION[s.level]
  };
}

const esResiduo = (codigo) => PARTIDAS_DE_RESIDUOS.has(soloDigitos(codigo).slice(0, 4));

/**
 * Patata de siembra: entrada prohibida desde terceros paises, excepto Suiza.
 * Reglamento de Ejecucion (UE) 2019/2072, anexo VI, punto 15 (CELEX 02019R2072-20261015).
 */
function esPatataDeSiembraProhibida(codigo, origen) {
  return soloDigitos(codigo).startsWith('070110') && !!origen && origen !== 'CH' && !PAISES_UE.has(origen);
}

/**
 * Medidas de control del TARIC para un codigo y un origen, o null si no se han
 * podido consultar (sin base de datos o sin sincronizar): no saber no es «no hay».
 */
async function medidasDelTaric(codigo, origen) {
  if (require('mongoose').connection.readyState !== 1) return null;
  try {
    const consulta = await controlesPara(codigo, origen);
    return consulta.fuente ? consulta.medidas : null;
  } catch (error) {
    logger.warn(`[Restricciones] No se pudieron consultar las medidas del TARIC de ${codigo}: ${error.message}`);
    return null;
  }
}

/** Medidas que son sanciones dirigidas a ese pais. */
function medidasDeSancion(medidas, pais) {
  return medidas.filter((m) => m.ambito?.origen === pais && !BASES_NO_SANCION.has(m.baseLegal));
}

const certificadosDe = (medida) => [...new Set((medida.condiciones || []).flatMap((g) => g.certificados.map((c) => c.codigo)))];

const aviso = (severity, code, message) => ({ severity, code, message });
const documento = (code, name, reason) => ({ code, name, mandatory: true, reason });

/** Sancion sectorial al importar: decide lo que el TARIC recoge para el codigo. */
function evaluarImportacionSectorial(sancion, codigo, medidas, r) {
  if (medidas === null) {
    r.bloquea = true;
    r.alerts.push(aviso('critical', 'SANCTIONS',
      `${sancion.reason}. No se han podido consultar las medidas del TARIC para ${codigo}: compruébelas antes de despachar.`));
    return;
  }
  const propias = medidasDeSancion(medidas, sancion.country);
  if (!propias.length) {
    r.warnings.push(aviso('medium', 'SANCTIONS_NO_MEASURE',
      `${sancion.reason}. El TARIC no recoge ninguna restricción por sanciones para ${codigo} con este origen; compruebe que las partes no están en las listas de personas sancionadas.`));
    return;
  }
  r.bloquea = true;
  for (const m of propias) {
    const norma = m.sancion?.norma || m.baseLegal;
    const certificados = certificadosDe(m);
    r.alerts.push(aviso('critical', 'SANCTIONS', certificados.length
      ? `Importación de ${codigo} restringida por sanciones (${norma}): prohibida salvo que se acredite una de las excepciones o autorizaciones previstas.`
      : `Importación de ${codigo} prohibida por sanciones (${norma}).`));
    r.documentos.push(certificados.length
      ? documento(certificados.join(' / '), `Excepción o autorización del ${norma}: uno de ${certificados.join(', ')}. Sin ella no se puede despachar`, m.nombre)
      : documento(null, `No se puede despachar: importación prohibida (${norma})`, m.nombre));
  }
}

function evaluarSancion(sancion, tipo, codigos, medidasPorCodigo, r) {
  if (sancion.level === 'parcial') {
    r.warnings.push(aviso('medium', 'SANCTIONS_SCOPE',
      `${sancion.reason}. Al resto de mercancías no se les exige autorización por este motivo.`));
    return;
  }
  if (sancion.level === 'total') {
    r.bloquea = true;
    r.embargo = true;
    r.alerts.push(aviso('critical', 'SANCTIONS', sancion.reason));
    r.documentos.push(documento(null, `No se puede despachar: ${sancion.reason}, salvo las excepciones del propio reglamento`, sancion.reason));
    return;
  }
  if (tipo === 'export') {
    r.bloquea = true;
    r.alerts.push(aviso('critical', 'SANCTIONS',
      `Sin comprobar: LUCI no sabe si la exportación de ${codigos.join(', ') || 'esta mercancía'} está prohibida por las sanciones a ${sancion.nombre}, porque no tiene las medidas de exportación por código. ${sancion.reason}. Que no salga una prohibición no significa que se pueda exportar: consulte en el TARIC las medidas de exportación del código antes de seguir.`));
    r.documentos.push(documento(null, `Pendiente de comprobar por usted: si el ${sancion.norma} prohíbe exportar ${codigos.join(', ') || 'la mercancía'} o exige autorización`, sancion.reason));
    return;
  }
  for (const codigo of codigos) evaluarImportacionSectorial(sancion, codigo, medidasPorCodigo.get(codigo), r);
}

function evaluarMercancias(operation, codigos, medidasPorCodigo, r) {
  const importa = operation.type === 'import';
  for (const codigo of codigos) {
    if (esResiduo(codigo)) {
      r.bloquea = true;
      r.alerts.push(aviso('high', 'WASTE',
        `${codigo} es un código de residuos: su traslado está sujeto al Reglamento (UE) 2024/1157. Según el residuo, exige notificación y autorización previas por escrito o el documento de información del anexo VII.`));
      r.documentos.push(documento('C669 / C670 / C672',
        'Traslado de residuos (Reglamento (UE) 2024/1157): notificación y movimiento (C669 y C670) o información del anexo VII (C672)', 'Residuos'));
    }
    if (!importa) continue;
    if (esPatataDeSiembraProhibida(codigo, operation.originCountry)) {
      r.bloquea = true;
      r.prohibidos.push(codigo);
      const texto = 'la patata de siembra tiene prohibida la entrada en la Unión desde terceros países, excepto Suiza (Reglamento de Ejecución (UE) 2019/2072, anexo VI, punto 15)';
      r.alerts.push(aviso('critical', 'PROHIBITED', `${codigo}: ${texto}.`));
      r.documentos.push(documento(null, `No se puede despachar: ${texto}`, 'Sanidad vegetal'));
    }
    if (PAISES_SANCIONADOS[operation.originCountry]) continue;
    for (const m of (medidasPorCodigo.get(codigo) || []).filter((x) => x.prohibicion)) {
      r.bloquea = true;
      r.prohibidos.push(codigo);
      r.alerts.push(aviso('critical', 'PROHIBITED',
        `El TARIC recoge una prohibición de importación para ${codigo} con origen ${operation.originCountry} (${m.sancion?.norma || m.baseLegal}).`));
    }
  }
}

/**
 * Evalua una operacion.
 * @returns {Promise<{ sanctions: object|null, bloquea: boolean, embargo: boolean,
 *   alerts: object[], warnings: object[], documentos: object[], prohibidos: string[] }>}
 */
async function evaluarRestricciones(operation) {
  const r = { sanctions: null, bloquea: false, embargo: false, alerts: [], warnings: [], documentos: [], prohibidos: [] };
  const codigos = [...new Set((operation.goods || []).map((g) => g?.taricCode).filter(Boolean))];
  const paises = operation.type === 'export'
    ? [operation.destinationCountry, operation.originCountry]
    : [operation.originCountry];
  const sanciones = [...new Set(paises)].map(sancionDePais).filter((s) => s.sanctioned);

  const medidasPorCodigo = new Map();
  if (operation.type === 'import') {
    for (const codigo of codigos) medidasPorCodigo.set(codigo, await medidasDelTaric(codigo, operation.originCountry));
  }

  r.sanctions = sanciones[0] || null;
  for (const s of sanciones) evaluarSancion(s, operation.type, codigos, medidasPorCodigo, r);
  evaluarMercancias(operation, codigos, medidasPorCodigo, r);
  return r;
}

module.exports = { evaluarRestricciones, sancionDePais, esResiduo, esPatataDeSiembraProhibida };
