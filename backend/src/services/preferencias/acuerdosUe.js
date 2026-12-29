/**
 * Acuerdos preferenciales de la UE que Preferencias no conocia: para estos paises
 * contestaba «No hay acuerdos preferenciales» aunque el acuerdo existe.
 *
 * Fuentes: AEAT, «Acuerdos preferenciales y uniones aduaneras» (Acuerdos_UE.pdf) para
 * la relacion de paises y la base legal; Access2Markets y la guia de la Comision del
 * acuerdo con Mercosur (abril de 2026) para la prueba de origen y su validez.
 * Consultadas el 29/12/2026. La validez solo se pone si la fuente la da.
 *
 * El tipo preferencial no esta aqui: lo da siempre la AEAT para el codigo y el origen.
 */
const EUR1_O_DECLARACION = 'Certificado EUR.1 o declaración de origen en factura (exportador autorizado, o cualquier exportador si el envío no supera 6.000 EUR)';
const REGISTRADO_O_6000 = 'Declaración de origen de un exportador registrado, o de cualquier exportador si el envío no supera 6.000 EUR';
const VALIDEZ_POR_COMPROBAR = 'el plazo que fije el protocolo de origen del acuerdo; compruébelo';

const NOMBRE_ESA = 'Acuerdo interino de Asociación Económica UE-África Oriental y Meridional';
const BASE_ESA = 'Decisión 2012/196/CE (DOUE L 111 de 24-4-2012), protocolo 1, modificado por la Decisión 1/2020 (DOUE L 93 de 27-3-2020)';

const acuerdo = (datos) => ({
  type: 'FTA',
  proofValidity: VALIDEZ_POR_COMPROBAR,
  originRules: { general: 'Product-specific rules' },
  documentRequired: true,
  ...datos
});
const conCertificado = (datos) => acuerdo({ certificate: EUR1_O_DECLARACION, proofKind: 'certificate', ...datos });
const conDeclaracion = (datos) => acuerdo({ proofKind: 'exporter_declaration', ...datos });

