/**
 * Metricas de analytics calculadas contra la base de datos.
 *
 * Sustituye a _generateMetricValue(min, max) de analyticsService, que devolvia
 * numeros aleatorios que la UI presentaba como analitica real: en produccion
 * decia 150-300 declaraciones cuando en la base de datos habia 35, y la cifra
 * cambiaba en cada recarga.
 *
 * Todo lo que este fichero devuelve sale de una agregacion. Lo que NO se puede
 * calcular hoy no se inventa ni se aproxima: se declara no disponible con un
 * motivo legible, y el controlador responde 501. Decision de Luis, 3/Ago/2026.
 *
 * Estado de los datos al escribirlo:
 *   35 h7declarations   con duties.totalDue e importes reales
 *   25 expeditions      con status y canal, pero goodsSummary.totalValue = 0
 *   15 transits, 20 inspections, 30 deadlines, 14 requirements, 12 guarantees
 *    0 payments         <- por eso no hay recaudacion cobrada
 *
 * Toda funcion acepta tenantId y acota por el. Sin tenantId no filtra, que es
 * lo que necesitan los informes de plataforma; los controladores siempre lo
 * pasan desde el token.
 */

const mongoose = require('mongoose');
const { H7Declaration, Expedition, Transit, Inspection, Requirement, Guarantee, Payment, User } = require('../../models');
const logger = require('../../config/logger');
const { tipoOficial, aEuros } = require('../divisas/tiposCambioOficiales');
const { cambioAplicado } = require('../divisas/cambioDelExpediente');

/** Milisegundos en una hora, para los calculos de duracion. */
const MS_POR_HORA = 3600000;

/**
 * Motivos por los que una metrica no se puede calcular.
 * El controlador los devuelve tal cual en el 501: han de leerse sin contexto.
 */
const NO_DISPONIBLE = Object.freeze({
  SIN_PAGOS: 'No hay pagos registrados en el sistema: la recaudacion cobrada no se puede calcular',
  SIN_VALOR_MERCANCIA: 'Las declaraciones presentadas del periodo no tienen valor de mercancia informado',
  SIN_HISTORICO: 'No hay suficiente historico para proyectar: se necesitan al menos 90 dias de datos',
  SIN_MODELO: 'No hay modelo entrenado: las predicciones requieren un historico del que aun no se dispone',
  SIN_FUENTE_CUMPLIMIENTO: 'La analitica de cumplimiento detallada (errores, plazos, puntuacion, OEA, riesgos) no tiene datos de origen: solo se calculan las tasas de rechazo e inspeccion, disponibles en /api/analytics/dashboard',
  SIN_FUENTE_RENDIMIENTO: 'La analitica de rendimiento (productividad, tiempos por fase, automatizacion) no tiene datos de origen: solo el tiempo medio de despacho se mide, y esta en /api/analytics/dashboard',
  SIN_FUENTE_COMPARATIVA: 'La comparativa entre periodos no esta disponible: el cuadro de mando (/api/analytics/dashboard) ya incluye la tendencia contra el periodo anterior',
  SIN_FUENTE_CONSULTA: 'Las consultas analiticas libres no estan disponibles: no hay un motor de consulta sobre los datos reales; use los endpoints del cuadro de mando'
});

/**
 * Filtro base: acota por tenant y descarta borrados logicos.
 *
 * OJO con el tipo de tenantId. countDocuments() y find() castean la cadena a
 * ObjectId usando el esquema, pero aggregate() NO: su $match va contra el
 * documento crudo, de modo que un tenantId en cadena no casa con el ObjectId
 * almacenado y la agregacion devuelve vacio.
 *
 * Medido: countDocuments({tenantId: '6a57...'}) -> 35
 *         aggregate([{$match:{tenantId: '6a57...'}}]) -> 0
 *
 * Es un fallo especialmente traicionero aqui, porque un panel a cero se lee
 * como "no hay actividad" en vez de como un error. Se castea explicitamente.
 */
function _filtro(tenantId, extra = {}) {
  const f = { ...extra };
  if (tenantId) f.tenantId = _comoObjectId(tenantId);
  return f;
}

/** Convierte a ObjectId si la cadena lo es; si no, la deja tal cual. */
function _comoObjectId(valor) {
  if (valor instanceof mongoose.Types.ObjectId) return valor;
  const s = String(valor);
  return mongoose.Types.ObjectId.isValid(s) ? new mongoose.Types.ObjectId(s) : valor;
}

