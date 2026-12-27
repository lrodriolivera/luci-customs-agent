/**
 * Excise Duties Service (SILICIE System)
 * Servicio para gestión de Impuestos Especiales en España
 * Cubre: Alcohol, Tabaco, Hidrocarburos
 */

const logger = require('../config/logger');
const { EPIGRAFES, ORDINARIOS, ULTIMA_FECHA_COMPROBADA, epigrafeDelCodigo, tipoVigente, hoy } = require('../config/tiposHidrocarburos');

/**
 * Categorías de productos sujetos a Impuestos Especiales
 * Basado en TARIC y legislación española (Ley 38/1992)
 */
const EXCISE_CATEGORIES = {
  ALCOHOL: {
    name: 'Bebidas Alcohólicas',
    taricRanges: [
      { start: '2203', end: '2203', description: 'Cerveza' },
      { start: '2204', end: '2204', description: 'Vino' },
      { start: '2205', end: '2205', description: 'Vermut' },
      { start: '2206', end: '2206', description: 'Otras bebidas fermentadas' },
      { start: '2207', end: '2207', description: 'Alcohol etílico sin desnaturalizar' },
      { start: '2208', end: '2208', description: 'Bebidas espirituosas' }
    ],
    subcategories: {
      BEER: 'Cerveza',
      WINE: 'Vino y bebidas fermentadas',
      INTERMEDIATE: 'Productos intermedios',
      ETHYL_ALCOHOL: 'Alcohol etílico',
      SPIRITS: 'Bebidas derivadas'
    }
  },
  TOBACCO: {
    name: 'Labores del Tabaco',
    taricRanges: [
      {
        start: '2402',
        end: '2402',
        description: 'Cigarros (puros), cigarritos y cigarrillos',
        // Subpartidas del Sistema Armonizado: 2402.10 cigarros y cigarritos, 2402.20 cigarrillos
        subpartidas: { 240210: 'Cigarros (puros) y cigarritos', 240220: 'Cigarrillos' }
      },
      { start: '2403', end: '2403', description: 'Demás tabacos y sucedáneos' }
    ],
    subcategories: {
      CIGARETTES: 'Cigarrillos',
      CIGARS: 'Cigarros (puros) y cigarritos',
      FINE_CUT: 'Picadura para liar',
      OTHER_TOBACCO: 'Demás labores de tabaco'
    }
  },
  HYDROCARBONS: {
    name: 'Hidrocarburos',
    taricRanges: [
      { start: '2701', end: '2701', description: 'Hullas' },
      { start: '2702', end: '2702', description: 'Lignitos' },
      { start: '2710', end: '2710', description: 'Aceites de petróleo' },
      { start: '2711', end: '2711', description: 'Gas de petróleo y demás hidrocarburos gaseosos' },
      { start: '2712', end: '2712', description: 'Vaselina, parafina' },
      { start: '2713', end: '2713', description: 'Coque de petróleo, betún' },
      { start: '2714', end: '2714', description: 'Betunes y asfaltos naturales' },
      { start: '2715', end: '2715', description: 'Mezclas bituminosas' }
    ],
    subcategories: {
      GASOLINE: 'Gasolinas',
      DIESEL: 'Gasóleo',
      KEROSENE: 'Queroseno',
      FUEL_OIL: 'Fuelóleo',
      LPG: 'Gases licuados del petróleo',
      NATURAL_GAS: 'Gas natural',
      COAL: 'Carbón'
    }
  },
  ELECTRICITY: {
    name: 'Electricidad',
    taricRanges: [
      { start: '2716', end: '2716', description: 'Energía eléctrica' }
    ]
  }
};

/**
 * Tarifas de Impuestos Especiales
 * Fuente: Ley 38/1992 y actualizaciones en Ley de Presupuestos
 */
