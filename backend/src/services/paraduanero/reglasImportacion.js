/**
 * Controles paraduaneros de una partida en IMPORTACION (o transito), aparte de
 * los del SOIVRE de seguridad y RoHS/RAEE (paraduaneroService).
 *
 * Con el TARIC de la Comision sincronizado mandan sus medidas: 410 (veterinario)
 * y 415 (fitosanitario). Sin el, se decide por la partida y se dice.
 *
 * Certificados: lista oficial «Box 44 codes» del TARIC (CIRCABC, dic. 2026):
 * N853 DSCE-P, C640 DSCE-A, C678 DSCE-D, C085 DSCE-PP, N851 fitosanitario.
 * (C620 es el T2LF y C633 no existe: se pedian por error.)
 */
const { empiezaPor } = require('./codigos');
const { certificadosDe } = require('./medidasUe');
const { farmaciaImportacion } = require('./farmaciaExterior');
const agrim = require('../../data/paraduanero/agrimMapa.json');

const SIN_TARIC = 'Decidido por la partida: sin el TARIC de la Comisión no se ha podido comprobar la medida.';

const DSCE_P = { code: 'N853', name: 'DSCE-P: documento sanitario común de entrada de productos', mandatory: true };
const DSCE_A = { code: 'C640', name: 'DSCE-A: documento sanitario común de entrada de animales', mandatory: true };
const DSCE_D = { code: 'C678', name: 'DSCE-D: documento sanitario común de entrada de alimentos y piensos no animales', mandatory: true };
const DSCE_PP = { code: 'C085', name: 'DSCE-PP: documento sanitario común de entrada de vegetales', mandatory: true };
const CERT_VETERINARIO = { code: 'CERT-SANITARIO', name: 'Certificado Veterinario oficial del país de origen', mandatory: true };
const CERT_FITOSANITARIO = { code: 'N851', name: 'Certificado Fitosanitario', mandatory: true };

const CAPITULOS_VETERINARIOS = ['01', '02', '03', '04', '05', '16'];

function controlVeterinario(good, consulta) {
  const codigo = good.taricCode;
  const esCapitulo = empiezaPor(codigo, CAPITULOS_VETERINARIOS) && !empiezaPor(codigo, ['0501']);
  const esPienso = empiezaPor(codigo, ['23']);
  const certificados = certificadosDe(consulta, '410');
  // El TARIC esta sincronizado y no lleva la medida 410 para este origen (p. ej.
  // queso suizo): no hay control veterinario en frontera.
  if (consulta && !certificados) return null;
  if (!consulta && !esCapitulo && !esPienso) return null;

  const vivo = empiezaPor(codigo, ['01', '0301']);
  const admiteAnimal = certificados ? certificados.includes('C640') : true;
  const seguro = esCapitulo && !empiezaPor(codigo, ['05']);
  const documentos = [vivo && admiteAnimal ? DSCE_A : DSCE_P, CERT_VETERINARIO];
  return {
    controlType: 'MAPA',
    subType: esPienso ? 'animal_feed' : 'veterinary',
    reason: certificados
      ? 'El TARIC aplica control veterinario a este código y origen (medida 410)'
      : 'Animales y productos de origen animal: control veterinario en frontera',
    documents: documentos.map((d) => ({ ...d, mandatory: seguro })),
    inspection: seguro,
    notes: [
      !seguro && 'Solo si contiene productos de origen animal sujetos a control. Si no, declare el código Y que corresponda.',
      !certificados && SIN_TARIC
    ].filter(Boolean).join(' ') || undefined
  };
}

// Reglamento de Ejecucion (UE) 2019/2072, texto original.
// https://publications.europa.eu/resource/celex/32019R2072
// Anexo XI, parte C: sin certificado fitosanitario desde cualquier tercer pais.
const FRUTOS_EXENTOS = ['080430', '08011', '081060', '0803', '080410'];
// Anexo XI, partes A y B: hortalizas y frutas frescas y plantas vivas.
const NO_FRESCOS = ['0710', '0711', '0712', '0713', '0811', '0812', '0813', '0814'];
const FRUTOS_DE_CASCARA = ['0801', '0802'];
const HONGOS = ['070951', '070952', '070953', '070954', '070955', '070956', '070959'];
const SEMILLAS_Y_MADERA = ['10', '12', '44'];

/**
 * ¿La entrada en la Union no lleva certificado fitosanitario? Por exenta (anexo
 * XI, parte C, y Suiza), por no ser fresca, o por prohibida: la patata de
 * siembra no se salva con el certificado.
 */
const sinFitosanitario = ({ taricCode, originCountry }) => originCountry === 'CH' ||
  empiezaPor(taricCode, [...FRUTOS_EXENTOS, ...HONGOS, ...NO_FRESCOS, '070110']);