/** Filtro por rango de fechas sobre `campo` (createdAt por defecto), si se indica. */
function _conRango(filtro, desde, hasta, campo = 'createdAt') {
  if (!desde && !hasta) return filtro;
  const r = {};
  if (desde) r.$gte = new Date(desde);
  if (hasta) r.$lte = new Date(hasta);
  return { ...filtro, [campo]: r };
}

// Estado 63 de la AEAT: "Declaracion completa pendiente de activar" (Separata
// 30). Mismo valor que PREDECLARACION_PENDIENTE en declarationController: no se
// importa de ahi para no acoplar este servicio a un controlador, solo se repite
// la constante.
const ESTADO_PENDIENTE_DE_ACTIVAR = '63';

/**
 * MRN con la estructura de la UE: 18 caracteres = ano (2 cifras) + pais (2
 * letras) + identificador unico (12) + identificador de procedimiento (1 letra,
 * posicion 17) + digito de control (1).
 *
 * Fuente: Reglamento de Ejecucion (UE) 2015/2447, anexo B, estructura del MRN
 * (campo 4, «identificador de procedimiento»). Ejemplos de la AEAT en los
 * fixtures: 26ES009999I00270R1 (importacion, R), 26ES002801100321B8
 * (exportacion, B), 26ES002801500473J5 (transito, J).
 */
const FORMATO_MRN_UE = /^\d{2}[A-Z]{2}[A-Z0-9]{12}[A-Z][A-Z0-9]$/;

/** Letras de procedimiento del MRN: R/S declaracion de importacion, A/B exportacion. */
const PROCEDIMIENTO_IMPORTACION = ['R', 'S'];
const PROCEDIMIENTO_EXPORTACION = ['A', 'B'];

/**
 * Tipo de un expediente antiguo sin declaration.type, deducido en la consulta
 * (no se modifican datos). Conservador: solo H1 o AES cuando la letra del MRN
 * y el expediente cuentan lo mismo; si no, null y no se cuenta.
 *  - R/S (importacion) -> H1, salvo expediente de exportacion o con datos de
 *    H7 (el H7 tambien es importacion: su MRN lleva R).
 *  - A/B (exportacion) -> AES, salvo expediente de importacion.
 *  - cualquier otra letra (transito J/K/L, sumarias...) -> null.
 */
function _tipoDeducidoDelMrn() {
  const letra = { $substrCP: [{ $ifNull: ['$declaration.mrn', ''] }, 16, 1] };
  const operacion = { $ifNull: ['$operationType', null] };
  return {
    $switch: {
      branches: [
        {
          case: {
            $and: [
              { $in: [letra, PROCEDIMIENTO_IMPORTACION] },
              { $in: [operacion, ['import', null]] },
              { $eq: [{ $ifNull: ['$declaration.h7Data', null] }, null] }
            ]
          },
          then: 'H1'
        },
        {
          case: {
            $and: [
              { $in: [letra, PROCEDIMIENTO_EXPORTACION] },
              { $in: [operacion, ['export', null]] }
            ]
          },
          then: 'AES'
        }
      ],
      default: null
    }
  };
}

/**
 * Resumen de H1 y AES presentados en el rango.
 *
 * H1 y AES no tienen coleccion propia (a diferencia de H7Declaration o
 * Transit): viven en expedition.declaration, y se cuentan por la fecha de
 * presentacion (declaration.submittedAt), no por expedition.createdAt (que es
 * cuando se abrio el expediente, no cuando se presento la declaracion).
 *
 * Los expedientes antiguos con MRN pero sin declaration.type tambien cuentan:
 * su tipo se deduce del MRN (ver _tipoDeducidoDelMrn).
 *
 * No cuentan como presentadas:
 *  - las anuladas (declaration.cancelledAt)
 *  - las predeclaraciones pendientes de activar: estado 63 sin
 *    declaration.predeclaracion.activadaEn (el usuario aun no las ha activado
 *    ante la AEAT, asi que no hay declaracion en firme).
 *
 * El total liquidado prefiere lo que liquido la AEAT
 * (declaration.aeatResponse.liquidacion.totalAPagar) y, si no esta, cae a lo
 * calculado por LUCI (calculations.totalDuties + calculations.totalVat). El
 * arancel y el IVA por separado siempre son lo CALCULADO: la AEAT no desglosa
 * su total por tributo, asi que arancel+iva puede no coincidir con el total
 * liquidado, igual que para H7 lo liquidado y lo calculado pueden diferir.
 */
