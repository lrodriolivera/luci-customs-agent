/**
 * Servicio de Calculo de Aranceles con IA
 * Obtiene aranceles actualizados usando Claude AI cuando no estan en BD local
 */

const logger = require('../config/logger');
const { importeDeDerecho, liquidarFormula, liquidarParteExacta, elegirVariante, codigoAdicionalDe, legibleTermino } = require('./taric/liquidacionDerecho');
const { parteExacta } = require('./taric/formasDerecho');
const { grupoSpgDelPais } = require('./taric/gruposSpg');
const { SONNET, labelFor } = require('../config/bedrockModels');
const TaricCode = require('../models/TaricCode');
const TaricAICache = require('../models/TaricAICache');
const aiService = require('./aiService');
const { getCache } = require('./cacheService');
const { getSeasonalTariff, hasSeasonalTariff } = require('../data/seasonalTariffs');

// Shared cache (Redis if available, in-memory fallback). Shared across PM2 workers.
const dutyCache = getCache();
const CACHE_TTL_SECONDS = 60 * 60; // 1 hora

/** Paises con derecho punitivo por el Reg. (UE) 2024/1392. */
const PAISES_SANCIONADOS = ['RU', 'BY'];

/**
 * Decide si el derecho punitivo de Rusia/Bielorrusia aplica a este origen.
 *
 * Existe porque el catalogo guardaba ese 50% en `duties.thirdCountry`, es decir
 * como si fuera el arancel de cualquier tercer pais: un contenedor de aceite de
 * soja de Argentina se liquidaba al 50% en vez de al 6,40%. Ahora el 50% vive en
 * `duties.sancionRusiaBielorrusia` y solo entra si el origen lo justifica.
 *
 * Si no se declara origen no se puede afirmar ni descartar: se devuelve el
 * arancel general y se AVISA de que existe un derecho distinto, en vez de elegir
 * en silencio uno de los dos.
 */
function resolverSancion(sancion, origin) {
  if (!sancion?.adValorem) return { aplica: false, info: null, avisos: [] };

  const pais = (origin || '').trim().toUpperCase();
  const detalle = {
    adValorem: sancion.adValorem,
    certificado: sancion.certificado,
    countries: PAISES_SANCIONADOS,
    regulation: 'Reg. (UE) 2024/1392'
  };

  if (PAISES_SANCIONADOS.includes(pais)) {
    return {
      aplica: true,
      adValorem: sancion.adValorem,
      info: { ...detalle, applied: true },
      avisos: [`Derecho punitivo del ${detalle.regulation} aplicado: ${sancion.adValorem}% ` +
        `por origen ${pais} (certificado ${sancion.certificado}).`]
    };
  }

  if (!pais) {
    return {
      aplica: false,
      info: { ...detalle, applied: false },
      avisos: ['Sin pais de origen declarado: se aplica el derecho de terceros paises. ' +
        `Si la mercancia se exporta desde Rusia o Bielorrusia el derecho es del ${sancion.adValorem}% ` +
        `(${detalle.regulation}).`]
    };
  }

  return { aplica: false, info: { ...detalle, applied: false }, avisos: [] };
}

/** Forma en que se liquida el derecho guardado en el catalogo. */
function tipoDeDerecho(duties) {
  // Un porcentaje con minimo o maximo por unidad (relojes) no es «ad valorem».
  if (!duties?.specific?.amount) return duties?.minimo?.amount || duties?.maximo?.amount ? 'mixed' : 'ad_valorem';
  if (duties.combinacion === 'suma') return 'compound';
  return duties.thirdCountry ? 'mixed' : 'specific';
}

/** Avisos segun la procedencia del arancel del catalogo. */
function avisosDeProcedencia(origen) {
  if (origen?.fuente === 'no_calculable') {
    return [`${origen.evidencia || 'El derecho oficial de este codigo no es un tipo simple.'} Solo se liquida la parte exacta del derecho oficial, como minimo: verificalo en el TARIC antes de declarar.`];
  }
  if (origen?.soloDestinoFinal) {
    return ['Este tipo solo se aplica con autorizacion de destino final (EUS, certificado N990). Sin ella, la mercancia se declara por otro codigo.'];
  }
  if (origen?.fuente === 'sin_derecho_oficial') {
    return ['El TARIC no asigna derecho de terceros paises a este codigo (codigo especial de los capitulos 98 o 99).'];
  }
  return [];
}

/** Texto oficial de un derecho no calculable: el guardado aparte o el de la evidencia («…»). */
function textoOficialDe(origen) {
  if (origen?.textoOficial) return origen.textoOficial;
  const m = /«([^»]*)»/.exec(String(origen?.evidencia || ''));
  return m && !m[1].endsWith('…') ? m[1] : null;
}

/**
 * Derecho que se expone para un codigo «no calculable» (decision de Luis del
 * 13/Nov/2026): nunca el dato antiguo sin contrastar del catalogo; solo la
 * parte exacta del texto oficial, que se liquida en el calculo con los datos
 * de la partida (`liquidarParteExacta`).
 */
function derechoNoCalculable(origen) {
  const texto = textoOficialDe(origen);
  const parte = texto ? parteExacta(texto) : null;
  const porcentaje = (parte?.sumandos || []).filter((t) => typeof t.adValorem === 'number').reduce((a, t) => a + t.adValorem, 0);
  return {
    dutyRate: Math.round(porcentaje * 1000) / 1000,
    // Si fuera un porcentaje simple seria calculable.
    dutyType: 'mixed',
    specificDuty: null,
    minimumDuty: null,
    maximumDuty: null,
    variants: null,
    formula: null,
    exactPart: parte,
    notCalculable: {
      text: texto,
      form: origen.forma || null,
      missing: origen.faltan || [],
      evidence: origen.evidencia || null,
      exactPart: parte ? parte.sumandos.map(legibleTermino).join(' + ') : null
    }
  };
}