function controlFitosanitario(good, consulta) {
  const codigo = good.taricCode;
  const base = { controlType: 'MAPA', subType: 'phytosanitary' };
  // Anexo VI, punto 15: patatas de siembra, prohibidas salvo desde Suiza.
  if (empiezaPor(codigo, ['070110']) && good.originCountry !== 'CH') {
    return {
      ...base,
      reason: 'PROHIBIDO: patatas de siembra desde un tercer país distinto de Suiza (Reglamento de Ejecución (UE) 2019/2072, anexo VI, punto 15)',
      documents: [],
      inspection: true,
      priority: 'critical',
      prohibited: true,
      notes: 'La prohibición no se salva con un certificado fitosanitario. No presente la declaración sin confirmarlo con Sanidad Vegetal (MAPA).'
    };
  }
  if (certificadosDe(consulta, '415')) {
    return {
      ...base,
      reason: 'El TARIC aplica control fitosanitario a este código y origen (medida 415)',
      documents: [CERT_FITOSANITARIO, DSCE_PP],
      inspection: true
    };
  }
  if (empiezaPor(codigo, [...FRUTOS_EXENTOS, ...HONGOS]) || good.originCountry === 'CH') return null;
  const fresco = empiezaPor(codigo, ['06', '07', '08']) && !empiezaPor(codigo, NO_FRESCOS);
  if (fresco) {
    const seguro = !empiezaPor(codigo, FRUTOS_DE_CASCARA);
    return {
      ...base,
      reason: 'Vegetales frescos: certificado fitosanitario (Reglamento de Ejecución (UE) 2019/2072, anexo XI)',
      documents: [
        { ...CERT_FITOSANITARIO, mandatory: seguro },
        ...(consulta ? [] : [{ ...DSCE_PP, mandatory: false }])
      ],
      inspection: seguro,
      notes: [
        !seguro && 'Solo los frutos frescos, enteros y con cáscara.',
        !consulta && SIN_TARIC
      ].filter(Boolean).join(' ') || undefined
    };
  }
  if (consulta || !empiezaPor(codigo, SEMILLAS_Y_MADERA)) return null;
  return {
    ...base,
    reason: 'Semillas, granos o madera: puede necesitar certificado fitosanitario',
    documents: [{ ...CERT_FITOSANITARIO, mandatory: false }],
    inspection: false,
    notes: SIN_TARIC
  };
}

/**
 * Orden PJC/756/2024 (en vigor desde el 01/10/2024): los alimentos de origen no
 * animal los controla el MAPA (AGRIM), ya no Sanidad Exterior.
 */
function controlAlimentosNoAnimales(good, consulta) {
  const conDsceD = (consulta?.medidas || []).some((m) => m.condiciones.some((c) => c.certificados.some((x) => x.codigo === 'C678')));
  const entrada = agrim.paisesExceptuados.includes(good.originCountry)
    ? null
    : agrim.entradas.find((e) => empiezaPor(good.taricCode, [e.nc]));
  if (!entrada && !conDsceD) return null;
  return {
    controlType: 'MAPA',
    subType: 'food_safety',
    reason: 'Alimentos de origen no animal: control oficial del MAPA (AGRIM, Orden PJC/756/2024, anexo I)',
    documents: conDsceD ? [DSCE_D] : [],
    inspection: conDsceD,
    notes: entrada?.condicion || 'Solo si se destina al consumo humano o a la industria alimentaria.'
  };
}

/** Orden PJC/756/2024, anexo II: lo unico que sigue en Sanidad Exterior. */
const controlSanidadExterior = (good) => (empiezaPor(good.taricCode, ['0501', '6703', '670420']) ? {
  controlType: 'SANIDAD',
  subType: 'other',
  reason: 'Productos de origen humano: control de Sanidad Exterior (Orden PJC/756/2024, anexo II)',
  documents: [],
  inspection: false,
  notes: 'Solo si es de origen humano.'
} : null);

/** Reglamento (CE) n.º 1907/2006 (REACH). No tiene codigo propio de certificado. */
const controlReach = (good) => (empiezaPor(good.taricCode, ['28', '29', '38']) ? {
  controlType: 'MITERD',
  subType: 'chemicals_reach',
  reason: 'Producto químico: registro REACH y ficha de datos de seguridad (Reglamento (CE) n.º 1907/2006)',
  documents: [
    { code: 'REACH', name: 'Declaración REACH (registro o exención de la sustancia)', mandatory: true },
    { code: 'FDS', name: 'Ficha de datos de seguridad', mandatory: false }
  ],
  inspection: false
} : null);

function reglasImportacion(good, consulta) {
  return [
    controlVeterinario(good, consulta),
    controlFitosanitario(good, consulta),
    controlAlimentosNoAnimales(good, consulta),
    controlSanidadExterior(good),
    farmaciaImportacion(good.taricCode, good.description),
    controlReach(good)
  ].filter(Boolean);
}

module.exports = { reglasImportacion, FRUTOS_EXENTOS, sinFitosanitario };