async function _resumenH1AES(tenantId, rango = {}) {
  const filas = await Expedition.aggregate([
    ..._etapasH1AESPresentados(tenantId, rango),
    {
      $group: {
        _id: '$_tipo',
        n: { $sum: 1 },
        totalDuties: { $sum: { $ifNull: ['$calculations.totalDuties', 0] } },
        totalVat: { $sum: { $ifNull: ['$calculations.totalVat', 0] } },
        totalLiquidado: {
          $sum: {
            $ifNull: [
              '$declaration.aeatResponse.liquidacion.totalAPagar',
              { $add: [{ $ifNull: ['$calculations.totalDuties', 0] }, { $ifNull: ['$calculations.totalVat', 0] }] }
            ]
          }
        }
      }
    }
  ]);

  const porTipo = { H1: 0, AES: 0 };
  let total = 0, totalDuties = 0, totalVat = 0, totalLiquidado = 0;
  for (const fila of filas) {
    // Defensivo: con el $match de las etapas, _id solo puede ser 'H1' o 'AES'.
    if (fila._id !== 'H1' && fila._id !== 'AES') continue;
    porTipo[fila._id] = fila.n;
    total += fila.n;
    totalDuties += fila.totalDuties || 0;
    totalVat += fila.totalVat || 0;
    totalLiquidado += fila.totalLiquidado || 0;
  }

  return { total, porTipo, totalDuties, totalVat, totalLiquidado };
}

/** Etapas que dejan solo los H1 y AES presentados en el rango, con _tipo y _presentadoEn. */
function _etapasH1AESPresentados(tenantId, { desde, hasta } = {}) {
  const filtroBase = _filtro(tenantId, {
    deletedAt: null,
    'declaration.cancelledAt': null,
    $or: [
      { 'declaration.type': { $in: ['H1', 'AES'] }, 'declaration.submittedAt': { $ne: null } },
      // Expedientes antiguos sin tipo: candidatos si su MRN tiene la forma de la UE.
      { 'declaration.type': null, 'declaration.mrn': FORMATO_MRN_UE }
    ]
  });

  return [
    { $match: filtroBase },
    {
      $addFields: {
        _tipo: { $ifNull: ['$declaration.type', _tipoDeducidoDelMrn()] },
        // Fecha de presentacion. Los antiguos sin submittedAt caen a la de la
        // respuesta de la AEAT y, si tampoco esta, a la apertura del expediente.
        _presentadoEn: {
          $ifNull: [
            '$declaration.submittedAt',
            { $ifNull: ['$declaration.aeatResponse.timestamp', '$createdAt'] }
          ]
        }
      }
    },
    { $match: _conRango({ _tipo: { $in: ['H1', 'AES'] } }, desde, hasta, '_presentadoEn') },
    {
      // Excluye la predeclaracion pendiente de activar: estado 63 y sin
      // activadaEn. $expr porque la condicion combina varios campos opcionales.
      $match: {
        $expr: {
          $not: {
            $and: [
              { $ne: ['$declaration.predeclaracion', null] },
              { $eq: [{ $ifNull: ['$declaration.predeclaracion.activadaEn', null] }, null] },
              {
                $in: [
                  ESTADO_PENDIENTE_DE_ACTIVAR,
                  [
                    { $ifNull: ['$declaration.aeatResponse.consulta.estado.operacionRegistrada', null] },
                    { $ifNull: ['$declaration.aeatResponse.responseCode', null] }
                  ]
                ]
              }
            ]
          }
        }
      }
    }
  ];
}

/**
 * Volumen de declaraciones por tipo y estado.
 *
 * H7 y NCTS (transitos) tienen coleccion propia. H1 y AES se generan desde el
 * expediente (ver _resumenH1AES): se cuentan los presentados por su fecha de
 * presentacion, no los que aun no se han enviado a la AEAT.
 */
