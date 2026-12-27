/** Control CITES: por la medida 710 del TARIC o, sin ella, por partida. */
const { empiezaPor } = require('./codigos');
const { certificadosDe } = require('./medidasUe');

const PREFIJOS_CITES = [
  '0106', // Animales vivos
  '0301', // Peces ornamentales
  '0508', // Coral, conchas
  '1211', // Plantas
  '4103', '4104', // Pieles
  '9601', '9602' // Marfil, hueso
];
const ESPECIE_PROTEGIDA = /cocodrilo|caim[aá]n|alig[aá]tor|pit[oó]n|serpiente|lagarto|varano|iguana|reptil|marfil|elefante|carey|tortuga|\bcoral(es)?\b|caoba|palo (de )?rosa|palisandro|dalbergia|orqu[ií]dea|[eé]bano|crocod|alligator|python|snake|lizard|ivory|tortoiseshell|mahogany|rosewood/i;

/**
 * La medida 710 alcanza capitulos enteros (todo el marroquineria) y la mayoria
 * declara Y900 (especie no incluida). Solo se propone el control si la partida
 * es de las tipicas o la descripcion nombra una especie protegida.
 */
function controlCites(good, { exportacion, consulta }) {
  const nombraEspecie = ESPECIE_PROTEGIDA.test(good.description || '');
  const enMedida710 = exportacion || !consulta ? null : Boolean(certificadosDe(consulta, '710'));
  const procede = enMedida710 === false
    ? false
    : empiezaPor(good.taricCode, PREFIJOS_CITES) || nombraEspecie;
  if (!procede) return null;

  const capitulo = Number(good.taricCode.slice(0, 2));
  const esFlora = (capitulo >= 6 && capitulo <= 14) || (capitulo >= 44 && capitulo <= 48);
  return {
    controlType: 'MITERD',
    subType: esFlora ? 'cites_flora' : 'cites_fauna',
    reason: 'Producto potencialmente CITES',
    documents: exportacion
      ? [{ code: 'C401', name: 'Permiso CITES de exportación o certificado de reexportación', mandatory: true }]
      : [
          { code: 'C400', name: 'Permiso o certificado CITES de importación', mandatory: true },
          { code: 'CITES-ORIGEN', name: 'Permiso CITES de exportación del país de origen', mandatory: true }
        ],
    inspection: true,
    priority: 'critical',
    notes: 'ATENCIÓN: verifique la especie en los anexos CITES. Si no está incluida, declare Y900 y este control no procede.'
  };
}

module.exports = { controlCites };