/** Objeto plano (sin metodos de Mongoose), para la cache y el calculo. */
const plana = (x) => (x && typeof x.toObject === 'function' ? x.toObject() : JSON.parse(JSON.stringify(x)));
const planas = (lista) => (Array.isArray(lista) ? lista.map(plana) : []);
const mayorPorcentaje = (variantes) => variantes.reduce((m, v) => Math.max(m, Number(v.thirdCountry) || 0), 0);

/**
 * El derecho punitivo del Reg. (UE) 2024/1392 que no es un porcentaje
 * («Cond: B cert: Y-155 (01):93.000 EUR TNE ; …», cereales) no se guarda como
 * sancion: si el origen es Rusia o Bielorrusia hay que avisar.
 */
function avisosDeSancionNoPorcentual(duties, origin) {
  const pais = String(origin || '').trim().toUpperCase();
  const evidencia = String(duties?.origen?.evidencia || '');
  if (!PAISES_SANCIONADOS.includes(pais) || duties?.sancionRusiaBielorrusia?.adValorem || !/Y-155/.test(evidencia)) return [];
  return [`Origen ${pais}: el derecho oficial lleva un derecho punitivo del Reg. (UE) 2024/1392 que LUCI no liquida (${evidencia.slice(0, 200)}). Verificalo en el TARIC antes de declarar.`];
}

/**
 * Obtener informacion completa de aranceles para un codigo TARIC
 * Usa multiples fuentes: BD local -> Cache IA -> IA en tiempo real
 */
async function getDutyInfo(taricCode, origin = null) {
  const normalizedCode = normalizeCode(taricCode);
  const cacheKey = `duty_${normalizedCode}_${origin || 'all'}`;

  // 1. Verificar cache compartido (Redis en prod, memoria en dev)
  const shared = await dutyCache.get(cacheKey);
  if (shared) {
    logger.debug(`Duty info from shared cache: ${normalizedCode}`);
    // Conserva la fuente original: que venga de memoria no cambia de donde sale.
    return shared;
  }

  // 2. Buscar en BD local
  const localData = await TaricCode.findOne({ code: normalizedCode });
  // `null` es «sin arancel contrastado» (codigos dados de alta por la
  // sincronizacion con el TARIC oficial): no es un 0 % y se resuelve como un
  // codigo que no esta en el catalogo, por las fuentes siguientes.
  // «sin_derecho_oficial»: codigos especiales (capitulos 98 y 99) a los que el
  // TARIC no asigna derecho. Tampoco se van a buscar a la IA: no hay nada que estimar.
  const sinDerechoOficial = localData?.duties?.origen?.fuente === 'sin_derecho_oficial';
  // Con variantes por codigo adicional el tipo unico es null a proposito: el
  // derecho esta en las variantes, no hay que ir a buscarlo a otra fuente.
  const variantes = planas(localData?.duties?.variantes);
  const formula = localData?.duties?.formula?.texto ? plana(localData.duties.formula) : null;
  const tieneArancel = localData?.duties?.thirdCountry !== undefined && localData?.duties?.thirdCountry !== null;
  // Un derecho oficial no calculable tampoco se va a buscar a otra fuente.
  const esNoCalculable = localData?.duties?.origen?.fuente === 'no_calculable';
  if (localData && localData.duties && (tieneArancel || sinDerechoOficial || esNoCalculable || variantes.length > 0)) {
    const localVatInfo = getVATRateByChapter(normalizedCode);
    const sancion = resolverSancion(localData.duties.sancionRusiaBielorrusia, origin);
    const result = {
      code: normalizedCode,
      description: localData.description?.es || localData.description?.en,
      // Si el origen es Rusia o Bielorrusia manda el derecho punitivo del
      // Reg. (UE) 2024/1392, que sustituye al de terceros paises (en TARIC es la
      // otra rama de la MISMA medida, no un recargo que se sume).
      dutyRate: sancion.aplica ? sancion.adValorem : (localData.duties.thirdCountry ?? mayorPorcentaje(variantes)),
      // Se mira el IMPORTE del derecho especifico, no el contenedor: `duties.specific`
      // es un objeto anidado en linea y Mongoose SIEMPRE lo materializa como {} aunque
      // en Mongo no exista. Como {} es truthy, este ternario marcaba 'mixed' a los
      // ~19.900 codigos del catalogo que NO tienen derecho especifico, y con 'mixed' el
      // calculo pasa a Math.max(adValorem, especifico): un arancel ad valorem se
      // presentaba como mixto y bastaba un derecho especifico mal leido para que el
      // importe a pagar dejara de ser el ad valorem.
      // 'compound': porcentaje MAS importe por unidad («10,2 % + 93,1 EUR/100 kg»).
      // 'specific': solo importe por unidad. 'mixed' queda para los pares de la
      // carga antigua sin contrastar, que se liquidan por el mayor de los dos.
      dutyType: tipoDeDerecho(localData.duties),
      specificDuty: localData.duties.specific?.amount ? localData.duties.specific : null,
      minimumDuty: localData.duties.minimo?.amount ? localData.duties.minimo : null,
      maximumDuty: localData.duties.maximo?.amount ? localData.duties.maximo : null,
      // Derecho que depende del codigo adicional, y suma oficial con minimo o
      // maximo que no cabe en los campos de arriba (formasDerecho.js).
      variants: variantes.length > 0 ? variantes : null,
      formula,
      vatRate: localVatInfo.rate,
      vatType: localVatInfo.type,
      supplementaryUnit: localData.supplementaryUnit,
      measures: localData.measures || [],
      requiredDocuments: localData.requiredDocuments || [],
      preferences: localData.preferences || [],
      source: 'local_db',
      // Procedencia del tipo: distingue un arancel contrastado contra el TARIC
      // oficial de uno heredado de una carga sin verificar.
      dutyOrigin: localData.duties.origen || null,
      sanction: sancion.info,
      warnings: [...sancion.avisos, ...avisosDeSancionNoPorcentual(localData.duties, origin)],
      lastVerified: localData.lastUpdated
    };
    // No calculable: fuera el dato antiguo; solo la parte exacta del texto
    // oficial. Si aplica el derecho punitivo (contrastado) manda el.
    const noCalculable = esNoCalculable && !sancion.aplica ? derechoNoCalculable(plana(localData.duties.origen)) : null;
    if (noCalculable) Object.assign(result, noCalculable);
    result.warnings.push(...avisosDeProcedencia(localData.duties.origen));

    // Guardar en cache compartido
    await dutyCache.set(cacheKey, result, CACHE_TTL_SECONDS);
    return result;
  }

  // 3. Buscar en cache de IA
  const aiCached = await TaricAICache.getFromCache(normalizedCode);
  if (aiCached && aiCached.aiResponse && aiCached.aiResponse.dutyRate) {
    const vatInfo = getVATRateByChapter(normalizedCode);
    const result = {
      code: normalizedCode,
      description: aiCached.aiResponse.description_es || aiCached.aiResponse.description,
      dutyRate: parseFloat(aiCached.aiResponse.dutyRate) || 0,
      dutyType: 'ad_valorem',
      vatRate: vatInfo.rate,
      vatType: vatInfo.type,
      measures: aiCached.aiResponse.measures || [],
      source: 'ai_cache',
      cacheHits: aiCached.hits,
      lastVerified: aiCached.updatedAt
    };

    await dutyCache.set(cacheKey, result, CACHE_TTL_SECONDS);
    return result;
  }

  // 4. Obtener de IA en tiempo real
  try {
    const aiResult = await getArancelesFromAI(normalizedCode, origin);
    if (aiResult) {
      // Guardar en cache de IA
      await TaricAICache.saveToCache(normalizedCode, aiResult, {
        model: labelFor(SONNET)
      });

      // Guardar en cache compartido
      await dutyCache.set(cacheKey, aiResult, CACHE_TTL_SECONDS);

      // Actualizar BD local si no existe
      await updateLocalDatabase(normalizedCode, aiResult);

      return { ...aiResult, source: 'ai_realtime' };
    }
  } catch (error) {
    logger.error(`Error getting duty info from AI for ${normalizedCode}:`, error.message);
  }

  // 5. Fallback: estimar basado en capitulo
  return getEstimatedDuty(normalizedCode);
}