async function volumenDeclaraciones(tenantId, { desde, hasta } = {}) {
  const filtro = _conRango(_filtro(tenantId, { deletedAt: null }), desde, hasta);

  const [h7, porEstado, transitos, h1aes] = await Promise.all([
    H7Declaration.countDocuments(filtro),
    H7Declaration.aggregate([
      { $match: filtro },
      { $group: { _id: '$status', n: { $sum: 1 } } }
    ]),
    Transit.countDocuments(_conRango(_filtro(tenantId), desde, hasta)),
    _resumenH1AES(tenantId, { desde, hasta })
  ]);

  const estados = Object.fromEntries(porEstado.map(e => [e._id || 'sin_estado', e.n]));

  return {
    total: h7 + transitos + h1aes.total,
    porTipo: { H7: h7, NCTS: transitos, H1: h1aes.porTipo.H1, AES: h1aes.porTipo.AES },
    porEstado: estados,
    // Lo que se presenta como "aceptadas" en la UI: los estados terminales
    // favorables del ciclo AEAT.
    aceptadas: (estados.accepted || 0) + (estados.released || 0),
    pendientes: (estados.pending || 0) + (estados.validating || 0) + (estados.draft || 0)
  };
}

/** Canales (circuitos) que asigna la AEAT. 'yellow' es el propio del H7 (bajo valor). */
const CANALES = ['green', 'yellow', 'orange', 'red'];

/** Status de expediente que codifican el canal (expedientes antiguos sin declaration.channel). */
const CANAL_POR_STATUS = {
  green_channel: 'green',
  yellow_channel: 'yellow',
  orange_channel: 'orange',
  red_channel: 'red'
};

/**
 * Reparto por canal aduanero (circuito verde/amarillo/naranja/rojo).
 *
 * Sale del canal que devolvio la AEAT y LUCI guardo:
 *  - expedition.declaration.channel: H1, H1 CAU, AES y H7 de expediente
 *    (declarationController al presentar y al consultar el estado).
 *  - H7Declaration.channel: H7 del manifiesto (h7Service).
 * Los expedientes antiguos sin declaration.channel caen a su status
 * (green_channel...). Antes SOLO se miraba el status, que se pierde en cuanto
 * el expediente pasa a levante o completed.
 *
 * NCTS (Transit) no tiene canal de la AEAT: no entra.
 * Un H7 enlazado a un expediente que ya cuenta su canal (mismo tenant, sin
 * borrar ni anular) no se cuenta dos veces. Los H7 anulados no cuentan.
 * El periodo se mide por la presentacion (submittedAt), no por la apertura del
 * expediente. Las declaraciones anuladas no cuentan.
 */
async function repartoPorCanal(tenantId, { desde, hasta } = {}) {
  const canalDelStatus = {
    $switch: {
      branches: Object.entries(CANAL_POR_STATUS).map(([status, canal]) => ({
        case: { $eq: ['$status', status] }, then: canal
      })),
      default: null
    }
  };

  const [deExpedientes, deH7] = await Promise.all([
    Expedition.aggregate([
      { $match: _filtro(tenantId, { deletedAt: null, 'declaration.cancelledAt': null }) },
      {
        $addFields: {
          _canal: { $ifNull: ['$declaration.channel', canalDelStatus] },
          _fecha: {
            $ifNull: [
              '$declaration.submittedAt',
              { $ifNull: ['$declaration.channelAssignedAt', '$createdAt'] }
            ]
          }
        }
      },
      { $match: _conRango({ _canal: { $in: CANALES } }, desde, hasta, '_fecha') },
      { $group: { _id: '$_canal', n: { $sum: 1 } } }
    ]),
    H7Declaration.aggregate([
      { $match: _filtro(tenantId, { deletedAt: null, status: { $ne: 'cancelled' }, channel: { $in: CANALES } }) },
      { $addFields: { _fecha: { $ifNull: ['$submittedAt', '$createdAt'] } } },
      { $match: _conRango({}, desde, hasta, '_fecha') },
      // Expediente enlazado que YA cuenta su canal en la rama de expedientes:
      // mismo tenant, sin borrar, sin anular y con canal (en la declaracion o
      // en el status). Si lo hay, el H7 no se suma otra vez.
      {
        $lookup: {
          from: Expedition.collection?.name || 'expeditions',
          let: { idExpediente: '$expedition', tenantH7: '$tenantId' },
          pipeline: [
            {
              $match: {
                $expr: { $and: [{ $eq: ['$_id', '$$idExpediente'] }, { $eq: ['$tenantId', '$$tenantH7'] }] },
                deletedAt: null,
                'declaration.cancelledAt': null,
                $or: [
                  { 'declaration.channel': { $in: CANALES } },
                  { status: { $in: Object.keys(CANAL_POR_STATUS) } }
                ]
              }
            },
            { $project: { _id: 1 } }
          ],
          as: '_expedienteConCanal'
        }
      },
      { $match: { _expedienteConCanal: { $size: 0 } } },
      { $group: { _id: '$channel', n: { $sum: 1 } } }
    ])
  ]);

  const canales = Object.fromEntries(CANALES.map(c => [c, 0]));
  for (const fila of [...deExpedientes, ...deH7]) {
    if (CANALES.includes(fila._id)) canales[fila._id] += fila.n;
  }
  const conCanal = Object.values(canales).reduce((a, b) => a + b, 0);

  return {
    canales,
    conCanalAsignado: conCanal,
    // El porcentaje se calcula sobre los que TIENEN canal, no sobre el total de
    // expedientes: incluir los que aun no han llegado a canal lo falsearia.
    porcentajes: Object.fromEntries(
      CANALES.map(c => [c, conCanal === 0 ? 0 : Math.round((canales[c] / conCanal) * 1000) / 10])
    )
  };
}

