/**
 * Inspeccion y control de calidad comercial del SOIVRE.
 *
 * Orden PRE/3026/2003, anexo en la redaccion de la Orden ECM/1002/2026
 * (BOE-A-2026-19943), en vigor desde el 27/09/2026. Consultado el 26/12/2026.
 * https://www.boe.es/buscar/act.php?id=BOE-A-2003-20151
 *
 * A = importacion, B = exportacion, C y D = solo la indicacion del pais de
 * origen (importacion y exportacion). `condicion` recoge los «ex» de la Orden:
 * el codigo no basta y lo decide la agente.
 */
const { reglaDe } = require('./codigos');

const HORTALIZAS_FRUTAS_Y_ACEITE = [
  { prefijos: ['040721', '040790'], condicion: 'solo huevos con cáscara de gallina, frescos y no para incubar' },
  { prefijos: ['0703'], condicion: 'excepto los de simiente' },
  { prefijos: ['0702', '0704', '0705', '0706', '0707', '0708'] },
  { prefijos: ['07096099'], condicion: 'solo los pimientos tipo Padrón' },
  // Setas y hongos no cultivados y alcaparras van en las listas C y D.
  { prefijos: ['0709'], excepto: ['070951', '070952', '070953', '070954', '070955', '070956', '070959', '07096091', '07096095', '070992', '07099940'] },
  { prefijos: ['071420'] },
  { prefijos: ['07149090'], condicion: 'solo aguaturmas (patacas)' },
  { prefijos: ['0802'], excepto: ['08021110', '080212', '080222', '080232', '080252', '080262', '080270', '080280', '080292', '08029910', '08029990'] },
  { prefijos: ['08031010', '08042010', '0804300090', '0804400010', '08061010', '0807', '0808', '0809', '0810'] },
  { prefijos: ['080450', '0805'], condicion: 'solo frescos; de los cítricos secos se comprueba el origen' },
  { prefijos: ['09109931', '09109933', '1210', '1211908620', '1211908630'] },
  { prefijos: ['1211908690'], condicion: 'solo toronjil, orégano, romero y salvia, frescos o refrigerados' },
  { prefijos: ['121292'], condicion: 'solo algarrobas enteras' },
  { prefijos: ['1509', '1510'] }
];

const LISTA_IMPORTACION = [
  { prefijos: ['0207'] },
  { prefijos: ['03'], condicion: 'excepto peces ornamentales' },
  ...HORTALIZAS_FRUTAS_Y_ACEITE,
  { prefijos: ['08039011', '08039019', '12079991', '530210'] },
  { prefijos: ['1207992010'], condicion: 'solo semillas de cáñamo para siembra' },
  { prefijos: ['160413', '160414', '160419', '160420'], condicion: 'solo conservas de sardina, atún, listado y bonito' }
];

const SOLO_ORIGEN = [
  { prefijos: ['070951', '070952', '070953', '070954', '070955', '070956', '070959'], condicion: 'solo setas y hongos no cultivados' },
  { prefijos: ['07099940', '08021110', '080212', '080222', '080232', '080252', '080262', '080292', '08029910', '08029990', '08031090', '08042090', '080620', '08135031', '08135039', '091020'] },
  { prefijos: ['0813'] }
];
const SOLO_ORIGEN_EXPORTACION = [...SOLO_ORIGEN, { prefijos: ['080390'], condicion: 'solo plátanos maduros o madurados en la Unión' }];

/**
 * @param {string} codigo
 * @param {boolean} exportacion
 * @returns {{ soloOrigen: boolean, condicion?: string } | null}
 */
function calidadComercial(codigo, exportacion) {
  const completa = reglaDe(codigo, exportacion ? HORTALIZAS_FRUTAS_Y_ACEITE : LISTA_IMPORTACION);
  if (completa) return { soloOrigen: false, condicion: completa.condicion };
  const origen = reglaDe(codigo, exportacion ? SOLO_ORIGEN_EXPORTACION : SOLO_ORIGEN);
  return origen ? { soloOrigen: true, condicion: origen.condicion } : null;
}

module.exports = { calidadComercial };
