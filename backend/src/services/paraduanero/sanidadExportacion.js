/**
 * Sanidad Exterior en la EXPORTACION de alimentos de origen no animal.
 *
 * Con caracter general no hace falta certificado: solo si lo exige el pais de
 * destino. La respuesta por pais y codigo sale de la «Lista orientativa de paises
 * y productos para los que se requiere Certificado Sanitario de Exportacion» del
 * Ministerio de Sanidad (data/paraduanero/certificadoSanidadExportacion.json).
 * https://www.sanidad.gob.es/areas/sanidadExterior/exportacion/operadores/home.htm
 * Es orientativa: por eso ningun documento se marca como obligatorio.
 */
const { empiezaPor } = require('./codigos');
const lista = require('../../data/paraduanero/certificadoSanidadExportacion.json');
const china = require('../../data/paraduanero/registroChinaCifer.json');
const agrim = require('../../data/paraduanero/agrimMapa.json');

// Alimentos de origen no animal: las partidas que nombra la propia lista y las del
// anexo I de la Orden PJC/756/2024, sin piensos (23) ni tabaco (24).
const ALIMENTOS = [
  ...lista.partidas,
  ...agrim.entradas.map((e) => e.nc).filter((nc) => nc < '23')
];
const BEBIDAS_ALCOHOLICAS = ['2203', '2204', '2205', '2206', '2208'];
const FRESCOS_Y_GRANOS = ['07', '08', '10', '12'];

const CSE = { code: 'CSE-SANIDAD', name: 'Certificado sanitario de exportación de Sanidad Exterior (se pide en SAEXCERT)', mandatory: false };
const CLV = { code: 'CLV', name: 'Certificado de libre venta', mandatory: false };
const EXENCION = { code: 'EXENCION-SANIDAD', name: 'Declaración de exención de controles para la exportación (si el destino no exige el certificado)', mandatory: false };
const CIFER = { code: 'CIFER', name: 'Registro del establecimiento en CIFER (Aduana china) con el aval de Sanidad Exterior', mandatory: false };

const nombrePais = (iso) => new Intl.DisplayNames(['es'], { type: 'region' }).of(iso);

/** Que dice la lista de ese destino para el codigo: { documento, nota } o null si no pide nada. */
function exigenciaDelDestino(codigo, destino) {
  const segunLista = `según la lista orientativa de Sanidad Exterior (versión ${lista.version.split('-').reverse().join('/')})`;
  if (!destino) return { documento: CSE, nota: 'Depende del país de destino, que falta en el expediente o no lleva el código de dos letras: indíquelo.' };
  const pais = lista.entradas[destino];
  if (!pais) return null;
  const nombre = nombrePais(destino);
  const provisional = `${nombre} figura de forma provisional: Sanidad Exterior todavía está evaluando si exige el certificado.`;
  switch (pais.exigencia) {
    case 'todos_salvo_alcohol':
    case 'todos':
      if (pais.exigencia === 'todos_salvo_alcohol' && empiezaPor(codigo, BEBIDAS_ALCOHOLICAS)) return null;
      return { documento: CSE, nota: pais.provisional ? provisional : `${nombre} exige el certificado para los alimentos de origen no animal, ${segunLista}.` };
    case 'codigos':
      if (empiezaPor(codigo, pais.codigos)) return { documento: CSE, nota: `${nombre} exige el certificado para este código, ${segunLista}.` };
      return empiezaPor(codigo, pais.provisionales) ? { documento: CSE, nota: provisional } : null;
    case 'libre_venta':
      return { documento: CLV, nota: `${nombre} no exige certificado sanitario, solo el de libre venta, ${segunLista}.` };
    case 'consultar':
      return { documento: CSE, nota: `En ${nombre} depende del producto: consulte sus requisitos en la lista de Sanidad Exterior o con el importador.` };
    default:
      return null;
  }
}

/** Decretos 248 y 280 de la Aduana china: la lista decide por codigo HS/CIQ de 13 digitos. */
const necesitaRegistroEnChina = (codigo, destino) =>
  destino === 'CN' && empiezaPor(codigo, [...china.subpartidas, ...china.partidasSinLista]);

function certificacionSanidadExterior(codigo, paisDestino) {
  // Un nombre escrito a mano («China») no se puede buscar en la lista: se pide el codigo.
  const destino = /^[A-Z]{2}$/.test(paisDestino || '') ? paisDestino : undefined;
  // 2106: la aduana lo controla antes de exportar; sin certificado, declaracion de exencion.
  // https://www.sanidad.gob.es/areas/sanidadExterior/exportacion/operadores/exentas/home.htm
  const controlaLaAduana = empiezaPor(codigo, ['2106']);
  // Un pais puede exigirlo tambien para aditivos, aromas o envases de alimentos.
  const { codigos = [], provisionales = [] } = lista.entradas[destino] || {};
  if (!empiezaPor(codigo, [...ALIMENTOS, ...codigos, ...provisionales])) return null;
  const exigencia = exigenciaDelDestino(codigo, destino);
  const registro = necesitaRegistroEnChina(codigo, destino);
  if (!exigencia && !controlaLaAduana) return null;
  return {
    controlType: 'SANIDAD',
    subType: 'food_safety',
    reason: 'Exportación de alimentos de origen no animal: Sanidad Exterior certifica solo si lo exige el país de destino',
    documents: [registro && CIFER, exigencia?.documento, controlaLaAduana && EXENCION].filter(Boolean),
    inspection: false,
    notes: [
      registro && 'China solo admite estos productos si el establecimiento está registrado en CIFER; en aceites, especias, harinas, cereales, hortalizas, legumbres y frutos secos, con el aval de Sanidad Exterior. Confirme el código HS/CIQ con el importador.',
      exigencia?.nota,
      controlaLaAduana && 'La partida 2106 puede controlarla la aduana antes de exportar: presente el certificado o la declaración de exención.',
      empiezaPor(codigo, FRESCOS_Y_GRANOS) && 'Si el envío ya lleva certificado fitosanitario del MAPA, confirme con el importador si además le piden este.',
      'Solo si es para uso alimentario. Lo que lleve productos de origen animal lo certifica el MAPA.'
    ].filter(Boolean).join(' ')
  };
}

module.exports = { certificacionSanidadExterior };
