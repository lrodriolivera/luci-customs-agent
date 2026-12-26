/**
 * Tipos del Impuesto sobre Hidrocarburos por epígrafe de la tarifa 1.ª (suma
 * del tipo general y del especial) y periodo de devengo.
 *
 * Fuentes, consultadas el 26/12/2026:
 * - Ordinarios: Ley 38/1992, art. 50 (https://www.boe.es/buscar/act.php?id=BOE-A-1992-28741).
 * - Temporales de 2026: RDL 7/2026 art. 38, RDL 18/2026 arts. 5-7 y RDL 25/2026
 *   arts. 13-15, con el resultado de la condición del IPC que publica la AEAT en
 *   «Resumen Tipos Impositivos. 2026» (RES_TIPOSIH26.xlsx):
 *   https://sede.agenciatributaria.gob.es/Sede/impuestos-especiales-medioambientales/impuestos-especiales-fabricacion/hidrocarburos/medidas-tributarias-combatir-crisis-energetica-medio.html
 * - Enero de 2027: RDL 49/2026 art. 1 (BOE-A-2026-26787).
 *
 * Pasado el último periodo se aplican los ordinarios y se avisa: LUCI no sabe si
 * la rebaja se ha prorrogado.
 */
const ORDINARIOS = {
  '1.1': 505.79, '1.2.1': 503.92, '1.2.2': 472.69, '1.3': 379, '1.4': 96.71, '1.5': 17,
  '1.6': 57.47, '1.8': 15, '1.9': 1.15, '1.10.1': 0.65, '1.10.2': 0.15, '1.11': 378, '1.12': 78.71
};

const EPIGRAFES = {
  '1.1': { nombre: 'Gasolinas con plomo', unidad: '€/1000 litros' },
  '1.2.1': { nombre: 'Gasolinas sin plomo de 98 I.O. o más', unidad: '€/1000 litros' },
  '1.2.2': { nombre: 'Las demás gasolinas sin plomo', unidad: '€/1000 litros' },
  '1.3': { nombre: 'Gasóleos para uso general', unidad: '€/1000 litros' },
  '1.4': { nombre: 'Gasóleos con tipo reducido', unidad: '€/1000 litros' },
  '1.5': { nombre: 'Fuelóleos', unidad: '€/tonelada' },
  '1.6': { nombre: 'GLP para uso general', unidad: '€/tonelada' },
  '1.8': { nombre: 'GLP para usos distintos del carburante', unidad: '€/tonelada' },
  '1.9': { nombre: 'Gas natural para uso general', unidad: '€/gigajulio' },
  '1.10.1': { nombre: 'Gas natural para usos distintos del carburante', unidad: '€/gigajulio' },
  '1.10.2': { nombre: 'Gas natural para usos profesionales', unidad: '€/gigajulio' },
  '1.11': { nombre: 'Queroseno para uso general', unidad: '€/1000 litros' },
  '1.12': { nombre: 'Queroseno para usos distintos del carburante', unidad: '€/1000 litros' }
};

// Solo los epígrafes cuyo tipo difiere del ordinario en cada periodo.
const REBAJAS = [
  { desde: '2026-03-22', hasta: '2026-06-30', norma: 'Real Decreto-ley 7/2026', tipos: { '1.2.1': 359, '1.2.2': 359, '1.3': 330, '1.4': 21, '1.5': 15, '1.8': 0, '1.10.1': 0.3, '1.12': 0 } },
  { desde: '2026-07-01', hasta: '2026-07-31', norma: 'Real Decreto-ley 18/2026', tipos: { '1.2.1': 353.92, '1.2.2': 322.69, '1.3': 229, '1.4': 39.93, '1.5': 15.5, '1.8': 3.75, '1.10.1': 0.39, '1.12': 19.68 } },
  { desde: '2026-08-01', hasta: '2026-08-31', norma: 'Real Decreto-ley 18/2026', tipos: { '1.2.1': 403.92, '1.2.2': 372.69, '1.3': 279, '1.4': 21, '1.5': 15, '1.8': 7.5, '1.10.1': 0.48, '1.12': 0 } },
  { desde: '2026-09-01', hasta: '2026-09-30', norma: 'Real Decreto-ley 18/2026', tipos: { '1.2.1': 453.92, '1.2.2': 422.69, '1.3': 179, '1.4': 21, '1.5': 15, '1.8': 11.25, '1.10.1': 0.56, '1.12': 0 } },
  { desde: '2026-10-01', hasta: '2026-11-30', norma: 'Real Decreto-ley 25/2026', tipos: { '1.2.1': 303.92, '1.2.2': 272.69, '1.3': 179, '1.4': 21, '1.5': 15, '1.12': 0 } },
  { desde: '2026-12-01', hasta: '2026-12-31', norma: 'Real Decreto-ley 25/2026', tipos: { '1.2.1': 303.92, '1.2.2': 272.69, '1.3': 179, '1.4': 21, '1.5': 15, '1.8': 0, '1.12': 0 } },
  { desde: '2027-01-01', hasta: '2027-01-31', norma: 'Real Decreto-ley 49/2026', tipos: { '1.2.1': 353.92, '1.2.2': 322.69, '1.3': 179, '1.4': 21, '1.5': 15, '1.8': 0, '1.12': 0 } }
];
const ULTIMA_FECHA_COMPROBADA = REBAJAS[REBAJAS.length - 1].hasta;