/** Tipo de liquidacion de una formula oficial, con los nombres de siempre. */
function tipoDeFormula(formula) {
  const conPorcentaje = formula.sumandos.some((t) => typeof t.adValorem === 'number' && t.adValorem > 0);
  const conImporte = formula.sumandos.some((t) => t.unit);
  if (conPorcentaje && conImporte) return 'compound';
  if (conPorcentaje && (formula.minimo?.length || formula.maximo?.length)) return 'mixed';
  return conImporte ? 'specific' : 'ad_valorem';
}

/** «12 % + 27,4 EUR/100 kg»: porcentaje e importe por peso del tramo mas alto. */
const RE_TRAMO_MAXIMO = /^([\d,]+) % \+ ([\d,]+) EUR\/100 kg$/;
const decimal = (texto) => Number(texto.replace(',', '.'));
const enEspanol = (n) => n.toLocaleString('es-ES', { maximumFractionDigits: 2 });

/**
 * Avisos del precio de entrada de frutas y hortalizas. El porcentaje de la
 * temporada se debe en todos los tramos: LUCI lo liquida. El derecho adicional
 * por peso no: su tramo depende del valor que admita la aduana para el lote.
 * @returns {{ avisos: string[], pendiente: boolean }} pendiente: el precio
 *   declarado queda por debajo, o no se sabe, y puede faltar el derecho adicional
 */
function avisosDePrecioDeEntrada(temporada, { customsValue, netWeight }) {
  if (!temporada.currentEntryPrice) return { avisos: [], pendiente: false };
  const entrada = `${enEspanol(temporada.currentEntryPrice)} ${temporada.entryPriceUnit}`;
  const regla = `Precio de entrada (${temporada.periodLabel}): el ${enEspanol(temporada.currentRate)} % vale si el precio es de ${entrada} o más; por debajo el derecho sube según el precio, hasta ${temporada.belowEntryPrice}.`;
  if (!(Number(netWeight) > 0)) return { avisos: [`${regla} Escribe el peso neto para comprobarlo.`], pendiente: true };
  const precio = (Number(customsValue) || 0) / (Number(netWeight) / 100);
  const pendiente = precio < temporada.currentEntryPrice;
  // En cerezas, manzanas, peras y uvas el tramo mas alto sube tambien el porcentaje.
  const tramo = RE_TRAMO_MAXIMO.exec(temporada.belowEntryPrice || '');
  const maximo = tramo && (decimal(tramo[1]) - temporada.currentRate) * (Number(customsValue) || 0) / 100 + decimal(tramo[2]) * Number(netWeight) / 100;
  const hasta = maximo ? ` (como máximo, ${enEspanol(maximo)} EUR sobre el ${enEspanol(temporada.currentRate)} %)` : '';
  return {
    avisos: [`${regla} El valor escrito equivale a ${enEspanol(precio)} EUR/100 kg${pendiente ? `: queda por debajo y falta sumar el derecho adicional${hasta}. Consulta el tramo en el TARIC.` : '. La aduana puede comprobarlo con su valor de importación a tanto alzado.'}`],
    pendiente
  };
}

/** Detalle de un derecho oficial que LUCI no liquida, o null. */
function noCalculable(origen) {
  if (origen?.fuente !== 'no_calculable') return null;
  return { text: origen.textoOficial || null, form: origen.forma || null, missing: origen.faltan || [], evidence: origen.evidencia || null };
}

/**
 * Obtener aranceles actualizados usando IA
 */
