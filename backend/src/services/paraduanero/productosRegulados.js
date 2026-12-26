/**
 * Mercancias con regimen propio que el capitulo del arancel no revela:
 * precursores de explosivos y de drogas, pirotecnia y aparatos usados.
 * Fuentes consultadas el 26/12/2026; se citan en cada bloque.
 */
const { empiezaPor, sinCerosFinales, reglaDe } = require('./codigos');
const drogas = require('../../data/paraduanero/precursoresDrogas.json');

// Reglamento (UE) 2019/1148, anexos I (restringidos) y II (notificables). Texto
// original del DOUE; no se han comprobado modificaciones posteriores.
// https://publications.europa.eu/resource/celex/32019R1148
const PRECURSORES_EXPLOSIVOS = [
  { prefijos: ['280800'], sustancia: 'ácido nítrico', limite: 'más del 3 % p/p' },
  { prefijos: ['284700'], sustancia: 'peróxido de hidrógeno', limite: 'más del 12 % p/p' },
  { prefijos: ['280700'], sustancia: 'ácido sulfúrico', limite: 'más del 15 % p/p' },
  { prefijos: ['290420'], sustancia: 'nitrometano', limite: 'más del 16 % p/p' },
  { prefijos: ['310230'], sustancia: 'nitrato de amonio', limite: '16 % o más de nitrógeno procedente del nitrato de amonio' },
  { prefijos: ['282911'], sustancia: 'clorato de sodio', limite: 'más del 40 % p/p' },
  { prefijos: ['282919'], sustancia: 'clorato de potasio', limite: 'más del 40 % p/p' },
  { prefijos: ['28299010'], sustancia: 'perclorato de potasio o de sodio', limite: 'más del 40 % p/p' },
  { prefijos: ['29336940'], sustancia: 'hexamina' },
  { prefijos: ['291411'], sustancia: 'acetona' },
  { prefijos: ['283421'], sustancia: 'nitrato de potasio' },
  { prefijos: ['310250'], sustancia: 'nitrato de sodio' },
  { prefijos: ['28342980'], sustancia: 'nitrato de calcio' },
  { prefijos: ['310260'], sustancia: 'nitrato de amonio y calcio' },
  { prefijos: ['810430'], sustancia: 'magnesio en polvo' },
  { prefijos: ['760310', '760320'], sustancia: 'aluminio en polvo' }
];

const controlPrecursorExplosivos = (codigo) => {
  const p = reglaDe(codigo, PRECURSORES_EXPLOSIVOS);
  if (!p) return null;
  const alcance = p.limite
    ? `Restringido con ${p.limite} (anexo I): no puede venderse a particulares sin licencia y al cliente profesional se le pide su declaración de uso (art. 8 y anexo IV).`
    : 'Notificable (anexo II).';
  return {
    controlType: 'INTERIOR',
    subType: 'explosive_precursors',
    reason: `Precursor de explosivos: ${p.sustancia} (Reglamento (UE) 2019/1148)`,
    documents: p.limite ? [{ code: 'DECL-CLIENTE', name: 'Declaración de uso del cliente (anexo IV del Reglamento (UE) 2019/1148)', mandatory: false }] : [],
    inspection: false,
    notes: `${alcance} Las transacciones sospechosas, pérdidas y robos se comunican en 24 horas.`
  };
};

const esDrogaDe = (codigo, codigos) => codigos.some((c) => empiezaPor(codigo, [sinCerosFinales(c)]));

/** Reglamento (CE) n.º 111/2005: art. 20 (importacion, L135) y art. 12 (exportacion, X035). */
const controlPrecursorDrogas = (codigo, { exportacion, destino }) => {
  const listas = drogas.exportacion.filter((l) => esDrogaDe(codigo, l.codigos));
  const conAutorizacionDeEntrada = esDrogaDe(codigo, drogas.importacion);
  if (listas.length === 0 && !conAutorizacionDeEntrada) return null;
  const base = {
    controlType: 'AEAT',
    subType: 'drug_precursors',
    reason: 'Precursor de drogas (Reglamentos (CE) n.º 273/2004 y n.º 111/2005)',
    inspection: false
  };
  // 3824: mezclas; el codigo no dice si llevan la sustancia catalogada.
  const esMezcla = empiezaPor(codigo, ['3824']);
  if (!exportacion) {
    return conAutorizacionDeEntrada
      ? {
          ...base,
          documents: [{ code: 'L135', name: 'Autorización de importación de precursores', mandatory: !esMezcla }],
          notes: 'La autorización de importación se pide para las sustancias de la categoría 1 (art. 20).'
        }
      : { ...base, documents: [], notes: 'Sustancia catalogada sin autorización de importación en el TARIC. Compruebe el registro del operador y la vigilancia de transacciones.' };
  }
  if (listas.length === 0) return null;
  const obligatoria = listas.some((l) => !l.destinos || (destino && l.destinos.includes(destino)));
  if (!obligatoria && destino) {
    return { ...base, documents: [], notes: `El TARIC no exige autorización de exportación para el destino ${destino}. Vigile las transacciones sospechosas.` };
  }
  return {
    ...base,
    documents: [{ code: 'X035', name: 'Autorización de exportación de precursores', mandatory: obligatoria && !esMezcla }],
    notes: obligatoria
      ? 'La exportación necesita autorización previa (art. 12).'
      : 'La autorización depende del país de destino, que falta en el expediente: indíquelo.'
  };
};

