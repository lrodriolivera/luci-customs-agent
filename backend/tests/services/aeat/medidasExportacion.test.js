/** Medidas del Arancel Integrado que se ensenan en una exportacion (AES-22 a 35). */
const { soloExportacion } = require('../../../src/services/aeat/medidasExportacion');

const medida = (codigo, tipo, descripcion, extra = {}) => ({ codigo, tipo, descripcion, documentos: [], ...extra });

describe('soloExportacion', () => {
  const RESULTADO = {
    existe: true,
    codigo: '0810100000',
    areaGeografica: 'CH',
    medidas: [
      medida('103-APPL', 'ue', 'Derecho terceros países', { derecho: '11,200%' }),
      medida('109-SUPPL', 'ue', 'Unidad suplementaria'),
      medida('142-PREF', 'ue', 'Preferencias arancelarias', { derecho: '0%' }),
      medida('415-Plant', 'ue', 'Control fitosanitario de las importaciones'),
      medida('478-Dual', 'ue', 'Autorización de exportación (doble uso)'),
      medida('COM-COMER', 'nacional', 'DOCUMENTO DE CONTROL COMERCIO SEGURIDAD DE LOS PRODUCTOS. REAL DECRETO 330/2008'),
      medida('FCA-FIT-C', 'nacional', 'Inspección FITOSANITARIA importación e introducción en CANARIAS.'),
      medida('FTN-FITIN', 'nacional', 'Inspección fitosanitaria importación'),
      medida('MAD-MADEF', 'nacional', 'Control a la importación/exportación de material de defensa.'),
      medida('ROS-ROSRO', 'nacional', 'ROSH / RAEE'),
      medida('SIC-SICO', 'nacional', 'Productos psicotrópicos. Precursores de drogas.'),
      medida('SVI-SOVIM', 'nacional', 'Inspección SOIVRE a la importación.'),
      medida('SVX-SOVEX', 'nacional', 'Inspección SOIVRE a la expotación.'),
      medida('TFT-TFITN', 'nacional', 'Tránsito, inspección fitosanitaria.'),
      medida('VEX-VETEX', 'nacional', 'Control VETERINARIO de productos a la EXPORTACIÓN'),
      medida('IVA-IVA', 'iva', 'Impuesto del Valor Añadido', { derecho: '4,000%' })
    ]
  };

  test('deja las de salida y las que no dicen el sentido, y aparta arancel, IVA e inspecciones de entrada', () => {
    const r = soloExportacion(RESULTADO);
    expect(r.medidas.map((m) => m.codigo)).toEqual(['109-SUPPL', '478-Dual', 'MAD-MADEF', 'SIC-SICO', 'SVX-SOVEX', 'VEX-VETEX']);
    expect(r).toMatchObject({ existe: true, operacion: 'export', areaGeografica: 'CH', medidasDeImportacion: 10 });
  });

  test('no toca el resultado original (sale de la cache)', () => {
    soloExportacion(RESULTADO);
    expect(RESULTADO.medidas).toHaveLength(16);
    expect(RESULTADO.operacion).toBeUndefined();
  });
});