const EXCISE_RATES = {
  // Impuesto sobre el Alcohol y Bebidas Derivadas
  ALCOHOL: {
    // Cerveza: Ley 38/1992 art. 26. Los tipos son POR HECTOLITRO y por epigrafe de
    // grado Plato (salvo los dos primeros, que van por grado alcoholico volumetrico).
    // Antes habia aqui `standard: 0.11 €/litro/grado alcoholico`, una tarifa que no
    // existe en la ley.
    BEER: {
      epigraph1a: 0,     // <= 1,2% vol
      epigraph1b: 2.75,  // > 1,2% y <= 2,8% vol
      epigraph2: 7.48,   // > 2,8% vol y grado Plato < 11
      epigraph3: 9.96,   // grado Plato >= 11 y <= 15
      epigraph4: 13.56,  // grado Plato > 15 y <= 19
      epigraph5: 0.91    // grado Plato > 19: €/hl y POR grado Plato
    },
    // Vino: Ley 38/1992 art. 30 — tranquilos y espumosos a CERO.
    WINE: {
      still: 0,
      sparkling: 0
    },
    // Productos intermedios: Ley 38/1992 art. 34, POR HECTOLITRO. Antes estaban
    // dentro de WINE como `intermediate: 0.85 €/litro`, un tipo que no existe.
    INTERMEDIATE: {
      upTo15: 38.48,  // <= 15% vol
      above15: 64.13  // los demas
    },
    // Alcohol etilico y bebidas derivadas: Ley 38/1992 art. 39 — 958,94 €/hectolitro
    // de alcohol puro, es decir 9,5894 €/litro. Estaba en 10,97 €/L, un 14% por encima
    // del tipo legal. El reducido estaba en 5,485 (la mitad del inflado); el tipo
    // reducido real es el del regimen de cosechero del art. 41: 226,36 €/hl.
    ETHYL_ALCOHOL: {
      standard: 9.5894, // €/litro de alcohol puro (958,94 €/hl, art. 39)
      reduced: 2.2636   // Regimen de cosechero (226,36 €/hl, art. 41)
    },
    // Bebidas derivadas: tributan por el MISMO tipo del art. 39 que el alcohol
    // etilico (958,94 €/hl de alcohol puro = 9,5894 €/L). Estaba en 10,97 €/L, un 14%
    // por encima. `anise: 8.78` era una tarifa aparte para anisados que la ley no
    // recoge: los anisados y el pacharan tributan como cualquier bebida derivada.
    SPIRITS: {
      standard: 9.5894 // €/litro de alcohol puro (958,94 €/hl, art. 39)
    }
  },

  // Impuesto sobre las Labores del Tabaco
  // Labores del tabaco: Ley 38/1992 art. 60, texto vigente consultado en el BOE el
  // 10/Ago/2026. Los ocho valores que habia estaban desfasados —cigarrillos al 55%
  // con 29,25 €/1000 y minimo 188, cigarros al 16,5%, picadura al 45% con 22 €/kg y
  // minimo 175, y "demas labores" al 25%—, ninguno coincidia con la ley.
  TOBACCO: {
    CIGARETTES: {
      specific: 33.50,      // €/1000 cigarrillos (epigrafe 2.b)
      proportional: 0.485,  // 48,5% sobre PVP (epigrafe 2.a)
      minimum: 150.00       // tipo unico minimo €/1000 cigarrillos
    },
    CIGARS: {
      proportional: 0.158,  // 15,8% sobre PVP (epigrafe 1)
      minimum: 47.00        // tipo unico minimo €/1000 unidades
    },
    FINE_CUT: {
      specific: 33.40,      // €/kg (epigrafe 3.b)
      proportional: 0.3768, // 37,68% sobre PVP (epigrafe 3.a)
      minimum: 112.50       // tipo unico minimo €/kg
    },
    OTHER_TOBACCO: {
      proportional: 0.34,   // 34% sobre PVP (epigrafe 4)
      minimum: 30.00        // tipo unico minimo €/kg
    }
  },

  // Impuesto sobre Hidrocarburos: tipos ordinarios del art. 50 por epigrafe
  // (los que se aplican en cada fecha los da `tipoVigente`).
  // Carbon: impuesto propio, art. 84 de la Ley 38/1992.
  HYDROCARBONS: {
    ORDINARY: ORDINARIOS,
    COAL: {
      standard: 0.65 // €/gigajulio
    }
  },

  // Impuesto sobre la Electricidad
  ELECTRICITY: {
    standard: 0.051127, // €/kWh (5.11269632%)
    reduced: 0.5 // Reducción 85% para ciertos usos
  }
};

/**
 * Exenciones y reducciones
 */
const EXEMPTIONS = {
  ALCOHOL: [
    'Producción para uso propio (< 1000 litros/año)',
    'Alcohol completamente desnaturalizado',
    'Uso en hospitales, farmacias (bajo autorización)',
    'Muestras de análisis',
    'Pérdidas inevitables'
  ],
  TOBACCO: [
    'Exportación fuera de UE',
    'Muestras sin valor comercial',
    'Destrucción bajo control'
  ],
  HYDROCARBONS: [
    'Uso distinto de carburante o combustible',
    'Exportación fuera de territorio de aplicación',
    'Navegación aérea (excepto aviación privada)',
    'Navegación marítima (excepto embarcaciones privadas)',
    'Gasóleo profesional (devolución parcial)',
    'Biocombustibles puros'
  ],
  ELECTRICITY: [
    'Autoproducción < 10 MVA',
    'Generación mediante fuentes renovables',
    'Cogeneración alta eficiencia',
    'Producción en Ceuta y Melilla'
  ]
};

/**
 * Detectar si un producto está sujeto a Impuestos Especiales
 */
