/**
 * Normativa que el asistente respondia mal de memoria (UAT por IA, 26/Dic/2026):
 * reglamentos derogados, franquicias suprimidas o importes cambiados.
 *
 * Cada entrada se comprobo en su fuente oficial el 26/12/2026. No anadir nada
 * sin fuente: el asistente lo da por cierto frente a lo que recuerda.
 */
const { ADICIONALES } = require('../../config/regimenesH1');

const COMPROBADA_EL = '26/12/2026';

const NORMATIVA_VIGENTE = Object.freeze([
  {
    tema: 'Traslados de residuos',
    texto: 'Reglamento (UE) 2024/1157, aplicable desde el 21/05/2026; deroga el 1013/2006, que solo sigue rigiendo los traslados cuya notificación acusó recibo la autoridad de destino antes de esa fecha.',
    fuente: 'http://data.europa.eu/eli/reg/2024/1157/oj (arts. 85 y 86)'
  },
  {
    tema: 'Umbrales del delito de contrabando',
    texto: 'Regla general, 150.000 euros. 50.000 euros para bienes del patrimonio histórico, géneros estancados o prohibidos, especies CITES y material de defensa o doble uso. 15.000 euros para las labores del tabaco. Sin importe mínimo para drogas, armas, explosivos y demás casos del artículo 2.3.',
    fuente: 'https://www.boe.es/buscar/act.php?id=BOE-A-1995-26836 (LO 12/1995, art. 2)'
  },
  {
    tema: 'Regímenes 95 y 96',
    texto: '95: inclusión de mercancías de la Unión en un régimen de depósito distinto del aduanero sin haber pagado el IVA ni, en su caso, los impuestos especiales. 96: igual, con uno de los dos (IVA o impuestos especiales) pagado y el otro en suspensión.',
    fuente: 'http://data.europa.eu/eli/reg_impl/2015/2447/oj (anexo B)'
  },
  {
    tema: 'Tipo de declaración adicional (11 02)',
    texto: 'A normal; B simplificada ocasional; C simplificada habitual; D, E y F, las mismas A, B y C presentadas antes de la presentación de las mercancías; X complementaria de B y E; Y complementaria general o periódica de C y F; U complementaria recapitulativa de C y F; Z complementaria general o periódica y V recapitulativa tras la inscripción en los registros del declarante (EIDR).',
    fuente: 'http://data.europa.eu/eli/reg_impl/2015/2447/oj (anexo B)'
  },
  {
    tema: 'Plazo de la declaración complementaria',
    texto: 'Global: 10 días desde el levante. Periódica o recapitulativa: 10 días desde el final del período, que no puede pasar de un mes natural. Si no nace deuda aduanera, hasta 30 días desde el levante. Prórroga justificada, con un máximo de 120 días desde el levante.',
    fuente: 'http://data.europa.eu/eli/reg_del/2015/2446/oj (art. 146)'
  },
  {
    tema: 'Inscripción en los registros del declarante (EIDR)',
    texto: 'No se autoriza para el despacho a libre práctica de mercancías exentas de IVA por el artículo 143.1 d) de la Directiva 2006/112/CE (regímenes 42 y 63).',
    fuente: 'http://data.europa.eu/eli/reg_del/2015/2446/oj (art. 150.3)'
  },
  {
    tema: 'Zona franca',
    texto: 'Es un régimen especial de depósito (art. 210 b). Las mercancías se consideran incluidas en él al introducirlas en la zona, salvo que ya estén en otro régimen, o al ultimarse el tránsito (art. 245.3).',
    fuente: 'http://data.europa.eu/eli/reg/2013/952/oj'
  },
  {
    tema: 'Envíos de hasta 150 euros',
    texto: 'La franquicia arancelaria de 150 euros está suprimida desde el 01/07/2026. Del 01/07/2026 al 01/07/2028 se aplica un derecho de 3 euros por artículo en las ventas a distancia en envíos de hasta 150 euros.',
    fuente: 'http://data.europa.eu/eli/reg/2026/382/oj'
  },
  {
    tema: 'Origen preferencial UE-Chile',
    texto: 'Desde el 01/02/2025 (Acuerdo Comercial Interino) ya no se admiten el EUR.1 ni la declaración en factura. Vale la declaración de origen del exportador (código U123) o el conocimiento del importador. El exportador de la UE debe estar registrado en REX por encima de 6.000 euros. Validez: 12 meses.',
    fuente: 'https://trade.ec.europa.eu/access-to-markets/es/content/acuerdo-comercial-interino-ue-chile'
  },
  {
    tema: 'Precintas de bebidas derivadas',
    texto: 'Las bebidas derivadas que circulan fuera del régimen suspensivo llevan precinta. Exentos: envases de hasta 0,5 litros con graduación de hasta 8 % vol. y envases de hasta 1 decilitro de cualquier graduación (una miniatura de 5 cl no la necesita; una botella de 70 cl, sí).',
    fuente: 'https://www.boe.es/buscar/act.php?id=BOE-A-1995-18266 (RD 1165/1995, art. 26)'
  },
  {
    tema: 'Certificados veterinarios de exportación',
    texto: 'Los de productos de origen animal los expiden los veterinarios oficiales de los Servicios de Inspección Veterinaria en Frontera, que dependen funcionalmente del Ministerio de Agricultura.',
    fuente: 'https://www.boe.es/buscar/doc.php?id=BOE-A-2014-13621 (RD 993/2014, art. 6.1)'
  }
]);

/** Pendencias del despacho provisional, del catalogo de regimenes adicionales de LUCI. */
const pendencias = () => ADICIONALES
  .filter((a) => /^9/.test(a.codigo) && a.nota)
  .map((a) => `${a.codigo}: ${a.descripcion}`)
  .join('; ');

const bloqueNormativaVigente = () => [
  `NORMATIVA COMPROBADA EN FUENTE OFICIAL EL ${COMPROBADA_EL} (prevalece sobre lo que recuerdes; cita la fuente cuando la uses):`,
  ...NORMATIVA_VIGENTE.map((n) => `- ${n.tema}: ${n.texto} Fuente: ${n.fuente}`),
  `- Regímenes adicionales de pendencia en el H1 (catálogo de LUCI): ${pendencias()}.`,
  'Para lo que no esté en esta lista, si no tienes certeza de que un plazo, importe, código o reglamento siga vigente, dilo y pide comprobarlo en la fuente oficial.'
].join('\n');

module.exports = { NORMATIVA_VIGENTE, bloqueNormativaVigente };