async function getArancelesFromAI(taricCode, origin = null) {
  const prompt = `Proporciona informacion EXACTA y ACTUALIZADA sobre el arancel de importacion de la Union Europea para el codigo TARIC: ${taricCode}

IMPORTANTE: Necesito datos PRECISOS del arancel ERGA OMNES (terceros paises) vigente en 2026.

${origin ? `Pais de origen: ${origin}` : ''}

Responde UNICAMENTE con un JSON valido con esta estructura exacta:
{
  "code": "${taricCode}",
  "description": "Descripcion oficial del producto en espanol",
  "description_es": "Descripcion en espanol",
  "dutyRate": "X.X",
  "dutyRateNumeric": X.X,
  "dutyType": "ad_valorem|specific|mixed",
  "specificDuty": {
    "amount": null,
    "unit": null,
    "formula": null
  },
  "vatRate": 21,
  "vatType": "standard|reduced|super_reduced",
  "chapter": "XX",
  "chapterDescription": "Descripcion del capitulo",
  "measures": [
    {"type": "string", "description": "string", "applies": boolean}
  ],
  "preferences": [
    {"agreement": "string", "countries": ["XX"], "rate": X.X, "certificate": "string"}
  ],
  "antidumping": {
    "applies": boolean,
    "countries": [],
    "additionalRate": null
  },
  "quota": {
    "applies": boolean,
    "description": null
  },
  "supplementaryUnit": {
    "required": boolean,
    "type": null,
    "description": null
  },
  "notes": "Notas relevantes sobre el arancel",
  "source": "TARIC UE 2026",
  "confidence": 95,
  "lastUpdate": "2026-01"
}

REGLAS:
1. El dutyRateNumeric debe ser el porcentaje EXACTO (ej: 12 para 12%, 0 para 0%)
2. Para productos electronicos (cap 84, 85) muchos tienen 0% por acuerdos ITA
3. Para textiles (cap 61-63) suelen ser 12%
4. Para vehiculos (cap 87) suelen ser 10%
5. Para alimentos (cap 01-24) varian segun producto
6. Si hay arancel especifico, indicar formula y unidades
7. Indica si hay medidas antidumping o cuotas aplicables
8. NO inventes datos, usa informacion oficial TARIC`;

  try {
    const result = await aiService.callClaude(
      SONNET,
      `Eres un experto en aranceles de la Union Europea. Tu funcion es proporcionar informacion EXACTA y ACTUALIZADA sobre aranceles del TARIC. Los datos deben ser precisos para calculos de importacion reales. Responde SOLO con JSON valido.`,
      prompt
    );

    let jsonContent = result.content;

    // Limpiar posibles bloques de codigo markdown
    const jsonMatch = jsonContent.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) {
      jsonContent = jsonMatch[1].trim();
    }
    jsonContent = jsonContent.trim();

    const parsed = JSON.parse(jsonContent);

    // Validar que tenga los campos necesarios
    if (parsed.dutyRateNumeric === undefined && parsed.dutyRate === undefined) {
      throw new Error('Respuesta de IA no contiene dutyRate');
    }

    // Usar tabla local de IVA como fuente autoritativa (Ley 37/1992)
    const vatInfo = getVATRateByChapter(taricCode);

    return {
      code: taricCode,
      description: parsed.description_es || parsed.description,
      description_es: parsed.description_es,
      dutyRate: parsed.dutyRateNumeric !== undefined ? parsed.dutyRateNumeric : parseFloat(parsed.dutyRate) || 0,
      dutyType: parsed.dutyType || 'ad_valorem',
      specificDuty: parsed.specificDuty || null,
      vatRate: vatInfo.rate,
      vatType: vatInfo.type,
      chapter: parsed.chapter,
      chapterDescription: parsed.chapterDescription,
      measures: parsed.measures || [],
      preferences: parsed.preferences || [],
      antidumping: parsed.antidumping || { applies: false },
      quota: parsed.quota || { applies: false },
      supplementaryUnit: parsed.supplementaryUnit || { required: false },
      notes: parsed.notes,
      confidence: parsed.confidence || 85,
      source: 'ai_realtime'
    };

  } catch (error) {
    logger.error('Error parsing AI duty response:', error.message);
    return null;
  }
}

/**
 * Calcular aranceles completos para un producto
 */
