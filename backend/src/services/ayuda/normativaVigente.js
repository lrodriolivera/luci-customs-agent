/**
 * Normativa que el asistente respondia mal de memoria (UAT por IA, 26/Dic/2026):
 * reglamentos derogados, franquicias suprimidas o importes cambiados.
 *
 * Cada entrada se comprobo en su fuente el 26 o el 27/12/2026. No anadir nada
 * sin fuente: el asistente lo da por cierto frente a lo que recuerda.
 */
const { ADICIONALES } = require('../../config/regimenesH1');

const COMPROBADA_EL = '27/12/2026';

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
    texto: 'Solo se autoriza para despacho a libre práctica, depósito aduanero, importación temporal, destino final, perfeccionamiento activo y pasivo, exportación y reexportación (art. 150.2): el tránsito no está en la lista, así que no se aplica al tránsito. Tampoco se autoriza para el despacho a libre práctica de mercancías exentas de IVA por el artículo 143.1 d) de la Directiva 2006/112/CE (regímenes 42 y 63, art. 150.3).',
    fuente: 'http://data.europa.eu/eli/reg_del/2015/2446/oj (art. 150, apartados 2 y 3)'
  },
  {
    tema: 'Modificación (rectificación) e invalidación de la declaración en aduana',
    texto: 'Rectificación: artículo 173 del CAU (el 172 es la admisión). No se permite si la aduana ya ha comunicado que va a examinar las mercancías, ha comprobado la inexactitud de los datos o ha dado el levante, salvo la solicitud posterior al levante del artículo 173.3, dentro de los tres años desde la admisión. Invalidación: artículo 174 del CAU; tras el levante, solo en los casos del artículo 148 del Reglamento Delegado (UE) 2015/2446.',
    fuente: 'http://data.europa.eu/eli/reg/2013/952/oj (arts. 172 a 174) y http://data.europa.eu/eli/reg_del/2015/2446/oj (art. 148)'
  },
  {
    tema: 'Estatus OEA al modificar un H1 en la AEAT',
    texto: 'En una predeclaración, si al presentarla el importador y el representante o declarante eran OEA, deben seguir siéndolo en cualquier modificación; si no lo eran, no pueden pasar a serlo. Tampoco se pueden modificar la aduana de presentación, el número de partidas ni el tipo de declaración, ni, en general, el declarante o representante.',
    fuente: 'https://sede.agenciatributaria.gob.es/static_files/Sede/Tema/Aduanas/adu_electronica/info/guias_tecnicas/InfCAUGENERAL.pdf (Información complementaria H1 v3.26, separata 12)'
  },
  {
    tema: 'Métodos secundarios de valoración en aduana',
    texto: 'Artículo 74 del CAU. Orden: mercancías idénticas, mercancías similares, método deductivo y valor calculado (letras a) a d) del apartado 2); si ninguno sirve, último recurso (apartado 3). El deductivo y el calculado se invierten si lo pide el declarante: esa regla está en el artículo 74.1, segundo párrafo, no en el 74.2.',
    fuente: 'http://data.europa.eu/eli/reg/2013/952/oj (art. 74)'
  },
  {
    tema: 'Operaciones mínimas (origen no preferencial)',
    texto: 'Artículo 34 del Reglamento Delegado (UE) 2015/2446: no confieren origen, entre otras, la conservación, las operaciones simples de selección, lavado o troceado, los cambios de embalaje, la presentación en juegos, el etiquetado, el simple montaje de partes ni la combinación de varias de ellas. Cita el artículo 34 al responder. En el origen preferencial manda la lista de operaciones insuficientes de cada acuerdo.',
    fuente: 'http://data.europa.eu/eli/reg_del/2015/2446/oj (art. 34)'
  },
  {
    tema: 'Elementos neutros (origen)',
    texto: 'Origen no preferencial: artículo 36 del Reglamento Delegado (UE) 2015/2446; no se tiene en cuenta el origen de la energía y el combustible, las instalaciones y el equipo, las máquinas y herramientas, ni los materiales que no entran en la composición final. Origen preferencial: se aplica la norma de elementos neutros del acuerdo correspondiente. Distingue siempre de qué origen se trata y cita el artículo 36 para el no preferencial.',
    fuente: 'http://data.europa.eu/eli/reg_del/2015/2446/oj (art. 36)'
  },
  {
    tema: 'Exportación sin confirmación de salida',
    texto: 'A los 90 días del levante sin noticia de la salida, la aduana de exportación puede pedir al declarante la fecha y la aduana de salida (artículo 335 del Reglamento de Ejecución (UE) 2015/2447, que también enumera las pruebas alternativas). A los 150 días sin información ni pruebas de la salida, puede invalidar la declaración (artículo 248.2 del Reglamento Delegado (UE) 2015/2446). Las dos son facultades de la aduana, no efectos automáticos.',
    fuente: 'http://data.europa.eu/eli/reg_impl/2015/2447/oj (art. 335) y http://data.europa.eu/eli/reg_del/2015/2446/oj (art. 248)'
  },
  {
    tema: 'Origen preferencial UE-Japón',
    texto: 'La prueba es la comunicación (o declaración) sobre el origen que hace el exportador en la factura u otro documento comercial con el texto del anexo 3-D, o el conocimiento del importador; no hay EUR.1. Puede hacerse antes, durante o después de la exportación. Vale 12 meses desde que se hace y sirve para un envío o para varios de productos idénticos dentro de un período de hasta 12 meses. El exportador de la UE se identifica con su número REX y el japonés con su Japan Corporate Number.',
    fuente: 'http://data.europa.eu/eli/dec/2018/1907/oj (Acuerdo UE-Japón, arts. 3.16 a 3.18) y guía de la Comisión https://taxation-customs.ec.europa.eu/system/files/2019-12/eu-japan-epa-guidance-statements-on-origin.pdf'
  },
  {
    tema: 'Destino final (régimen 44)',
    texto: 'Exige autorización (artículo 254 del CAU). Códigos de la Unión: N990 (autorización de destino final), C990 (buques y plataformas) y D019 (destino particular con medida antidumping o compensatoria); se declaran como autorización, no como documento de la casilla 44. La autorización nacional es 1503 (en Canarias, también 1501 o 1502) y va como documento de la partida. El C601 es de perfeccionamiento activo, no de destino final.',
    fuente: 'https://sede.agenciatributaria.gob.es/static_files/Sede/Tema/Aduanas/adu_electronica/info/guias_tecnicas/InfCAUGENERAL.pdf (Información complementaria H1 v3.26, separatas 4 y 5)'
  },
  {
    tema: 'Importación con impuestos especiales en régimen suspensivo',
    texto: 'Régimen 07 si no se pagan ni el IVA ni los impuestos especiales, y 45 si solo se paga uno de los dos (por ejemplo, IVA pagado e impuestos especiales en suspensión), con entrada en un depósito distinto del aduanero. El 4071 es otra cosa: mercancía que sale de un depósito aduanero. Adicional F06 para la circulación en suspensión desde el lugar de importación. La circulación la inicia un expedidor registrado, con documento administrativo electrónico. En el H1 se declaran el 5004 (CAE del depósito fiscal o fábrica) y el 5016 (CAE del expedidor registrado), siempre los dos juntos, y la clave «S» en el código del impuesto especial.',
    fuente: 'http://data.europa.eu/eli/reg_impl/2015/2447/oj (anexo B), https://www.boe.es/buscar/act.php?id=BOE-A-1992-28741 (Ley 38/1992, arts. 4.16 y 16.3 f) y https://sede.agenciatributaria.gob.es/Sede/aduanas/novedades/2024/noviembre/28/validaciones-referidas-declaracion-importacion-precau-cau.html'
  },
  {
    tema: 'Documento CITES en la declaración',
    texto: 'Al importar, el código del permiso o certificado CITES en el TARIC es C400. Si la especie no está incluida en CITES, se declara Y900. La ficha del expediente enseña los códigos de la medida oficial de cada partida, en «Medidas de control de la UE (TARIC oficial)».',
    fuente: 'http://data.europa.eu/eli/reg/1997/338/oj y TARIC de la Comisión, medida 710 (certificados C400 e Y900)'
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
  },
  {
    tema: 'Indonesia: del SPG al acuerdo UE-Indonesia',
    texto: 'Desde el 01/01/2027 Indonesia deja de ser beneficiaria del SPG y se aplica provisionalmente el Acuerdo de Asociación Económica Global UE-Indonesia. En el H1: origen preferencial ID, preferencia 300 (320 si es un contingente) y documento U083, comunicación sobre el origen de un exportador registrado en Indonesia (U085 si usa un contingente de origen). La comunicación extendida para el SPG no sirve. La mercancía en tránsito o bajo control aduanero el 01/01/2027 puede acogerse al acuerdo con una comunicación nueva, si se solicita en 12 meses (art. 3.31). El conocimiento del importador, solo desde el 23/12/2027. No caben solicitudes retroactivas del SPG para lo importado antes sin pedir la preferencia.',
    fuente: 'https://sede.agenciatributaria.gob.es/Sede/aduanas/novedades/2026/diciembre/23/aplicacion-provisional-acuerdo-asociacion-economica-2027_.html y http://data.europa.eu/eli/agree_internation/2026/2586/oj'
  },
  {
    tema: 'Acuerdo UE-Mercosur',
    texto: 'El Acuerdo Interino de Comercio se aplica provisionalmente desde el 01/05/2026 con Argentina, Brasil, Paraguay y Uruguay. Prueba de origen: declaración de origen del exportador en la factura u otro documento comercial, válida 12 meses (arts. 3.16 a 3.18); no es un EUR.1. En la importación en la UE también vale, de forma transitoria, un certificado de origen (anexo 3-D). La preferencia depende del código: compruébala en el TARIC.',
    fuente: 'http://data.europa.eu/eli/notice/2026/868/oj y http://data.europa.eu/eli/agree_internation/2026/184/oj'
  },
  {
    // Los cuatro tipos: sin A y P, el asistente deducia que el CHED-P no existe.
    // Tipos leidos el 27/12/2026 en legislation.gov.uk (art. 40): EUR-Lex no respondia.
    tema: 'Documento sanitario común de entrada (DSCE, CHED): los cuatro tipos',
    texto: 'DSCE-A (CHED-A): animales. DSCE-P (CHED-P): productos de origen animal y demás productos del artículo 47.1 b) del Reglamento (UE) 2017/625. DSCE-D (CHED-D): piensos y alimentos de origen NO animal sujetos a controles oficiales reforzados. DSCE-PP (CHED-PP): vegetales y productos vegetales sujetos a control fitosanitario. Una misma mercancía puede necesitar los dos. Las judías frescas de Kenia (0708 20) figuraban en el anexo I del Reglamento 2019/1793 por residuos de plaguicidas; la lista cambia: comprueba en el TARIC si el código y el origen piden el C678.',
    fuente: 'http://data.europa.eu/eli/reg_impl/2019/1715/oj (art. 40) y http://data.europa.eu/eli/reg_impl/2019/1793/oj (anexo I)'
  },
  {
    tema: 'Ácido sulfúrico (2807)',
    texto: 'No figura en el Reglamento (UE) 649/2012 (PIC), consolidado a 01/10/2026: no lleva notificación de exportación PIC por esa norma. Sí es precursor de drogas de categoría 3 en el comercio con terceros países (Reglamento (CE) 111/2005) y precursor de explosivos restringido, con un límite del 15 % en peso para particulares (Reglamento (UE) 2019/1148).',
    fuente: 'http://data.europa.eu/eli/reg/2012/649/2026-10-01, http://data.europa.eu/eli/reg/2005/111/oj (anexo) y http://data.europa.eu/eli/reg/2019/1148/oj (anexo I)'
  },
  {
    tema: 'Baterías de ion litio sueltas (UN3480) por vía aérea',
    texto: 'Las UN3480 (instrucción de embalaje 965) están prohibidas como carga en aviones de pasajeros, sea cual sea su tamaño, salvo aprobación especial de las autoridades (disposición A201): viajan en avión de carga, con la etiqueta «Cargo Aircraft Only» y un estado de carga máximo del 30 %. No confundir con las embaladas con un equipo o instaladas en él (UN3481).',
    fuente: 'https://www.iata.org/contentassets/05e6d8742b0047259bf3a700bc9d42b9/lithium-battery-guidance-document.pdf (IATA, Battery Guidance Document 2026, basado en las Instrucciones Técnicas de la OACI 2025-2026)'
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