function detectExciseProduct(taricCode) {
  if (!taricCode || taricCode.length < 4) {
    return { subject: false, category: null };
  }

  const taric4 = taricCode.substring(0, 4);

  for (const [categoryKey, category] of Object.entries(EXCISE_CATEGORIES)) {
    for (const range of category.taricRanges) {
      if (taric4 >= range.start && taric4 <= range.end) {
        return {
          subject: true,
          category: categoryKey,
          categoryName: category.name,
          description: range.subpartidas?.[taricCode.substring(0, 6)] || range.description,
          taricRange: `${range.start}-${range.end}`
        };
      }
    }
  }

  return { subject: false, category: null };
}

/**
 * Determinar el epigrafe de cerveza (Ley 38/1992, art. 26).
 *
 * Los epigrafes 1.a) y 1.b) van por grado alcoholico volumetrico; del 2 al 5 por
 * GRADO PLATO, que mide el extracto seco primitivo del mosto y no es lo mismo que
 * el grado alcoholico. Si no se declara el grado Plato se estima con la relacion
 * usada en la practica cervecera (~2,5 grados Plato por cada grado de alcohol) y se
 * marca como estimado: el importe definitivo exige el grado Plato real, y la ley
 * remite al analisis del producto.
 *
 * @param {number} alcoholContent - Grado alcoholico volumetrico (% vol)
 * @param {number} [platoDegrees] - Grado Plato declarado, si se conoce
 */
function obtenerEpigrafeCerveza(alcoholContent, platoDegrees) {
  const r = EXCISE_RATES.ALCOHOL.BEER;

  if (alcoholContent <= 1.2) {
    return { rate: r.epigraph1a, label: 'Epigrafe 1.a) <= 1,2% vol', plato: null, estimated: false };
  }
  if (alcoholContent <= 2.8) {
    return { rate: r.epigraph1b, label: 'Epigrafe 1.b) > 1,2% y <= 2,8% vol', plato: null, estimated: false };
  }

  const estimated = platoDegrees == null;
  const plato = estimated ? parseFloat((alcoholContent * 2.5).toFixed(1)) : platoDegrees;

  if (plato < 11) {
    return { rate: r.epigraph2, label: 'Epigrafe 2: > 2,8% vol y grado Plato < 11', plato, estimated };
  }
  if (plato <= 15) {
    return { rate: r.epigraph3, label: 'Epigrafe 3: grado Plato 11-15', plato, estimated };
  }
  if (plato <= 19) {
    return { rate: r.epigraph4, label: 'Epigrafe 4: grado Plato 15-19', plato, estimated };
  }
  return { rate: r.epigraph5, label: 'Epigrafe 5: grado Plato > 19', plato, estimated, perPlatoDegree: true };
}

// Real Decreto 1165/1995, art. 26.1 (https://www.boe.es/buscar/act.php?id=BOE-A-1995-18266,
// consultado el 26/12/2026).
const AVISO_PRECINTA = 'Precinta: las bebidas derivadas deben circular con precinta u otra marca fiscal en cada envase (art. 26 del Real Decreto 1165/1995). ' +
  'No la necesitan los envases de hasta 0,5 litros con no más de 8 % vol ni los de hasta 1 decilitro.';
const AVISO_COSECHERO = 'Se aplica el tipo general (art. 39). El tipo reducido del régimen de cosechero (art. 41), propio de la destilación artesanal, no se calcula aquí.';

/**
 * Vinos, vermut y otras bebidas fermentadas (2204, 2205 y 2206) de mas de 1,2 %
 * y hasta 22 % vol: tipo cero (art. 30) si todo el alcohol es de fermentacion y
 * no pasan de 15 % vol; si no, producto intermedio (arts. 31 y 34). El vermut
 * lleva alcohol añadido, asi que se trata como producto intermedio.
 */
function calculateFermentedExcise(taric4, quantity, alcoholContent) {
  const hectolitros = quantity / 100;
  if (alcoholContent <= 15 && taric4 !== '2205') {
    return {
      applicable: true,
      subcategory: 'WINE',
      rate: 0,
      amount: 0,
      calculation: `${hectolitros} hl × 0 €/hl`,
      unit: '€/hl',
      legalBasis: 'Ley 38/1992, art. 30',
      note: 'Sujeto al impuesto a tipo cero (art. 30 de la Ley 38/1992). No es una exención.',
      avisos: ['El tipo cero exige que todo el alcohol proceda de la fermentación. Si lleva alcohol añadido es un producto intermedio (art. 34): 38,48 €/hl hasta 15 % vol.']
    };
  }
  const rate = alcoholContent <= 15
    ? EXCISE_RATES.ALCOHOL.INTERMEDIATE.upTo15
    : EXCISE_RATES.ALCOHOL.INTERMEDIATE.above15;
  const limiteFermentado = alcoholContent <= 15
    ? 'Si todo el alcohol procede de la fermentación, tributa a tipo cero (arts. 27 y 30).'
    : (alcoholContent <= 18 && taric4 !== '2206'
      ? 'Si es un vino de hasta 18 % vol obtenido sin aumento artificial de su graduación y con todo el alcohol de fermentación, tributa a tipo cero (arts. 27.2.b y 30).'
      : null);
  return {
    applicable: true,
    subcategory: 'INTERMEDIATE',
    rate,
    amount: parseFloat((hectolitros * rate).toFixed(2)),
    calculation: `${hectolitros} hl × ${rate} €/hl (producto intermedio)`,
    unit: '€/hl',
    legalBasis: 'Ley 38/1992, art. 34',
    avisos: limiteFermentado ? [limiteFermentado] : []
  };
}