async function calculateDutiesWithAI(params) {
  const {
    taricCode,
    customsValue,
    origin,
    preference = '100',
    quantity,
    netWeight,
    grossWeight,
    additionalCode,
    importDate
  } = params;

  // Fecha de importacion (por defecto: hoy)
  const calcDate = importDate ? new Date(importDate) : new Date();

  // Obtener informacion de aranceles
  const dutyInfo = await getDutyInfo(taricCode, origin);

  if (!dutyInfo) {
    throw new Error(`No se pudo obtener informacion de aranceles para ${taricCode}`);
  }

  // Verificar aranceles estacionales
  const normalizedCode = normalizeCode(taricCode);
  // De un derecho no calculable solo se liquida la parte exacta (decision de
  // Luis). Con precio de entrada, esa parte es el porcentaje de la temporada,
  // que esta en todos los tramos; en los demas la tabla solo sirve para avisar.
  const temporada = getSeasonalTariff(normalizedCode, calcDate);
  const resueltoPorTemporada = dutyInfo.notCalculable?.form === 'precio_entrada' && Boolean(temporada) && !temporada.outOfDate;
  const sinCalcular = resueltoPorTemporada ? null : dutyInfo.notCalculable;
  const seasonalInfo = sinCalcular ? null : temporada;

  // Determinar tasa base (estacional si aplica, sino la normal)
  let effectiveDutyRate = dutyInfo.dutyRate || 0;
  let seasonalApplied = null;

  if (seasonalInfo) {
    effectiveDutyRate = seasonalInfo.currentRate;
    seasonalApplied = {
      isSeasonal: true,
      currentRate: seasonalInfo.currentRate,
      periodLabel: seasonalInfo.periodLabel,
      hasEntryPrice: seasonalInfo.hasEntryPrice,
      belowEntryPrice: seasonalInfo.belowEntryPrice,
      entryPrice: seasonalInfo.currentEntryPrice,
      entryPriceUnit: seasonalInfo.entryPriceUnit,
      allSeasons: seasonalInfo.allSeasons,
      description: seasonalInfo.description
    };
    // Sobrescribir baseDutyRate con la estacional
    dutyInfo.dutyRate = seasonalInfo.currentRate;
  }

  let preferenceApplied = null;

  // Verificar preferencias arancelarias
  if (preference !== '100' && dutyInfo.preferences) {
    const applicablePreference = dutyInfo.preferences.find(p => {
      if (p.countries && p.countries.includes(origin)) return true;
      if (preference === '200' && p.agreement?.includes('SPG')) return true;
      if (preference === '300' && (p.agreement?.includes('FTA') || p.agreement?.includes('Preferencial'))) return true;
      if (preference === '400' && p.agreement?.includes('Union')) return true;
      return false;
    });

    if (applicablePreference) {
      effectiveDutyRate = applicablePreference.rate || 0;
      preferenceApplied = {
        agreement: applicablePreference.agreement,
        certificate: applicablePreference.certificate,
        reduction: dutyInfo.dutyRate - effectiveDutyRate
      };
    }
  }

  // Verificar antidumping
  let antidumpingDuty = 0;
  if (dutyInfo.antidumping?.applies && dutyInfo.antidumping.countries?.includes(origin)) {
    antidumpingDuty = dutyInfo.antidumping.additionalRate || 0;
  }

  // Importe del derecho. Con el tipo del catalogo modificado por una
  // preferencia o un tipo estacional manda el calculo de siempre; si no, el
  // derecho oficial completo: la variante del codigo adicional o la formula.
  const mercancia = { customsValue, netWeight, grossWeight, quantity };
  const avisosDeCalculo = [];
  let codigoAdicionalInfo = null;
  let estadoNoCalculable = null;
  let avisoNoCalculable = null;
  let derecho = { ...dutyInfo, dutyRate: effectiveDutyRate };
  let liquidacion;
  const tipoModificado = Boolean(seasonalApplied || preferenceApplied);
  if (!tipoModificado && dutyInfo.variants?.length) {
    const codigo = codigoAdicionalDe(additionalCode, taricCode);
    const eleccion = elegirVariante(dutyInfo.variants, codigo, mercancia);
    derecho = { ...derecho, ...eleccion.derecho };
    effectiveDutyRate = eleccion.derecho.dutyRate;
    avisosDeCalculo.push(...eleccion.avisos);
    codigoAdicionalInfo = {
      code: eleccion.variante.codigoAdicional,
      declared: codigo,
      missing: eleccion.faltaCodigoAdicional,
      description: eleccion.variante.descripcion || null,
      options: dutyInfo.variants.map((v) => ({ code: v.codigoAdicional, description: v.descripcion || null, duty: v.texto }))
    };
    liquidacion = importeDeDerecho(derecho, mercancia);
  } else if (sinCalcular && !preferenceApplied) {
    liquidacion = dutyInfo.exactPart
      ? liquidarParteExacta(dutyInfo.exactPart, mercancia)
      : { adValoremDuty: 0, specificDuty: 0, totalDuty: 0, avisos: [] };
    const parcial = liquidacion.totalDuty > 0;
    estadoNoCalculable = { ...sinCalcular, calculated: parcial ? 'partial' : 'none' };
    avisoNoCalculable = `${sinCalcular.evidence || 'El derecho oficial de este codigo no es un tipo simple.'} ` +
      (parcial
        ? `Se ha liquidado solo la parte exacta del derecho oficial (${sinCalcular.exactPart}): el importe es un minimo; falta el resto del derecho.`
        : 'Arancel no calculado: 0 € no es el derecho real.') +
      ' Verificalo en el TARIC antes de declarar.';
    if (!parcial) effectiveDutyRate = 0;
  } else if (!tipoModificado && dutyInfo.formula?.sumandos?.length) {
    liquidacion = liquidarFormula(dutyInfo.formula, mercancia);
    derecho = { ...derecho, dutyType: tipoDeFormula(dutyInfo.formula) };
  } else {
    // El derecho de temporada sustituye al del catalogo entero, con su minimo.
    if (seasonalApplied && !preferenceApplied) {
      derecho = { ...derecho, dutyType: seasonalInfo.minimumDuty ? 'mixed' : 'ad_valorem', specificDuty: null, minimumDuty: seasonalInfo.minimumDuty, maximumDuty: null };
    }
    liquidacion = importeDeDerecho(derecho, mercancia);
  }
  avisosDeCalculo.push(...liquidacion.avisos);
  const precioDeEntrada = temporada && !preferenceApplied
    ? avisosDePrecioDeEntrada(temporada, { customsValue, netWeight })
    : { avisos: [], pendiente: false };
  // Con parte del derecho sin calcular, el total es provisional.
  const faltaOtroDato = Boolean(estadoNoCalculable) || liquidacion.avisos.length > 0;
  const totalPending = faltaOtroDato || precioDeEntrada.pendiente;
  const adValoremDuty = liquidacion.adValoremDuty;
  const specificDuty = liquidacion.specificDuty;
  let totalDuty = liquidacion.totalDuty;

  // Añadir antidumping
  totalDuty += customsValue * (antidumpingDuty / 100);

  // Calcular IVA - usar tabla por capitulo TARIC como fuente autoritativa
  const vatByChapter = getVATRateByChapter(taricCode);
  const vatRate = vatByChapter.rate;
  const vatType = vatByChapter.type;
  const vatBase = customsValue + totalDuty;
  const vatAmount = vatBase * (vatRate / 100);

  // Warnings
  const warnings = [];
  if (seasonalApplied) {
    warnings.push(`Arancel estacional: ${seasonalApplied.currentRate}% (${seasonalApplied.periodLabel})`);
    if (temporada.outOfDate) warnings.push('Los tipos de temporada de LUCI son de 2026 y 2027: comprueba el de esa fecha en el TARIC.');
    if (temporada.note) warnings.push(temporada.note);
  }
  // Regimenes 2xx: solo para los paises beneficiarios del SPG (TARIC, H1-12).
  if (/^2/.test(preference) && /^[A-Z]{2}$/.test(origin || '') && !grupoSpgDelPais(origin, calcDate)) {
    warnings.push(`${origin} no es país beneficiario del SPG: ${preferenceApplied
      ? `el tipo reducido es de «${preferenceApplied.agreement}», elige la preferencia de ese acuerdo.`
      : 'esa preferencia no se aplica. Si hay un acuerdo con ese país, elige la preferencia del acuerdo.'}`);
  }
  warnings.push(...precioDeEntrada.avisos);
  // El texto del catalogo trae los tramos del dia en que se cargo y dice que falta
  // el precio por 100 kg: con el aviso de la fecha elegida, se contradicen.
  if (avisoNoCalculable && precioDeEntrada.avisos.length > 0) {
    avisoNoCalculable = `LUCI no liquida el derecho de los productos con precio de entrada: ${liquidacion.totalDuty > 0 ? 'el arancel solo incluye una parte' : 'el arancel de 0 € no es el real'}. Compruébalo en el TARIC antes de declarar.`;
  }
  if (dutyInfo.antidumping?.applies) {
    warnings.push(`Producto sujeto a derechos antidumping desde ${dutyInfo.antidumping.countries?.join(', ')}`);
  }
  if (dutyInfo.quota?.applies) {
    warnings.push('Producto sujeto a contingentes arancelarios');
  }
  if (dutyInfo.supplementaryUnit?.required) {
    warnings.push(`Requiere unidades suplementarias: ${dutyInfo.supplementaryUnit.description}`);
  }
  if (dutyInfo.confidence && dutyInfo.confidence < 90) {
    warnings.push('Arancel estimado - verificar en TARIC oficial antes de declarar');
  }
  // Los avisos que genera getDutyInfo (derecho punitivo de Rusia/Bielorrusia)
  // tienen que llegar al resultado del calculo: si se quedan en getDutyInfo, la
  // liquidacion aplica un tipo u otro sin decir por que.
  if (dutyInfo.warnings?.length) {
    // El aviso generico del no calculable lo sustituye el del resultado del calculo.
    const generico = avisoNoCalculable || resueltoPorTemporada ? avisosDeProcedencia(dutyInfo.dutyOrigin)[0] : null;
    warnings.push(...dutyInfo.warnings.filter((w) => w !== generico));
  }
  if (avisoNoCalculable) warnings.push(avisoNoCalculable);
  warnings.push(...avisosDeCalculo);
  if (dutyInfo.dutyOrigin && !['taric_oficial', 'sin_derecho_oficial', 'no_calculable'].includes(dutyInfo.dutyOrigin.fuente)) {
    warnings.push('Arancel sin contrastar contra el TARIC oficial - verificar antes de declarar');
  }

  return {
    taricCode,
    description: dutyInfo.description,
    origin,
    customsValue: Math.round(customsValue * 100) / 100,

    // Derechos de importacion
    duties: {
      baseDutyRate: dutyInfo.dutyRate,
      effectiveDutyRate: effectiveDutyRate,
      dutyType: derecho.dutyType,
      adValoremDuty: Math.round(adValoremDuty * 100) / 100,
      specificDuty: Math.round(specificDuty * 100) / 100,
      antidumpingDuty: Math.round(customsValue * (antidumpingDuty / 100) * 100) / 100,
      totalDuty: Math.round(totalDuty * 100) / 100
    },

    // IVA
    vat: {
      rate: vatRate,
      type: vatType,
      description: vatByChapter.description,
      base: Math.round(vatBase * 100) / 100,
      amount: Math.round(vatAmount * 100) / 100
    },

    // Preferencia aplicada
    preferenceApplied,

    // Medidas especiales
    measures: dutyInfo.measures || [],
    antidumping: dutyInfo.antidumping,
    quota: dutyInfo.quota,
    // Derecho punitivo Rusia/Bielorrusia: se expone siempre que el codigo lo
    // tenga, con `applied` diciendo si ha entrado en esta liquidacion.
    sanction: dutyInfo.sanction || null,
    dutyOrigin: dutyInfo.dutyOrigin || null,
    // Codigo adicional con el que se ha liquidado, si el derecho depende de el.
    additionalCode: codigoAdicionalInfo,
    // Derecho oficial que LUCI no liquida: texto y dato que falta.
    dutyNotCalculable: estadoNoCalculable || (resueltoPorTemporada ? null : noCalculable(dutyInfo.dutyOrigin)),

    // Totales. Con `totalPending` son provisionales: suben si falta un sumando y
    // bajan si lo que falta es un maximo por unidad (relojes).
    totalPending,
    // Solo falta el derecho adicional: el porcentaje, y su preferencia, si se saben.
    pendingEntryPrice: precioDeEntrada.pendiente && !faltaOtroDato,
    totalTaxes: Math.round((totalDuty + vatAmount) * 100) / 100,
    totalToPay: Math.round((customsValue + totalDuty + vatAmount) * 100) / 100,

    // Informacion adicional
    supplementaryUnit: dutyInfo.supplementaryUnit,
    requiredDocuments: dutyInfo.requiredDocuments || [],
    warnings,

    // Aranceles estacionales
    seasonal: seasonalApplied,
    importDate: calcDate.toISOString().split('T')[0],

    // Metadata
    source: dutyInfo.source,
    confidence: dutyInfo.confidence || 95,
    calculatedAt: new Date()
  };
}

