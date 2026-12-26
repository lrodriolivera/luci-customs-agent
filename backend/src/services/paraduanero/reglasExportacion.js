/**
 * Controles paraduaneros de una partida en EXPORTACION. Los de entrada
 * (REACH, CPNP, seguridad de productos, RoHS...) no proceden.
 */
const { reglaDe, empiezaPor } = require('./codigos');
const { farmaciaExportacion, esVeterinario } = require('./farmaciaExterior');
const { certificacionSanidadExterior } = require('./sanidadExportacion');

// Orden PRE/847/2016, anexo (certificacion veterinaria de exportacion, RD
// 993/2014). `parcial`: los «ex» de la Orden, segun lleven origen animal.
// https://www.boe.es/buscar/act.php?id=BOE-A-2016-5341
const VETERINARIOS = [
  { prefijos: ['01', '02', '03', '04', '0502', '0504', '0506', '0507', '0508', '0511', '1501', '1502', '1503', '1504', '1505', '1506', '151610', '16', '2301', '3101', '3501', '3502', '3503', '3504', '4101', '4102', '4103', '4104', '4105', '4106'] },
  { prefijos: ['0505', '0510', '1517', '1518', '1522', '1901', '1902', '1905', '2004', '2005', '2104', '2105', '2309'], parcial: true }
];

function certificacionVeterinaria(codigo) {
  const regla = reglaDe(codigo, VETERINARIOS);
  if (!regla) return null;
  return {
    controlType: 'MAPA',
    subType: 'veterinary',
    reason: 'Exportación de animales o productos de origen animal (RD 993/2014 y Orden PRE/847/2016)',
    documents: [{
      code: 'CERT-EXP-MAPA',
      name: 'Certificado veterinario de exportación del MAPA (CEXGAN) o comunicación de no intervención',
      mandatory: !regla.parcial
    }],
    inspection: false,
    notes: regla.parcial
      ? 'Solo si contiene productos de origen animal. El modelo de certificado depende del país de destino.'
      : 'El modelo de certificado depende del país de destino.'
  };
}

// Destinos que la AEAT excluye del control veterinario a la exportacion (medida
// VEX-VETEX) de la 3002 42. Arancel Integrado, consultado el 26/12/2026.
const SIN_CONTROL_VETERINARIO = ['XC', 'XL', 'AD', 'IS', 'LI', 'NO', 'CH', 'SM'];

/**
 * Orden PRE/847/2016, anexo, capitulo 30: vacunas veterinarias (3002 30, hoy 3002 42)
 * y medicamentos de las partidas 3003 y 3004 «destinados a uso veterinario».
 * Tramite: nota informativa del MAPA de 6/10/2022 sobre medicamentos veterinarios.
 * https://www.mapa.gob.es/es/ganaderia/temas/comercio-exterior-ganadero/notainformativaexportacionmedicamentos06-10-22_tcm30-631223.pdf
 */
function medicamentosVeterinarios(good, destino) {
  if (!esVeterinario(good.taricCode, good.description) || SIN_CONTROL_VETERINARIO.includes(destino)) return null;
  return {
    controlType: 'MAPA',
    subType: 'veterinary',
    reason: 'Exportación de medicamentos veterinarios (RD 993/2014 y Orden PRE/847/2016, capítulo 30)',
    documents: [{
      code: 'CEXGAN-MED-VET',
      name: 'Anexo C para la aduana, solicitado en CEXGAN, o certificado sanitario de exportación si lo pide el país de destino',
      mandatory: true
    }],
    inspection: false,
    notes: 'Lo tramita Sanidad Animal (MAPA), que comprueba el registro del medicamento en la AEMPS. Solo hay certificado sanitario si el país de destino lo exige.'
  };
}

function certificacionFitosanitaria(codigo) {
  if (!empiezaPor(codigo, ['06', '07', '08', '10', '12', '44'])) return null;
  return {
    controlType: 'MAPA',
    subType: 'phytosanitary',
    reason: 'Exportación de vegetales: el país de destino puede exigir certificado fitosanitario',
    documents: [{ code: 'N851', name: 'Certificado Fitosanitario', mandatory: false }],
    inspection: false,
    notes: 'Lo decide la normativa del país de destino: consúltela antes de presentar.'
  };
}

function reglasExportacion(good, { destino } = {}) {
  return [
    certificacionVeterinaria(good.taricCode),
    certificacionFitosanitaria(good.taricCode),
    medicamentosVeterinarios(good, destino),
    certificacionSanidadExterior(good.taricCode, destino),
    farmaciaExportacion(good.taricCode, good.description)
  ].filter(Boolean);
}

module.exports = { reglasExportacion };