/**
 * Calcular Impuesto sobre Alcohol
 */
function calculateAlcoholExcise(product) {
  const { taricCode, quantity, alcoholContent, price } = product;

  if (!quantity || !alcoholContent) {
    return {
      applicable: false,
      error: 'Se requiere quantity y alcoholContent para productos alcohólicos'
    };
  }

  let rate = 0;
  let subcategory = '';
  let calculation = '';

  const taric4 = taricCode.substring(0, 4);

  // Cerveza (2203). Ley 38/1992 art. 26: tributa POR HECTOLITRO segun epigrafes de
  // grado Plato, NO en €/litro/grado alcoholico. Lo que habia era una tarifa inventada
  // (0,11 €/L/grado) y ademas mal aplicada -`quantity * (alcoholContent/100) * rate`
  // dividia el grado entre 100 cuando la propia tarifa decia ser "por grado"-, asi que
  // ni siquiera cuadraba con el desglose que mostraba: 1.000 L al 5% salian 5,50 EUR
  // cuando esa formula da 550. El importe correcto por el epigrafe 3 es 99,60 EUR.
  if (taric4 === '2203') {
    subcategory = 'BEER';
    const hectolitros = quantity / 100;
    const epigrafe = obtenerEpigrafeCerveza(alcoholContent, product.platoDegrees);

    rate = epigrafe.rate;
    const amount = epigrafe.perPlatoDegree
      ? hectolitros * rate * epigrafe.plato
      : hectolitros * rate;

    calculation = epigrafe.perPlatoDegree
      ? `${hectolitros} hl × ${rate} €/hl/grado Plato × ${epigrafe.plato} grados Plato (${epigrafe.label})`
      : `${hectolitros} hl × ${rate} €/hl (${epigrafe.label})`;

    return {
      applicable: true,
      subcategory,
      rate,
      amount: parseFloat(amount.toFixed(2)),
      calculation,
      unit: epigrafe.perPlatoDegree ? '€/hl/grado Plato' : '€/hl',
      legalBasis: 'Ley 38/1992, art. 26',
      epigraph: epigrafe.label,
      platoDegrees: epigrafe.plato,
      platoEstimated: epigrafe.estimated,
      avisos: epigrafe.estimated
        ? [`Grado Plato estimado (${epigrafe.plato}) a partir del alcohol: la base legal es el grado Plato real. Escríbelo para confirmar el epígrafe.`]
        : []
    };
  }

  // Vino y productos fermentados (2204, 2205, 2206).
  //
  // Ley 38/1992 art. 30: los vinos tranquilos y espumosos tributan a CERO. Lo que
  // habia trataba como "producto intermedio" a 0,85 €/L todo lo que estuviera entre
  // 1,2% y 15% vol, es decir, PRACTICAMENTE TODO EL VINO: un contenedor de 10.000 L
  // de Rioja liquidaba 8.500 EUR de impuesto especial inexistente. Y ni el tipo ni la
  // unidad eran los de la ley: los productos intermedios (art. 34) van por hectolitro
  // -38,48 €/hl hasta 15% vol y 64,13 €/hl por encima-, y son una categoria distinta
  // (2205 y vinos encabezados), no todo el capitulo 2204.
  if (['2204', '2205', '2206'].includes(taric4)) {
    if (alcoholContent <= 1.2) {
      return {
        applicable: false,
        subcategory: 'WINE',
        exemption: 'No sujeto: los vinos y bebidas fermentadas de hasta 1,2 % vol están fuera del impuesto (arts. 27 y 31 de la Ley 38/1992)',
        amount: 0
      };
    }
    if (alcoholContent <= 22) return calculateFermentedExcise(taric4, quantity, alcoholContent);
    // Mas de 22 % vol: Impuesto sobre el Alcohol y Bebidas Derivadas (art. 36.b).
  }

  // Alcohol etílico (2207), bebidas espirituosas (2208) y vinos y fermentados de
  // mas de 22 % vol, que no han salido por la rama anterior (art. 36.b).
  if (['2204', '2205', '2206', '2207', '2208'].includes(taric4)) {
    subcategory = taric4 === '2207' ? 'ETHYL_ALCOHOL' : 'SPIRITS';
    rate = EXCISE_RATES.ALCOHOL.SPIRITS.standard;

    // Calcular litros de alcohol puro
    const pureAlcoholLiters = quantity * (alcoholContent / 100);
    const amount = pureAlcoholLiters * rate;
    calculation = `${quantity} L × ${alcoholContent}% × ${rate} €/L alcohol puro`;

    return {
      applicable: true,
      subcategory,
      rate,
      amount: parseFloat(amount.toFixed(2)),
      pureAlcoholLiters: parseFloat(pureAlcoholLiters.toFixed(2)),
      calculation,
      unit: '€/litro alcohol puro',
      legalBasis: 'Ley 38/1992, art. 39',
      avisos: subcategory === 'SPIRITS' ? [AVISO_PRECINTA, AVISO_COSECHERO] : []
    };
  }

  return { applicable: false, error: 'TARIC no corresponde a producto alcohólico' };
}