/**
 * Validar arancel con fuentes oficiales usando IA
 */
async function validateDutyRate(taricCode, currentRate, origin = null) {
  const prompt = `Verifica si el arancel ${currentRate}% es correcto para el codigo TARIC ${taricCode} en la UE (2026).
${origin ? `Pais de origen: ${origin}` : ''}

Responde con JSON:
{
  "isCorrect": boolean,
  "correctRate": X.X,
  "difference": X.X,
  "explanation": "string",
  "source": "string",
  "confidence": number
}`;

  try {
    const result = await aiService.callClaude(
      SONNET,
      'Eres un experto en aranceles de la UE. Valida aranceles con precision.',
      prompt
    );

    let jsonContent = result.content;
    const jsonMatch = jsonContent.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) {
      jsonContent = jsonMatch[1].trim();
    }

    return JSON.parse(jsonContent.trim());
  } catch (error) {
    logger.error('Error validating duty rate:', error.message);
    return null;
  }
}

// ============== Funciones auxiliares ==============

/**
 * Determinar tipo de IVA por capitulo TARIC segun Ley 37/1992 del IVA (Espana)
 * - 4% superreducido: productos de primera necesidad
 * - 10% reducido: alimentos en general, agua, productos sanitarios
 * - 21% general: todo lo demas
 */