const ACUERDOS_UE = {
  'EU-MERCOSUR': conDeclaracion({
    name: 'Acuerdo Interino de Comercio UE-Mercosur',
    countries: ['AR', 'BR', 'UY', 'PY'],
    certificate: 'Declaración de origen del exportador (arts. 3.16 y 3.17); de forma transitoria, también un certificado de origen (anexo 3-D)',
    legalBasis: 'Acuerdo Interino de Comercio UE-Mercosur (DOUE L 2026/184), aplicado provisionalmente desde el 1-5-2026 (DOUE L 2026/868)',
    proofValidity: '12 meses desde su extensión',
    effectiveDate: '2026-05-01'
  }),
  'EU-ANDEAN': conCertificado({
    name: 'Acuerdo Comercial UE-Colombia, Perú y Ecuador',
    countries: ['CO', 'PE', 'EC'],
    legalBasis: 'Decisión 2012/735/UE (DOUE L 354 de 21-12-2012), anexo II; adhesión de Ecuador (DOUE L 356 de 24-12-2016)',
    effectiveDate: '2013-03-01'
  }),
  'EU-CENTRAL-AMERICA': conCertificado({
    name: 'Acuerdo de Asociación UE-Centroamérica',
    countries: ['GT', 'HN', 'NI', 'SV', 'CR', 'PA'],
    legalBasis: 'Decisión 2012/734/UE (DOUE L 346 de 15-12-2012), anexo II; en vigor el 1-5-2024 (DOUE L 2024/2157)',
    proofValidity: '12 meses desde su expedición',
    effectiveDate: '2013-08-01'
  }),
  'EU-CARIFORUM': conCertificado({
    name: 'Acuerdo de Asociación Económica UE-CARIFORUM',
    // Haiti lo firmo, pero no lo aplica (AEAT): entra por el SPG (EBA).
    countries: ['AG', 'BS', 'BB', 'BZ', 'DM', 'DO', 'GD', 'GY', 'JM', 'KN', 'LC', 'VC', 'SR', 'TT'],
    legalBasis: 'Decisión 2008/805/CE (DOUE L 289 de 30-10-2008), protocolo I',
    proofValidity: '10 meses desde su expedición',
    effectiveDate: '2008-12-29'
  }),
  'EU-SADC': conCertificado({
    name: 'Acuerdo de Asociación Económica UE-SADC',
    countries: ['ZA', 'BW', 'LS', 'SZ', 'NA', 'MZ'],
    legalBasis: 'Decisión (UE) 2016/1623 (DOUE L 250 de 16-9-2016), protocolo 1',
    proofValidity: '10 meses desde su expedición',
    effectiveDate: '2016-10-10'
  }),
  'EU-COTE-DIVOIRE': conDeclaracion({
    name: 'Acuerdo de Asociación Económica preliminar UE-Costa de Marfil',
    countries: ['CI'],
    certificate: REGISTRADO_O_6000,
    exporterThreshold: { eur: 6000, accreditation: 'rex' },
    legalBasis: 'Decisión 2009/156/CE (DOUE L 59 de 3-3-2009) y protocolo 1 (DOUE L 49 de 21-2-2020); pruebas válidas desde el 2-12-2022 (DOUE C 452 de 29-11-2022)',
    effectiveDate: '2016-09-03'
  }),
  'EU-GHANA': conDeclaracion({
    name: 'Acuerdo de Asociación Económica preliminar UE-Ghana',
    countries: ['GH'],
    certificate: REGISTRADO_O_6000,
    exporterThreshold: { eur: 6000, accreditation: 'rex' },
    legalBasis: 'Decisión (UE) 2016/1850 (DOUE L 287 de 21-10-2016) y protocolo 1 (DOUE L 350 de 21-10-2020); pruebas válidas desde el 20-8-2023 (DOUE C 245 de 12-7-2023)',
    effectiveDate: '2016-12-15'
  }),
  'EU-CAMEROON': conCertificado({
    name: 'Acuerdo interino de Asociación Económica UE-África Central (Camerún)',
    countries: ['CM'],
    legalBasis: 'Decisión 2009/152/CE (DOUE L 57 de 28-2-2009); normas de origen del Reglamento (UE) 2016/1076, anexo II',
    effectiveDate: '2014-08-04'
  }),
  // Madagascar y Seychelles ya solo usan exportador registrado: no se les admite el EUR.1.
  'EU-ESA': acuerdo({
    name: NOMBRE_ESA,
    countries: ['MU', 'ZW', 'KM'],
    certificate: 'Compruebe en el acuerdo si se admite el EUR.1 o la declaración en factura',
    proofKind: 'certificate',
    legalBasis: BASE_ESA,
    effectiveDate: '2012-05-14'
  }),
  'EU-ESA-REX': conDeclaracion({
    name: NOMBRE_ESA,
    countries: ['MG', 'SC'],
    certificate: REGISTRADO_O_6000,
    legalBasis: BASE_ESA,
    effectiveDate: '2012-05-14'
  }),
  'EU-PACIFIC': conCertificado({
    name: 'Acuerdo de Asociación interino UE-Estados del Pacífico',
    countries: ['PG', 'FJ', 'WS', 'SB'],
    legalBasis: 'Decisión 2009/729/CE (DOUE L 272 de 16-10-2009), protocolo II',
    effectiveDate: '2009-12-20'
  }),
  'EU-UKRAINE': conCertificado({
    name: 'Acuerdo de Asociación UE-Ucrania',
    countries: ['UA'],
    legalBasis: 'Decisión 2014/295/UE (DOUE L 161 de 29-5-2014), protocolo 1, vinculado al Convenio PEM (DOUE L 2024/401)',
    exporterNote: 'No cubre la mercancía originaria de Crimea y Sebastopol ni de las zonas de Donetsk, Lugansk, Jersón y Zaporiyia que no controla el Gobierno de Ucrania: su importación está prohibida.',
    effectiveDate: '2016-01-01'
  }),
  'EU-GEORGIA': conCertificado({
    name: 'Acuerdo de Asociación UE-Georgia',
    countries: ['GE'],
    legalBasis: 'Decisión 2014/494/UE (DOUE L 261 de 30-8-2014), protocolo I, vinculado al Convenio PEM (DOUE L 381 de 27-10-2021)',
    effectiveDate: '2014-09-01'
  }),
  'EU-MOLDOVA': conCertificado({
    name: 'Acuerdo de Asociación UE-Moldavia',
    countries: ['MD'],
    legalBasis: 'Decisión 2014/492/UE (DOUE L 260 de 30-8-2014), protocolo II, vinculado al Convenio PEM (DOUE L 27 de 8-2-2022)',
    effectiveDate: '2014-09-01'
  }),
  'EU-LEBANON': conCertificado({
    name: 'Acuerdo Euromediterráneo UE-Líbano',
    countries: ['LB'],
    legalBasis: 'Decisión 2006/356/CE (DOUE L 143 de 30-5-2006), protocolo 4',
    effectiveDate: '2006-04-01'
  }),
  'EU-FAROE': conCertificado({
    name: 'Acuerdo UE-Dinamarca e Islas Feroe',
    countries: ['FO'],
    legalBasis: 'Protocolo 3, modificado por las Decisiones 1/2005 (DOUE L 110 de 24-4-2006) y 1/2021 (DOUE L 395 de 9-11-2021)',
    effectiveDate: '1997-01-01'
  }),
  'EEA-LIECHTENSTEIN': conCertificado({
    name: 'Espacio Económico Europeo (Liechtenstein)',
    countries: ['LI'],
    legalBasis: 'Acuerdo EEE, protocolo 4 (DOUE L 321 de 8-12-2005), vinculado al Convenio PEM (DOUE L 246 de 22-9-2022)',
    effectiveDate: '1995-05-01'
  }),
  'EU-NEW-ZEALAND': conDeclaracion({
    name: 'Acuerdo de Libre Comercio UE-Nueva Zelanda',
    countries: ['NZ'],
    certificate: 'Declaración de origen del exportador en factura u otro documento comercial, o conocimiento del importador',
    legalBasis: 'Acuerdo de Libre Comercio UE-Nueva Zelanda (DOUE de 25-3-2024), capítulo de normas de origen',
    effectiveDate: '2024-05-01'
  }),
  'EU-SINGAPORE': conDeclaracion({
    name: 'Acuerdo de Libre Comercio UE-Singapur',
    countries: ['SG'],
    // AEAT: Corea y Singapur solo tienen como prueba la declaracion de origen, no el EUR.1.
    certificate: 'Declaración de origen del exportador en factura u otro documento comercial',
    legalBasis: 'Decisión (UE) 2019/1875 (DOUE L 294 de 14-11-2019), protocolo 1, modificado por la Decisión 1/2022 (DOUE L 27 de 31-1-2023)',
    effectiveDate: '2019-11-21'
  }),
  'EU-ANDORRA': acuerdo({
    name: 'Unión Aduanera UE-Andorra',
    type: 'CU',
    countries: ['AD'],
    certificate: 'T2L (productos industriales, capítulos 25 a 97, unión aduanera) / EUR.1 (productos agrícolas, capítulos 1 a 24)',
    proofKind: 'certificate',
    legalBasis: 'Acuerdo CE-Andorra (DOCE L 374 de 31-12-1990); Decisión 1/99 (agrícolas), modificada por la Decisión 1/2015 (DOUE L 343 de 30-12-2015)',
    effectiveDate: '1991-07-01'
  }),
  'EU-SAN-MARINO': acuerdo({
    name: 'Unión Aduanera UE-San Marino',
    type: 'CU',
    countries: ['SM'],
    certificate: 'T2L (acredita la libre práctica en la unión aduanera, no el origen)',
    proofKind: 'certificate',
    legalBasis: 'Acuerdo de Cooperación y de Unión Aduanera (DOCE L 84 de 28-3-2002); Decisión 1/2010 (DOUE L 156 de 23-6-2010)',
    effectiveDate: '2002-04-01'
  }),
  'EU-CEUTA-MELILLA': conCertificado({
    name: 'Ceuta y Melilla',
    countries: ['XC', 'XL'],
    legalBasis: 'Acta de adhesión de España, protocolo 2, y Reglamento (CE) 82/2001 (normas de origen)',
    effectiveDate: '1986-01-01'
  })
};

module.exports = { ACUERDOS_UE };