/**
 * Aranceles e IVA liquidados, sumados de las declaraciones H7 y de los H1/AES
 * presentados (ver _resumenH1AES: estos ultimos prefieren lo liquidado por la
 * AEAT para el total, y lo calculado para el desglose de arancel e IVA).
 *
 * Es lo LIQUIDADO (calculado en la declaracion o liquidado por la AEAT), no lo
 * COBRADO: para saber lo cobrado harian falta pagos, y no hay ninguno. Ver
 * recaudacionCobrada().
 */
async function derechosLiquidados(tenantId, { desde, hasta } = {}) {
  const [r] = await H7Declaration.aggregate([
    { $match: _conRango(_filtro(tenantId, { deletedAt: null }), desde, hasta) },
    {
      $group: {
        _id: null,
        arancel: { $sum: '$duties.tariff.amount' },
        iva: { $sum: '$duties.vat.amount' },
        total: { $sum: '$duties.totalDue' },
        n: { $sum: 1 }
      }
    }
  ]);
  const [h1aes, valor] = await Promise.all([
    _resumenH1AES(tenantId, { desde, hasta }),
    valorMercancia(tenantId, { desde, hasta })
  ]);

  const h7 = (!r || r.n === 0)
    ? { n: 0, arancel: 0, iva: 0, total: 0 }
    : { n: r.n, arancel: r.arancel || 0, iva: r.iva || 0, total: r.total || 0 };

  const declaraciones = h7.n + h1aes.total;
  if (declaraciones === 0) {
    return { declaraciones: 0, arancel: 0, iva: 0, total: 0, valorEnAduana: 0, medioPorDeclaracion: 0 };
  }

  const redondear = (x) => Math.round((x || 0) * 100) / 100;
  const total = h7.total + h1aes.totalLiquidado;

  return {
    declaraciones,
    arancel: redondear(h7.arancel + h1aes.totalDuties),
    iva: redondear(h7.iva + h1aes.totalVat),
    total: redondear(total),
    // La misma cifra que el informe: null si ninguna declaracion lo informa.
    valorEnAduana: valor.disponible ? valor.total : null,
    declaracionesSinValor: valor.sinValor,
    medioPorDeclaracion: redondear(total / declaraciones)
  };
}

/**
 * Tiempo medio de despacho: de la presentacion al levante.
 *
 * Solo entran las declaraciones con las dos marcas de tiempo. Devolver una
 * media sobre las que aun no tienen levante daria un numero optimista.
 */
async function tiemposDeDespacho(tenantId, { desde, hasta } = {}) {
  const filtro = _conRango(
    _filtro(tenantId, { deletedAt: null, submittedAt: { $ne: null }, releasedAt: { $ne: null } }),
    desde, hasta
  );

  const [r] = await H7Declaration.aggregate([
    { $match: filtro },
    { $project: { horas: { $divide: [{ $subtract: ['$releasedAt', '$submittedAt'] }, MS_POR_HORA] } } },
    {
      $group: {
        _id: null,
        media: { $avg: '$horas' },
        minimo: { $min: '$horas' },
        maximo: { $max: '$horas' },
        n: { $sum: 1 }
      }
    }
  ]);

  if (!r || r.n === 0) {
    return { muestra: 0, mediaHoras: null, minimoHoras: null, maximoHoras: null };
  }

  const h = (x) => Math.round(x * 10) / 10;

  return { muestra: r.n, mediaHoras: h(r.media), minimoHoras: h(r.minimo), maximoHoras: h(r.maximo) };
}