/**
 * Calcular Impuesto sobre Tabaco
 */
function calculateTobaccoExcise(product) {
  const { taricCode, quantity, unit, price } = product;

  if (!quantity || !price) {
    return {
      applicable: false,
      error: 'Se requiere quantity y price para labores del tabaco'
    };
  }

  let subcategory = '';
  let specificComponent = 0;
  let proportionalComponent = 0;
  let minimumTax = 0;
  let calculation = '';

  const taric6 = taricCode.substring(0, 6);

  // Cigarrillos (240220)
  if (taric6 === '240220') {
    subcategory = 'CIGARETTES';
    const rates = EXCISE_RATES.TOBACCO.CIGARETTES;

    // Convertir a unidades por 1000
    const units1000 = quantity / 1000;

    specificComponent = units1000 * rates.specific;
    proportionalComponent = price * rates.proportional;
    const total = specificComponent + proportionalComponent;

    // Aplicar mínimo
    minimumTax = units1000 * rates.minimum;
    const amount = Math.max(total, minimumTax);

    calculation = `Max((${units1000.toFixed(2)} × ${rates.specific} €) + (${price} € × ${rates.proportional}), ${units1000.toFixed(2)} × ${rates.minimum} €)`;

    return {
      applicable: true,
      subcategory,
      specificComponent: parseFloat(specificComponent.toFixed(2)),
      proportionalComponent: parseFloat(proportionalComponent.toFixed(2)),
      minimumTax: parseFloat(minimumTax.toFixed(2)),
      minimumApplied: amount === minimumTax,
      amount: parseFloat(amount.toFixed(2)),
      calculation
    };
  }

  // Cigarros puros (240210, 240290)
  if (['240210', '240290'].includes(taric6)) {
    subcategory = 'CIGARS';
    const rates = EXCISE_RATES.TOBACCO.CIGARS;
    const units1000 = quantity / 1000;

    proportionalComponent = price * rates.proportional;
    // El epigrafe 1 del art. 60 impone un tipo unico minimo de 47 €/1.000 unidades:
    // "El importe del impuesto no puede ser inferior...". No se aplicaba, asi que un
    // puro barato liquidaba por debajo del minimo legal.
    minimumTax = units1000 * rates.minimum;
    const amount = Math.max(proportionalComponent, minimumTax);

    calculation = `Max(${price} € × ${rates.proportional}, ${units1000.toFixed(2)} × ${rates.minimum} €)`;

    return {
      applicable: true,
      subcategory,
      proportionalComponent: parseFloat(proportionalComponent.toFixed(2)),
      minimumTax: parseFloat(minimumTax.toFixed(2)),
      minimumApplied: amount === minimumTax,
      amount: parseFloat(amount.toFixed(2)),
      calculation
    };
  }

  // Picadura para liar (240310)
  if (taric6.startsWith('24031')) {
    subcategory = 'FINE_CUT';
    const rates = EXCISE_RATES.TOBACCO.FINE_CUT;
    const weightKg = unit === 'kg' ? quantity : quantity / 1000;

    specificComponent = weightKg * rates.specific;
    proportionalComponent = price * rates.proportional;
    const total = specificComponent + proportionalComponent;

    minimumTax = weightKg * rates.minimum;
    const amount = Math.max(total, minimumTax);

    calculation = `Max((${weightKg} kg × ${rates.specific} €/kg) + (${price} € × ${rates.proportional}), ${weightKg} kg × ${rates.minimum} €/kg)`;

    return {
      applicable: true,
      subcategory,
      specificComponent: parseFloat(specificComponent.toFixed(2)),
      proportionalComponent: parseFloat(proportionalComponent.toFixed(2)),
      minimumTax: parseFloat(minimumTax.toFixed(2)),
      minimumApplied: amount === minimumTax,
      amount: parseFloat(amount.toFixed(2)),
      calculation
    };
  }

  // Otros tabacos (240391, 240399)
  if (taric6.startsWith('24039')) {
    subcategory = 'OTHER_TOBACCO';
    const rates = EXCISE_RATES.TOBACCO.OTHER_TOBACCO;
    const pesoKg = unit === 'kg' ? quantity : quantity / 1000;

    proportionalComponent = price * rates.proportional;
    // Epigrafe 4 del art. 60: tipo unico de 30 €/kg cuando la cuota proporcional
    // resulte inferior. No se aplicaba.
    minimumTax = pesoKg * rates.minimum;
    const amount = Math.max(proportionalComponent, minimumTax);

    calculation = `Max(${price} € × ${rates.proportional}, ${pesoKg} kg × ${rates.minimum} €/kg)`;

    return {
      applicable: true,
      subcategory,
      proportionalComponent: parseFloat(proportionalComponent.toFixed(2)),
      minimumTax: parseFloat(minimumTax.toFixed(2)),
      minimumApplied: amount === minimumTax,
      amount: parseFloat(amount.toFixed(2)),
      calculation
    };
  }

  return { applicable: false, error: 'TARIC no corresponde a labor del tabaco' };
}