/**
 * Real Decreto 989/2015: art. 147 (importacion: permiso previo de circulacion),
 * 149.2 (el destino aduanero depende de el), 12 (catalogacion) y 144
 * (exportacion, segun la normativa de material de defensa y otro material).
 * https://www.boe.es/buscar/act.php?id=BOE-A-2015-12054
 */
const controlPirotecnia = (codigo, { exportacion }) => {
  if (!empiezaPor(codigo, ['3604'])) return null;
  const base = { controlType: 'INTERIOR', subType: 'pyrotechnics', reason: 'Artículos de pirotecnia (Real Decreto 989/2015)', priority: 'high' };
  return exportacion
    ? { ...base, documents: [], inspection: false, notes: 'La exportación se rige por la normativa de comercio exterior de material de defensa y otro material (art. 144). Confirme con la Intervención de Armas si necesita autorización.' }
    : {
        ...base,
        documents: [
          { code: 'PERMISO-CIRCULACION', name: 'Permiso previo de circulación de la Intervención Central de Armas y Explosivos (RD 989/2015, art. 147)', mandatory: true },
          { code: 'CATALOGACION', name: 'Catalogación del artículo pirotécnico (RD 989/2015, art. 12)', mandatory: true }
        ],
        inspection: true,
        notes: 'Sin el permiso previo de circulación no se puede dar destino aduanero a la mercancía (art. 149.2). El importador debe estar inscrito en el registro (art. 146).'
      };
};

const USADO = /\b(usad[oa]s?|segunda mano|reacondicionad[oa]s?|used|second[- ]hand|refurbished)\b/i;

/**
 * Real Decreto 110/2015, art. 36 y anexo XV: para trasladar aparatos
 * usados y no residuos (RAEE) hay que acreditar que funcionan.
 * https://www.boe.es/buscar/act.php?id=BOE-A-2015-1762
 */
const controlAparatoUsado = (good) => {
  if (!empiezaPor(good.taricCode, ['84', '85', '90']) || !USADO.test(good.description || '')) return null;
  return {
    controlType: 'MITERD',
    subType: 'waste',
    reason: 'Aparato eléctrico o electrónico usado: hay que probar que no es un residuo (Real Decreto 110/2015, art. 36 y anexo XV)',
    documents: [
      { code: 'AEE-FACTURA', name: 'Factura y contrato que indiquen que el aparato se destina a su reutilización y funciona', mandatory: true },
      { code: 'AEE-PRUEBA', name: 'Prueba de evaluación o ensayo de cada aparato', mandatory: true },
      { code: 'AEE-DECLARACION', name: 'Declaración del operador del traslado de que ningún aparato es residuo', mandatory: true }
    ],
    inspection: false,
    notes: 'Las autoridades las piden para no tratar el envío como traslado de residuos. Hay excepciones para devoluciones en garantía y reparaciones entre empresas.'
  };
};

/** Reglamento (UE) 2024/1157: traslados de residuos. Solo la partida de desechos de plastico. */
const controlResiduos = (codigo) => (empiezaPor(codigo, ['3915']) ? {
  controlType: 'MITERD',
  subType: 'waste',
  reason: 'Desechos de plástico (partida 3915): traslado de residuos (Reglamento (UE) 2024/1157)',
  documents: [
    { code: 'C669', name: 'Documento de notificación del traslado de residuos', mandatory: false },
    { code: 'C670', name: 'Documento de movimiento del traslado de residuos', mandatory: false },
    { code: 'C672', name: 'Documento del anexo VII (residuos sin notificación previa)', mandatory: false }
  ],
  inspection: false,
  notes: 'Según el tipo de residuo y el país, se exige la notificación con su documento de movimiento o el anexo VII.'
} : null);

/** Controles que no dependen del sentido de la operacion o lo tienen en cuenta dentro. */
function productosRegulados(good, contexto) {
  const codigo = good.taricCode;
  return [
    controlPrecursorExplosivos(codigo),
    controlPrecursorDrogas(codigo, contexto),
    controlPirotecnia(codigo, contexto),
    controlAparatoUsado(good),
    controlResiduos(codigo)
  ].filter(Boolean);
}

module.exports = { productosRegulados };