/**
 * Estados terminales de un expediente: ya no estan en curso. 'on_hold' NO lo es
 * (esta en pausa, sigue abierto) ni 'draft'.
 */
const ESTADOS_EXPEDIENTE_TERMINALES = ['levante', 'completed', 'cancelled'];

/**
 * Expedientes activos: los del tenant cuyo status no es terminal.
 *
 * Sin rango de fechas a proposito: un expediente sigue activo aunque se abriera
 * hace meses. Devuelve un numero (0 es un cero real).
 */
async function expedientesActivos(tenantId) {
  return Expedition.countDocuments(
    _filtro(tenantId, { deletedAt: null, status: { $nin: ESTADOS_EXPEDIENTE_TERMINALES } })
  );
}

/**
 * Cumplimiento: inspecciones, requerimientos y garantias.
 */
async function cumplimiento(tenantId, { desde, hasta } = {}) {
  const rango = (extra) => _conRango(_filtro(tenantId, extra), desde, hasta);

  // Las garantias NO se aislan por tenantId sino por `owner` (un usuario):
  // conviven dos criterios de aislamiento en el producto segun el modulo.
  // Filtrarlas por tenantId devolveria 0 con 12 documentos en la base, que se
  // leeria como "este cliente no tiene garantias".
  const garantiasDeUsuarios = tenantId
    ? { owner: { $in: await _usuariosDelTenant(tenantId) } }
    : {};

  const [inspecciones, requerimientos, garantias, reqPendientes] = await Promise.all([
    // Sin tenant: solo inspecciones sin tenant, nunca las de toda la plataforma
    // (utils/tenantListGuard exige tenantId en el filtro).
    Inspection.countDocuments(_conRango({ tenantId: tenantId ? _comoObjectId(tenantId) : null }, desde, hasta)),
    Requirement.countDocuments(rango({})),
    Guarantee.countDocuments(_conRango(garantiasDeUsuarios, desde, hasta)),
    Requirement.countDocuments(rango({ status: { $in: ['pending', 'in_progress'] } }))
  ]);

  return {
    inspecciones,
    requerimientos,
    requerimientosPendientes: reqPendientes,
    garantias
  };
}

/** _ids de los usuarios de un tenant, para los modelos que aislan por `owner`. */
async function _usuariosDelTenant(tenantId) {
  const usuarios = await User.find({ tenantId: _comoObjectId(tenantId) }).select('_id').lean();
  return usuarios.map(u => u._id);
}

/**
 * Recaudacion efectivamente cobrada.
 *
 * NO CALCULABLE mientras no haya pagos. Se comprueba en tiempo de ejecucion en
 * vez de asumirlo: en cuanto se registre el primer pago, esto empieza a
 * devolver una cifra real sin tocar el codigo.
 */
async function recaudacionCobrada(tenantId, { desde, hasta } = {}) {
  const filtro = _conRango(_filtro(tenantId, { status: 'completed' }), desde, hasta);
  const n = await Payment.countDocuments(filtro);

  if (n === 0) {
    return { disponible: false, motivo: NO_DISPONIBLE.SIN_PAGOS };
  }

  const [r] = await Payment.aggregate([
    { $match: filtro },
    { $group: { _id: null, total: { $sum: '$amount' }, n: { $sum: 1 } } }
  ]);

  return {
    disponible: true,
    pagos: r.n,
    total: Math.round((r.total || 0) * 100) / 100
  };
}

/** Importe de factura de un expediente en euros; null si falta o no se puede convertir. */
async function _facturaEnEuros(expediente) {
  const partidas = (expediente.goods || []).filter((g) => g.invoiceValue > 0);
  if (partidas.length === 0) return null;
  let total = 0;
  for (const { invoiceValue, currency } of partidas) {
    const divisa = String(currency || 'EUR').trim().toUpperCase();
    const cambio = await tipoOficial(divisa, { fecha: new Date(expediente._presentadoEn) })
      .catch((error) => {
        logger.warn(`[RealMetrics] Sin tipo de cambio de ${divisa}: ${error.message}`);
        return null;
      }) || cambioAplicado(expediente, divisa);
    if (!cambio) return null;
    total += aEuros(invoiceValue, cambio.tipo);
  }
  return total;
}