/**
 * Epígrafe que corresponde al código NC según las definiciones del art. 49 y la
 * tarifa 2.ª del art. 50. `fijo`: la ley lo asigna «con independencia de su
 * destino», así que no lo cambia el tipo de producto elegido en pantalla.
 * @param {string} codigo
 * @returns {{ epigrafe: string, subcategoria: string, fijo?: boolean, tarifa2?: string } | null}
 */
function epigrafeDelCodigo(codigo) {
  const nc = String(codigo || '').replace(/\D/g, '').slice(0, 8);
  const n = Number(nc.padEnd(8, '0'));
  const entre = (a, b) => nc.length === 8 && n >= a && n <= b;
  if (nc === '27101249') return { epigrafe: '1.2.1', subcategoria: 'GASOLINE' };
  if (['27101241', '27101245'].includes(nc)) return { epigrafe: '1.2.2', subcategoria: 'GASOLINE' };
  if (['27101231', '27101250', '27101251', '27101259'].includes(nc)) return { epigrafe: '1.1', subcategoria: 'GASOLINE', fijo: true };
  if (['27101211', '27101215', '27101221', '27101225', '27101270', '27101290'].includes(nc)) return { epigrafe: '1.1', subcategoria: 'OTHER_LIGHT_OILS', fijo: true, tarifa2: '2.8' };
  if (['27101921', '27101925'].includes(nc)) return { epigrafe: '1.11', subcategoria: 'KEROSENE' };
  if (['27101911', '27101915', '27101929'].includes(nc)) return { epigrafe: '1.11', subcategoria: 'OTHER_MEDIUM_OILS', fijo: true, tarifa2: '2.9' };
  if (entre(27101931, 27101948) || entre(27102011, 27102019)) return { epigrafe: '1.3', subcategoria: 'DIESEL' };
  if (entre(27101951, 27101968) || entre(27102031, 27102039)) return { epigrafe: '1.5', subcategoria: 'FUEL_OIL' };
  if (entre(27101971, 27101999) || nc === '27102090') return { epigrafe: '1.5', subcategoria: 'HEAVY_OILS', fijo: true, tarifa2: '2.11' };
  if (entre(27109100, 27109900)) return { epigrafe: '1.5', subcategoria: 'WASTE_OILS', fijo: true, tarifa2: '2.20' };
  if (['27111100', '27112100'].includes(nc)) return { epigrafe: '1.9', subcategoria: 'NATURAL_GAS', fijo: true };
  if (entre(27111200, 27111900)) return { epigrafe: '1.6', subcategoria: 'LPG', fijo: true };
  return null;
}

/** Fecha de hoy en España, AAAA-MM-DD. */
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());

/**
 * Tipo del epígrafe en la fecha de devengo.
 * @param {string} epigrafe
 * @param {string} [fecha] AAAA-MM-DD; hoy si falta
 * @returns {{ tipo: number, ordinario: number, fecha: string, rebaja: object|null, sinComprobar: boolean }}
 */
function tipoVigente(epigrafe, fecha = hoy()) {
  const ordinario = ORDINARIOS[epigrafe];
  const periodo = REBAJAS.find((r) => fecha >= r.desde && fecha <= r.hasta);
  const rebajado = periodo?.tipos[epigrafe];
  return {
    tipo: rebajado ?? ordinario,
    ordinario,
    fecha,
    rebaja: rebajado === undefined ? null : { norma: periodo.norma, desde: periodo.desde, hasta: periodo.hasta },
    sinComprobar: fecha > ULTIMA_FECHA_COMPROBADA
  };
}

module.exports = { EPIGRAFES, ORDINARIOS, REBAJAS, ULTIMA_FECHA_COMPROBADA, epigrafeDelCodigo, tipoVigente, hoy };