// Epigrafe que corresponde al tipo de producto elegido en pantalla.
const EPIGRAFE_POR_PRODUCTO = {
  GASOLINE: '1.2.2',
  DIESEL: '1.3',
  KEROSENE: '1.11',
  FUEL_OIL: '1.5',
  LPG: '1.6',
  NATURAL_GAS: '1.9'
};
// Formas de escribir la unidad en las partidas y en la calculadora.
const UNIDADES_FISCALES = { L: 'L', LTR: 'L', KG: 'kg', KGM: 'kg', T: 'ton', TON: 'ton', TNE: 'ton', GJ: 'GJ' };
const KG_POR_LITRO_GLP = 0.54;
const FORMATO_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaLegible = (f) => f.split('-').reverse().join('/');
const importeLegible = (n) => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Epigrafe del producto: el del codigo NC (arts. 49 y 50) o el del tipo elegido. */
function epigrafeDeHidrocarburo(taricCode, productType) {
  const delCodigo = epigrafeDelCodigo(taricCode);
  const elegido = EPIGRAFE_POR_PRODUCTO[productType];
  if (delCodigo && (delCodigo.fijo || !elegido || delCodigo.subcategoria === productType)) return delCodigo;
  return elegido ? { epigrafe: elegido, subcategoria: productType } : delCodigo;
}

/** Cantidad en la unidad del epigrafe (miles de litros, toneladas o gigajulios); null si no se puede convertir. */
function cantidadParaEpigrafe(unidadEpigrafe, quantity, unit, subcategoria) {
  const unidad = UNIDADES_FISCALES[String(unit || '').toUpperCase()] || unit || (unidadEpigrafe === '€/tonelada' ? 'kg' : 'L');
  if (unidadEpigrafe === '€/1000 litros') return unidad === 'L' ? { valor: quantity / 1000, texto: `${quantity} L / 1000` } : null;
  if (unidadEpigrafe === '€/gigajulio') return unidad === 'GJ' ? { valor: quantity, texto: `${quantity} GJ` } : null;
  if (unidad === 'ton') return { valor: quantity, texto: `${quantity} t` };
  if (unidad === 'kg') return { valor: quantity / 1000, texto: `${quantity} kg / 1000` };
  if (unidad === 'L' && subcategoria === 'LPG') {
    const kg = parseFloat((quantity * KG_POR_LITRO_GLP).toFixed(3));
    return { valor: kg / 1000, texto: `${kg} kg / 1000`, aviso: `Peso estimado con ${KG_POR_LITRO_GLP} kg por litro: escribe los kilos reales para el importe definitivo.` };
  }
  return null;
}

/** Avisos sobre el tipo aplicado: rebaja temporal, fecha sin comprobar y exencion por destino. */
function avisosDelTipo(vigente, unidad, tarifa2) {
  const avisos = [];
  if (vigente.rebaja) {
    avisos.push(`Tipo rebajado temporalmente por el ${vigente.rebaja.norma}, para devengos del ${fechaLegible(vigente.rebaja.desde)} al ${fechaLegible(vigente.rebaja.hasta)}. El ordinario del art. 50 es ${importeLegible(vigente.ordinario)} ${unidad}.`);
  }
  if (vigente.sinComprobar) {
    avisos.push(`Tipo ordinario del art. 50: LUCI solo tiene comprobadas las rebajas temporales hasta el ${fechaLegible(ULTIMA_FECHA_COMPROBADA)}. Comprueba en la AEAT si se han prorrogado.`);
  }
  if (tarifa2) {
    avisos.push(`Producto del epígrafe ${tarifa2} de la tarifa 2.ª: exento si no se destina a carburante ni a combustible (art. 51.1).`);
  }
  return avisos;
}

/**
 * Calcular Impuesto sobre Hidrocarburos (Ley 38/1992, arts. 49 y 50), con el
 * tipo vigente en la fecha del devengo (`accrualDate`, AAAA-MM-DD; hoy si falta).
 */