/** Valor en euros de un H1/AES presentado: en aduana si esta calculado; si no, el de factura. */
async function _valorEnEuros(expediente) {
  const c = expediente.calculations || {};
  // Los H1 importados sin valor estadistico copian ahi la factura en su divisa.
  const esFacturaSinConvertir = c.customsValue === c.invoiceTotal
    && String(c.invoiceCurrency || 'EUR').toUpperCase() !== 'EUR';
  if (c.customsValue > 0 && !esFacturaSinConvertir) return c.customsValue;
  return _facturaEnEuros(expediente);
}

const H7_SIN_PRESENTAR = ['draft', 'validating', 'pending'];

/**
 * Valor de la mercancia de las declaraciones PRESENTADAS en el periodo (H7, H1
 * y AES), en euros. Es la unica definicion: la usan la pantalla de analitica y
 * sus informes. No entran los expedientes sin presentar.
 *
 * Las declaraciones sin valor o en una divisa sin tipo de cambio no se suman:
 * se cuentan en `sinValor` para que quien lo lea sepa que falta algo.
 */
async function valorMercancia(tenantId, { desde, hasta } = {}) {
  const [filasH7, expedientes] = await Promise.all([
    H7Declaration.aggregate([
      { $match: _conRango(_filtro(tenantId, { deletedAt: null, status: { $nin: H7_SIN_PRESENTAR } }), desde, hasta) },
      { $group: { _id: null, total: { $sum: '$totals.customsValue' }, n: { $sum: 1 } } }
    ]),
    Expedition.aggregate([
      ..._etapasH1AESPresentados(tenantId, { desde, hasta }),
      {
        $project: {
          _presentadoEn: 1,
          appliedExchangeRate: 1,
          'calculations.customsValue': 1,
          'calculations.invoiceTotal': 1,
          'calculations.invoiceCurrency': 1,
          'goods.invoiceValue': 1,
          'goods.currency': 1
        }
      }
    ])
  ]);
  const h7 = filasH7[0] || { total: 0, n: 0 };

  let total = h7.total || 0;
  let sinValor = 0;
  // En serie: el tipo de cambio de un mes queda en memoria tras la primera vez.
  for (const expediente of expedientes) {
    const valor = await _valorEnEuros(expediente);
    if (valor === null) sinValor += 1;
    else total += valor;
  }

  const declaraciones = h7.n + expedientes.length;
  if (declaraciones > 0 && sinValor === declaraciones) {
    return { disponible: false, motivo: NO_DISPONIBLE.SIN_VALOR_MERCANCIA, declaraciones, sinValor };
  }
  return { disponible: true, declaraciones, sinValor, total: Math.round(total * 100) / 100 };
}

/**
 * Cuadro de mando completo, solo con lo calculable.
 *
 * Las secciones no disponibles vienen con { disponible: false, motivo } en vez
 * de un numero: quien lo consuma no puede confundirlas con un dato.
 */
async function cuadroDeMando(tenantId, opciones = {}) {
  try {
    const [declaraciones, canales, derechos, tiempos, compl, recaudacion, valor] = await Promise.all([
      volumenDeclaraciones(tenantId, opciones),
      repartoPorCanal(tenantId, opciones),
      derechosLiquidados(tenantId, opciones),
      tiemposDeDespacho(tenantId, opciones),
      cumplimiento(tenantId, opciones),
      recaudacionCobrada(tenantId, opciones),
      valorMercancia(tenantId, opciones)
    ]);

    return {
      simulated: false,   // <- lo que este fichero existe para poder decir
      generadoEn: new Date().toISOString(),
      declaraciones,
      canales,
      derechos,
      tiempos,
      cumplimiento: compl,
      recaudacion,
      valorMercancia: valor
    };
  } catch (error) {
    logger.error(`[RealMetrics] Error calculando el cuadro de mando: ${error.message}`);
    throw error;
  }
}

module.exports = {
  NO_DISPONIBLE,
  volumenDeclaraciones,
  repartoPorCanal,
  derechosLiquidados,
  tiemposDeDespacho,
  expedientesActivos,
  cumplimiento,
  recaudacionCobrada,
  valorMercancia,
  cuadroDeMando
};