function getVATRateByChapter(taricCode) {
  const code = taricCode.replace(/[\s.]/g, '');
  const chapter = code.substring(0, 2);
  const heading = code.substring(0, 4);
  const subheading = code.substring(0, 6);

  // === 4% SUPERREDUCIDO - Art. 91.Dos Ley 37/1992 + RDL 20/2022 ===
  // "Pan comun, harinas panificables, leche, quesos, huevos, frutas, verduras,
  //  hortalizas, legumbres, tuberculos y cereales, que tengan la condicion de
  //  productos naturales de acuerdo con el Codigo Alimentario"
  const superReduced = {
    chapters: [
      '07',  // Legumbres, hortalizas, raices y tuberculos (productos naturales frescos)
      '08',  // Frutas y frutos comestibles (productos naturales frescos)
      '10',  // Cereales (productos naturales)
      '30',  // Productos farmaceuticos de uso humano
    ],
    headings: [
      // Leche y productos lacteos basicos
      '0401', // Leche y nata sin concentrar
      '0402', // Leche y nata concentradas
      '0403', // Suero de mantequilla, yogur
      '0404', // Lactosuero
      // Huevos
      '0407', // Huevos de ave con cascara
      '0408', // Huevos sin cascara
      // Pan y harinas panificables
      '1101', // Harina de trigo
      '1102', // Harina de cereales (excepto trigo)
      '1905', // Pan, galletas (solo pan comun - partida generica)
    ],
    subheadings: [
      '190510', // Pan crujiente (Knackebrot)
      '190520', // Pan de especias
      '190590', // Los demas panes (pan comun)
    ]
  };

  // === 10% REDUCIDO - Art. 91.Uno Ley 37/1992 ===
  // Sustancias o productos utilizados habitual e idoneamente para la
  // nutricion humana o animal, incluidas las bebidas no alcoholicas
  const reduced = {
    chapters: [
      '01', // Animales vivos (para alimentacion)
      '02', // Carnes y despojos comestibles
      '03', // Pescados, crustaceos, moluscos
      '04', // Lacteos, huevos, miel (lo no cubierto por 4%)
      '05', // Otros productos de origen animal
      '06', // Plantas vivas, flores cortadas
      '09', // Cafe, te, yerba mate, especias
      '11', // Productos de molineria (lo no cubierto por 4%)
      '12', // Semillas oleaginosas, frutos diversos, plantas industriales
      '13', // Gomas, resinas y demas jugos
      '14', // Materias trenzables
      '15', // Grasas y aceites (incluido aceite de oliva)
      '16', // Preparaciones de carne, pescado, crustaceos
      '17', // Azucares y articulos de confiteria
      '18', // Cacao y sus preparaciones
      '19', // Preparaciones a base de cereales (lo no cubierto por 4%)
      '20', // Preparaciones de hortalizas, frutas u otros frutos
      '21', // Preparaciones alimenticias diversas
      '22', // Bebidas, liquidos alcoholicos y vinagre (solo no alcoholicas: 2201, 2202)
      '23', // Residuos industria alimentaria, piensos
    ],
    headings: [
      '2201', // Agua mineral y gaseada
      '2202', // Agua con adicion de azucar, bebidas no alcoholicas
    ]
  };

  // Verificar superreducido por subpartida especifica
  if (superReduced.subheadings && superReduced.subheadings.includes(subheading)) {
    return { rate: 4, type: 'super_reduced', description: 'IVA superreducido 4% - Productos primera necesidad (Art. 91.Dos Ley 37/1992)' };
  }

  // Verificar superreducido por partida (heading)
  if (superReduced.headings.includes(heading)) {
    return { rate: 4, type: 'super_reduced', description: 'IVA superreducido 4% - Productos primera necesidad (Art. 91.Dos Ley 37/1992)' };
  }

  // Verificar superreducido por capitulo
  if (superReduced.chapters.includes(chapter)) {
    return { rate: 4, type: 'super_reduced', description: 'IVA superreducido 4% - Productos primera necesidad (Art. 91.Dos Ley 37/1992)' };
  }

  // Verificar reducido por partida especifica (ej: agua y bebidas no alcoholicas)
  if (reduced.headings.includes(heading)) {
    return { rate: 10, type: 'reduced', description: 'IVA reducido 10% - Alimentos y bebidas (Art. 91.Uno Ley 37/1992)' };
  }

  // Verificar reducido por capitulo
  if (reduced.chapters.includes(chapter)) {
    // Excepciones dentro de capitulos reducidos: bebidas alcoholicas cap 22 (headings 2203-2208) van al 21%
    if (chapter === '22' && !['2201', '2202'].includes(heading)) {
      return { rate: 21, type: 'standard', description: 'IVA general 21% - Bebidas alcoholicas (Art. 90 Ley 37/1992)' };
    }
    return { rate: 10, type: 'reduced', description: 'IVA reducido 10% - Alimentos (Art. 91.Uno Ley 37/1992)' };
  }

  // 21% General - Todo lo demas (Art. 90 Ley 37/1992)
  return { rate: 21, type: 'standard', description: 'IVA general 21% (Art. 90 Ley 37/1992)' };
}

function normalizeCode(code) {
  return code.replace(/[\s.]/g, '').padEnd(10, '0').substring(0, 10);
}