function calculateHydrocarbonExcise(product) {
  const { taricCode, quantity, unit, productType } = product;

  if (!quantity) {
    return {
      applicable: false,
      error: 'Se requiere quantity para productos hidrocarburos'
    };
  }
  const fecha = product.accrualDate || hoy();
  if (!FORMATO_FECHA.test(fecha) || Number.isNaN(Date.parse(fecha))) {
    return { applicable: false, error: 'Fecha de devengo no válida (AAAA-MM-DD)' };
  }

  const taric4 = taricCode.substring(0, 4);
  const epigrafe = ['2710', '2711'].includes(taric4) ? epigrafeDeHidrocarburo(taricCode, productType) : null;
  if (epigrafe) {
    const { unidad, nombre } = EPIGRAFES[epigrafe.epigrafe];
    const cantidad = cantidadParaEpigrafe(unidad, quantity, unit, epigrafe.subcategoria);
    if (!cantidad) {
      return { applicable: false, error: `Este producto tributa en ${unidad}: indica la cantidad en ${unidad === '€/1000 litros' ? 'litros' : unidad === '€/gigajulio' ? 'gigajulios' : 'kilos o toneladas'}` };
    }
    const vigente = tipoVigente(epigrafe.epigrafe, fecha);
    return {
      applicable: true,
      subcategory: epigrafe.subcategoria,
      epigraph: `Epígrafe ${epigrafe.epigrafe}: ${nombre}`,
      rate: vigente.tipo,
      ordinaryRate: vigente.ordinario,
      accrualDate: fecha,
      amount: parseFloat((cantidad.valor * vigente.tipo).toFixed(2)),
      calculation: `${cantidad.texto} × ${vigente.tipo} ${unidad}`,
      unit: unidad,
      legalBasis: 'Ley 38/1992, art. 50',
      avisos: [...avisosDelTipo(vigente, unidad, epigrafe.tarifa2), ...(cantidad.aviso ? [cantidad.aviso] : [])]
    };
  }
  if (['2710', '2711'].includes(taric4)) {
    return { applicable: false, error: 'El código no basta para saber el epígrafe del impuesto: escribe los diez dígitos o elige el tipo de producto' };
  }

  // Carbón (2701, 2702)
  if (['2701', '2702'].includes(taric4)) {
    const subcategory = 'COAL';
    const rate = EXCISE_RATES.HYDROCARBONS.COAL.standard;
    // Aproximación: 1 tonelada carbón = 25 GJ
    const gigajoules = (unit === 'ton' ? quantity : quantity / 1000) * 25;
    const amount = gigajoules * rate;
    const calculation = `${unit === 'ton' ? quantity : quantity / 1000} ton × 25 GJ/ton × ${rate} €/GJ`;

    return {
      applicable: true,
      subcategory,
      rate,
      amount: parseFloat(amount.toFixed(2)),
      calculation,
      unit: '€/gigajulio',
      avisos: ['Poder calorífico estimado en 25 GJ por tonelada: el importe definitivo exige el dato real.']
    };
  }

  return {
    applicable: false,
    error: 'TARIC no identificado o no sujeto a impuesto especial de hidrocarburos'
  };
}

/**
 * Calcular Impuesto sobre Electricidad
 */
function calculateElectricityExcise(product) {
  const { quantity, unit } = product;

  if (!quantity) {
    return {
      applicable: false,
      error: 'Se requiere quantity para electricidad'
    };
  }

  const kWh = unit === 'MWh' ? quantity * 1000 : quantity;
  const rate = EXCISE_RATES.ELECTRICITY.standard;
  const amount = kWh * rate;

  return {
    applicable: true,
    subcategory: 'ELECTRICITY',
    rate,
    amount: parseFloat(amount.toFixed(2)),
    calculation: `${kWh} kWh × ${rate} €/kWh`,
    unit: '€/kWh',
    note: 'Puede aplicarse reducción del 85% para ciertos usos industriales'
  };
}

/**
 * Calcular Impuestos Especiales para un producto
 */
function calculateExciseDuty(product) {
  try {
    const detection = detectExciseProduct(product.taricCode);

    if (!detection.subject) {
      return {
        applicable: false,
        reason: 'Producto no sujeto a Impuestos Especiales'
      };
    }

    let result = {
      applicable: true,
      category: detection.category,
      categoryName: detection.categoryName,
      description: detection.description,
      taricCode: product.taricCode,
      product: product.description
    };

    // Calcular según categoría
    switch (detection.category) {
      case 'ALCOHOL':
        Object.assign(result, calculateAlcoholExcise(product));
        break;
      case 'TOBACCO':
        Object.assign(result, calculateTobaccoExcise(product));
        break;
      case 'HYDROCARBONS':
        Object.assign(result, calculateHydrocarbonExcise(product));
        break;
      case 'ELECTRICITY':
        Object.assign(result, calculateElectricityExcise(product));
        break;
      default:
        result.applicable = false;
        result.error = 'Categoría no implementada';
    }

    return result;

  } catch (error) {
    logger.error('[ExciseDuties] Error calculating:', error);
    return {
      applicable: false,
      error: error.message
    };
  }
}

