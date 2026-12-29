/**
 * Sistemas oficiales de la pantalla de Integraciones y lo que tramita cada uno.
 *
 * Solo la AEAT esta conectada. Hasta diciembre de 2026 VUA, TRACES y NCTS tenian aqui un
 * servicio «simulado» que inventaba MRN, CHED, estados y saldos de garantia: se ha quitado
 * entero. Un sistema sin conexion se dice, no se imita.
 */
const SISTEMAS = [
  {
    code: 'AEAT',
    name: 'Agencia Estatal de Administración Tributaria',
    description: 'Declaraciones de importación, exportación, tránsito y entrada',
    category: 'Aduanas',
    country: 'ES',
    conectado: true
  },
  {
    code: 'VUA',
    name: 'Ventanilla Única Aduanera',
    description: 'Controles de otras autoridades: sanidad, SOIVRE, fitosanitario, veterinario y CITES',
    category: 'Controles',
    country: 'ES',
    conectado: false,
    aviso: 'LUCI no está conectada a la Ventanilla Única Aduanera: los controles se solicitan en su sede.'
  },
  {
    code: 'TRACES',
    name: 'TRACES NT',
    description: 'Documentos sanitarios comunes de entrada (CHED) de la Unión Europea',
    category: 'Sanidad',
    country: 'UE',
    conectado: false,
    aviso: 'LUCI no está conectada a TRACES NT: los CHED se tramitan allí y su número se anota en la declaración.'
  },
  {
    code: 'NCTS',
    name: 'Sistema de tránsito informatizado',
    description: 'Tránsitos de la Unión y tránsito común',
    category: 'Tránsito',
    country: 'UE',
    conectado: false,
    aviso: 'LUCI no se conecta por su cuenta al sistema europeo: los tránsitos se presentan a través de la AEAT, desde el módulo Tránsitos.'
  }
];

const CATALOGO = {
  vua: [
    { name: 'Control SOIVRE', authorities: ['Secretaría de Estado de Comercio'] },
    { name: 'Sanidad exterior', authorities: ['Ministerio de Sanidad'] },
    { name: 'Control fitosanitario', authorities: ['Ministerio de Agricultura, Pesca y Alimentación'] },
    { name: 'Control veterinario', authorities: ['Ministerio de Agricultura, Pesca y Alimentación'] },
    { name: 'Especies protegidas (CITES)', authorities: ['Secretaría de Estado de Comercio'] }
  ],
  traces: [
    { code: 'CHED-A', name: 'Animales vivos' },
    { code: 'CHED-P', name: 'Productos de origen animal' },
    { code: 'CHED-D', name: 'Alimentos y piensos de origen no animal con controles reforzados' },
    { code: 'CHED-PP', name: 'Vegetales y productos vegetales' }
  ],
  ncts: [
    { code: 'T1', name: 'Tránsito externo', description: 'Mercancías que no son de la Unión' },
    { code: 'T2', name: 'Tránsito interno', description: 'Mercancías de la Unión que cruzan un país de tránsito común' },
    { code: 'T2F', name: 'Tránsito interno con territorios fiscales especiales', description: 'Mercancías de la Unión hacia o desde Canarias y territorios similares' }
  ]
};

module.exports = { SISTEMAS, CATALOGO };