function getEstimatedDuty(taricCode) {
  const chapter = taricCode.substring(0, 2);

  // Estimaciones basadas en capitulo
  const chapterEstimates = {
    // Animales y productos animales
    '01': { rate: 0, vat: 10, desc: 'Animales vivos' },
    '02': { rate: 12.8, vat: 10, desc: 'Carnes' },
    '03': { rate: 12, vat: 10, desc: 'Pescados' },
    '04': { rate: 9, vat: 10, desc: 'Lacteos, huevos' },

    // Productos vegetales
    '07': { rate: 10.4, vat: 4, desc: 'Legumbres, hortalizas' },
    '08': { rate: 8, vat: 4, desc: 'Frutas' },
    '10': { rate: 0, vat: 4, desc: 'Cereales' },

    // Productos alimenticios
    '16': { rate: 15, vat: 10, desc: 'Preparaciones de carne' },
    '17': { rate: 35, vat: 10, desc: 'Azucares' },
    '18': { rate: 8, vat: 10, desc: 'Cacao' },
    '19': { rate: 9, vat: 10, desc: 'Preparaciones de cereales' },
    '20': { rate: 17, vat: 10, desc: 'Preparaciones de legumbres' },
    '21': { rate: 12, vat: 10, desc: 'Preparaciones alimenticias' },
    '22': { rate: 0, vat: 21, desc: 'Bebidas' },

    // Quimicos
    '28': { rate: 5.5, vat: 21, desc: 'Productos quimicos inorganicos' },
    '29': { rate: 6.5, vat: 21, desc: 'Productos quimicos organicos' },
    '30': { rate: 0, vat: 4, desc: 'Productos farmaceuticos' },

    // Plasticos y caucho
    '39': { rate: 6.5, vat: 21, desc: 'Plasticos' },
    '40': { rate: 3, vat: 21, desc: 'Caucho' },

    // Textiles
    '50': { rate: 4, vat: 21, desc: 'Seda' },
    '51': { rate: 3.8, vat: 21, desc: 'Lana' },
    '52': { rate: 8, vat: 21, desc: 'Algodon' },
    '61': { rate: 12, vat: 21, desc: 'Prendas de punto' },
    '62': { rate: 12, vat: 21, desc: 'Prendas no de punto' },
    '63': { rate: 12, vat: 21, desc: 'Otros articulos textiles' },

    // Calzado
    '64': { rate: 8, vat: 21, desc: 'Calzado' },

    // Metales
    '72': { rate: 0, vat: 21, desc: 'Hierro y acero' },
    '73': { rate: 2.7, vat: 21, desc: 'Manufacturas de hierro' },
    '74': { rate: 0, vat: 21, desc: 'Cobre' },
    '76': { rate: 6, vat: 21, desc: 'Aluminio' },

    // Maquinaria y electronica
    '84': { rate: 0, vat: 21, desc: 'Maquinas y aparatos mecanicos' },
    '85': { rate: 0, vat: 21, desc: 'Maquinas y aparatos electricos' },

    // Vehiculos
    '87': { rate: 10, vat: 21, desc: 'Vehiculos' },

    // Instrumentos
    '90': { rate: 2.7, vat: 21, desc: 'Instrumentos opticos y medicos' },

    // Muebles
    '94': { rate: 0, vat: 21, desc: 'Muebles' },

    // Juguetes
    '95': { rate: 2.7, vat: 21, desc: 'Juguetes' }
  };

  const estimate = chapterEstimates[chapter] || { rate: 5, vat: 21, desc: 'Producto no clasificado' };

  return {
    code: taricCode,
    description: estimate.desc,
    dutyRate: estimate.rate,
    dutyType: 'ad_valorem',
    vatRate: estimate.vat,
    source: 'estimated',
    confidence: 60,
    warnings: ['Arancel ESTIMADO basado en capitulo. Verificar en TARIC oficial antes de declarar.']
  };
}

async function updateLocalDatabase(taricCode, dutyInfo) {
  try {
    // Un arancel traido del TARIC oficial NO se sobreescribe con uno de la IA.
    // Este camino solo se recorre cuando el codigo no estaba en el catalogo o no
    // tenia arancel, pero entre la consulta y la escritura puede haberse
    // repoblado, y degradar un dato verificado a una estimacion de la IA seria
    // perder justo la trazabilidad que costo conseguir.
    const existente = await TaricCode.findOne({ code: taricCode })
      .select('duties.origen')
      .lean();
    if (existente?.duties?.origen?.fuente === 'taric_oficial') {
      logger.debug(`No se sobreescribe ${taricCode}: arancel del TARIC oficial`);
      return;
    }

    // OJO: se escriben rutas puntuales (`duties.thirdCountry`), no el objeto
    // `duties` entero. Asignar `duties: { thirdCountry }` REEMPLAZA el
    // subdocumento y borra sus hermanos: el derecho especifico, la procedencia y
    // el recargo por sanciones desaparecian en silencio, dejando el codigo con
    // un unico ad valorem de la IA.
    await TaricCode.findOneAndUpdate(
      { code: taricCode },
      {
        $set: {
          code: taricCode,
          'description.es': dutyInfo.description_es || dutyInfo.description,
          'description.en': dutyInfo.description,
          'breakdown.chapter': taricCode.substring(0, 2),
          'breakdown.heading': taricCode.substring(0, 4),
          'breakdown.subheading': taricCode.substring(0, 6),
          'breakdown.cnCode': taricCode.substring(0, 8),
          'breakdown.taricCode': taricCode,
          level: 10,
          'duties.thirdCountry': dutyInfo.dutyRate,
          'duties.origen': { fuente: 'ia', consultadoEl: new Date(), metodo: 'estimacion_ia' },
          'vat.applicable': dutyInfo.vatRate || 21,
          supplementaryUnit: dutyInfo.supplementaryUnit || { required: false },
          measures: dutyInfo.measures || [],
          isLeaf: true,
          isActive: true,
          lastUpdated: new Date()
        }
      },
      { upsert: true }
    );
    logger.info(`Updated local DB with duty info for ${taricCode}`);
  } catch (error) {
    logger.warn(`Could not update local DB for ${taricCode}:`, error.message);
  }
}

/**
 * Limpiar cache en memoria
 */
function clearMemoryCache() {
  dutyCache.clear();
  logger.info('Duty cache cleared');
}

module.exports = {
  getDutyInfo,
  calculateDutiesWithAI,
  validateDutyRate,
  getArancelesFromAI,
  resolverSancion,
  getVATRateByChapter,
  clearMemoryCache
};