/**
 * Calcular Impuestos Especiales para múltiples productos
 */
function calculateTotalExciseDuties(goods) {
  const results = {
    total: 0,
    byCategory: {},
    items: []
  };

  for (const good of goods) {
    const excise = calculateExciseDuty(good);

    if (excise.applicable && excise.amount) {
      results.total += excise.amount;

      const category = excise.category;
      if (!results.byCategory[category]) {
        results.byCategory[category] = {
          categoryName: excise.categoryName,
          amount: 0,
          items: []
        };
      }

      results.byCategory[category].amount += excise.amount;
      results.byCategory[category].items.push({
        taricCode: good.taricCode,
        description: good.description,
        amount: excise.amount
      });
    }

    results.items.push({
      taricCode: good.taricCode,
      description: good.description,
      excise
    });
  }

  results.total = parseFloat(results.total.toFixed(2));

  return results;
}

/**
 * Generar documento DUA-SILICIE
 * (Documento Único de Aduanas para Impuestos Especiales)
 */
function generateSILICIEDocument(operation, exciseDuties) {
  const document = {
    documentType: 'DUA-SILICIE',
    documentNumber: `SILICIE-${Date.now()}`,
    generatedAt: new Date().toISOString(),
    operation: {
      type: operation.type,
      originCountry: operation.originCountry,
      destinationCountry: operation.destinationCountry || 'ES'
    },
    exciseDuties: {
      total: exciseDuties.total,
      breakdown: exciseDuties.byCategory
    },
    goods: exciseDuties.items.filter(item => item.excise.applicable),
    requirements: [],
    guarantees: []
  };

  // Determinar requisitos según categorías presentes
  const categories = Object.keys(exciseDuties.byCategory);

  if (categories.includes('ALCOHOL')) {
    document.requirements.push({
      type: 'REGISTRO_OPERADOR',
      description: 'Registro como operador de bebidas alcohólicas',
      authority: 'Agencia Tributaria - SILICIE'
    });
    document.requirements.push({
      type: 'DOCUMENTO_ACOMPAÑAMIENTO',
      description: 'Documento administrativo electrónico (DAE/e-AD)',
      system: 'EMCS (Excise Movement and Control System)'
    });
  }

  if (categories.includes('TOBACCO')) {
    document.requirements.push({
      type: 'AUTORIZACION_TABACO',
      description: 'Autorización especial para labores del tabaco',
      authority: 'Comisionado para el Mercado de Tabacos'
    });
    document.requirements.push({
      type: 'MARCA_FISCAL',
      description: 'Adquisición y aplicación de marcas fiscales',
      note: 'Obligatorio para cigarrillos y picadura'
    });
  }

  if (categories.includes('HYDROCARBONS')) {
    document.requirements.push({
      type: 'REGISTRO_HIDROCARBUROS',
      description: 'Registro de operadores de hidrocarburos',
      authority: 'Agencia Tributaria - SILICIE'
    });
  }

  // Garantías
  if (exciseDuties.total > 0) {
    document.guarantees.push({
      type: 'GUARANTEE',
      description: 'Garantía para suspensión de impuestos especiales',
      amount: parseFloat((exciseDuties.total * 1.5).toFixed(2)), // 150% del impuesto
      note: 'Requerida para circulación en régimen suspensivo'
    });
  }

  return document;
}

/**
 * Verificar exenciones aplicables
 */
function checkExemptions(product, usage) {
  const detection = detectExciseProduct(product.taricCode);

  if (!detection.subject) {
    return { exempt: false, reason: 'Producto no sujeto a impuestos especiales' };
  }

  const applicableExemptions = EXEMPTIONS[detection.category] || [];

  // Análisis básico según uso declarado
  const exemptionMatches = [];

  if (usage && usage.toLowerCase().includes('export')) {
    exemptionMatches.push('Exportación fuera de territorio de aplicación');
  }

  if (usage && usage.toLowerCase().includes('medical')) {
    exemptionMatches.push('Uso en hospitales, farmacias (bajo autorización)');
  }

  if (usage && usage.toLowerCase().includes('analysis')) {
    exemptionMatches.push('Muestras de análisis');
  }

  return {
    category: detection.category,
    availableExemptions: applicableExemptions,
    potentialMatches: exemptionMatches,
    requiresDocumentation: exemptionMatches.length > 0
  };
}

module.exports = {
  EXCISE_CATEGORIES,
  EXCISE_RATES,
  EXEMPTIONS,
  detectExciseProduct,
  calculateExciseDuty,
  calculateTotalExciseDuties,
  generateSILICIEDocument,
  checkExemptions,

  // Métodos específicos por categoría
  calculateAlcoholExcise,
  calculateTobaccoExcise,
  calculateHydrocarbonExcise,
  calculateElectricityExcise
};
