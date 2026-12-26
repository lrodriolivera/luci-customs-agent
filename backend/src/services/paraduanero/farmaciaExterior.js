/**
 * Inspeccion farmaceutica en frontera (AEMPS).
 *
 * Orden SPI/2136/2011, anexo I: codigos sujetos a FARMIN (importacion) y FARMEX
 * (exportacion), con el DOIFE de los anexos III y IV.
 * https://www.boe.es/buscar/act.php?id=BOE-A-2011-13052 (consultada 26/12/2026)
 */
const { empiezaPor } = require('./codigos');

const FARMEX = ['300212', '300214', '300215', '300219', '300220', '30029090', '3003', '3004', '300630', '300660'];
const COSMETICOS = ['3303', '3304', '3305', '3306', '330710', '330720', '330730', '330790', '340111', '340130'];
// Capitulo 90: «solo las partidas indicadas, siempre que se trate de productos
// sanitarios». De laboratorio y de medida, solo los de uso medico.
const SANITARIOS = ['900130', '9018', '9021', '902212', '902213', '902214', '902221'];
const SANITARIOS_SEGUN_USO = ['900110', '900140', '900150', '9003', '9004', '900630', '901320', '9019', '902230', '90229020', '90251120', '90251920', '902720', '902730', '902750', '902780'];

const DOIFE_IMPORT = { code: 'DOIFE-IMPORT', name: 'DOIFE-IMPORT: documento oficial de inspección farmacéutica (importación)', mandatory: true };

function farmaciaImportacion(codigo) {
  if (empiezaPor(codigo, ['30'])) {
    return {
      controlType: 'AEMPS',
      subType: 'pharmaceuticals',
      reason: 'Medicamentos y productos farmacéuticos (Orden SPI/2136/2011)',
      documents: [
        { code: 'AUT-AEMPS', name: 'Autorización de importación AEMPS', mandatory: true },
        DOIFE_IMPORT
      ],
      inspection: true,
      notes: 'Los medicamentos veterinarios los controla además el MAPA.'
    };
  }
  if (empiezaPor(codigo, COSMETICOS)) {
    return {
      controlType: 'AEMPS',
      subType: 'cosmetics',
      reason: 'Cosméticos (Real Decreto 85/2018 y Orden SPI/2136/2011)',
      documents: [
        { code: 'DECL-COSMETICOS', name: 'Declaración responsable de importador de cosméticos ante la AEMPS (RD 85/2018)', mandatory: true },
        DOIFE_IMPORT,
        { code: 'CPNP', name: 'Notificación CPNP', mandatory: true }
      ],
      inspection: false
    };
  }
  const siempre = empiezaPor(codigo, SANITARIOS);
  if (!siempre && !empiezaPor(codigo, SANITARIOS_SEGUN_USO)) return null;
  return {
    controlType: 'AEMPS',
    subType: 'medical_devices',
    reason: siempre
      ? 'Productos sanitarios (Orden SPI/2136/2011, anexo I)'
      : 'Puede ser producto sanitario: la Orden SPI/2136/2011 solo lo incluye si se destina a uso médico',
    documents: [
      { ...DOIFE_IMPORT, mandatory: siempre },
      { code: 'CE-SANITARIO', name: 'Declaración UE de conformidad del producto sanitario', mandatory: siempre }
    ],
    inspection: false,
    notes: siempre ? undefined : 'Compruebe el uso declarado por el fabricante. Si es de laboratorio o industrial, este control no procede.'
  };
}

/**
 * Exportacion: circular AEMPS 1/2025 (notificacion previa en Labofar o
 * autorizacion si el medicamento no esta registrado).
 * https://www.aemps.gob.es/industria-farmaceutica/comercio-exterior/procedimientos-para-la-exportacion/
 */
function farmaciaExportacion(codigo) {
  if (!empiezaPor(codigo, FARMEX)) return null;
  return {
    controlType: 'AEMPS',
    subType: 'pharmaceuticals',
    reason: 'Exportación de medicamentos (Orden SPI/2136/2011)',
    documents: [
      { code: 'EXP-AEMPS', name: 'Notificación previa de exportación (Labofar) o autorización de exportación de la AEMPS', mandatory: true },
      { code: 'DOIFE-EXPORT', name: 'DOIFE-EXPORT: documento oficial de inspección farmacéutica (exportación)', mandatory: true }
    ],
    inspection: true,
    notes: 'Medicamento registrado: notificación al menos 3 días hábiles antes. No registrado: autorización.'
  };
}

module.exports = { farmaciaImportacion, farmaciaExportacion };
