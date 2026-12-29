/**
 * Vinculacion a deposito aduanero en España: declaracion H2, regimen 71.
 *
 * La AEAT no la admite en el H1 (regla ESR0900, solo con destino Gibraltar): va
 * por el servicio DVDH2V1 y da lugar a un DVD. No se paga arancel ni IVA: quedan
 * en suspenso y la deuda potencial la cubre la garantia del deposito.
 *
 * Fuente: AEAT, «Servicio de presentacion de declaraciones DVD» v1.7 (reglas
 * R211, R23, R27, R316/318, R318/321, R339, R44, R5231 y condiciones C320 y C526).
 * Comprobado en la AEAT de pruebas el 28/12/2026: el mensaje se admite y solo
 * falla la autorizacion del deposito si no existe (error 6007).
 */
const { ErrorValidacion } = require('../forms/identificadorAduanero');
const { regimenDelExpediente } = require('../../config/regimenesH1');
const { cambioObligatorio } = require('../divisas/cambioDelExpediente');
const { valorConAjustes } = require('../forms/ajustesDelValor');
const { separarDocumentosC44 } = require('./documentosC44');
const { impuestoEspecialEnH1 } = require('./impuestoEspecial');
const { unidadesDeLaPartida } = require('./unidadesSuplementariasH1');
const { vaHaciaGibraltar } = require('./gibraltarH1');
const { CLASES_DE_PREVIO, MRN } = require('./regimenEspecial');
const {
  partes, conPais, ubicacionDe, ajustesPorPartida, valorEnEuros, exigenciaDeLaAeat, MODO_FRONTERA, AMBITOS_AUTORIZACION
} = require('./h1CauData');

const SERVICIO_H2 = 'DVDH2V1';
// R27: tipo de deposito segun la autorizacion (publico de tipo I, publico de tipo II y privado).
const TIPO_DE_DEPOSITO = Object.freeze({ CW1: 'R', CW2: 'S', CWP: 'U' });
const AUTORIZACION = /^[A-Z]{2}(CW1|CW2|CWP)[A-Z0-9]+$/;
const UBICACION = /^[A-Z0-9]{10}$/;
// R211: con estos precedentes la mercancia llega con la sumaria; con los demas, con el MRN del regimen anterior.
const PRECEDENTES_CON_SUMARIA = new Set(['00', '21']);
const A_GRANEL = new Set(['VG', 'VL', 'VO', 'VQ', 'VR', 'VS', 'VY']);
const VEHICULO = 'FR';
// C23: solo se admiten en la cabecera.
const SOLO_EN_CABECERA = new Set(['1005', '5004', 'C513', 'C514', 'Y041', 'Y042']);
// Los envia LUCI en su sitio: la autorizacion del deposito va en ED_2_7 y la ubicacion, en el 5018.
const LOS_PONE_LUCI = new Set(['5018', 'C517', 'C518', 'C519']);

const texto = (v) => String(v || '').trim() || null;
const redondear = (n) => Math.round(n * 100) / 100;

/** Regimen 71 en España: se declara en el H2. Con destino Gibraltar va en el H1. */
const esDepositoH2 = (declaration) => regimenDelExpediente(declaration || {}).startsWith('71') && !vaHaciaGibraltar(declaration);

function autorizacionDe(datos, faltan) {
  const numero = String(datos.autorizacionNumero || '').toUpperCase().replace(/\s/g, '');
  const tipo = AUTORIZACION.exec(numero)?.[1];
  if (!tipo) {
    faltan.push('número de la autorización del depósito aduanero (p. ej. ESCWP02026000001; lleva CW1, CW2 o CWP)');
    return null;
  }
  return { numero, tipo, tipoDeposito: TIPO_DE_DEPOSITO[tipo] };
}

/** Titular: en un deposito privado tiene que ser el declarante (R318/321). */
function titularDe(datos, autorizacion, declarante, faltan) {
  const privado = autorizacion?.tipo === 'CWP';
  const titular = conPais(datos.depositoTitular) || (privado ? declarante : null);
  if (!titular) faltan.push('EORI del titular del depósito aduanero');
  if (privado && titular && declarante && titular !== declarante) {
    faltan.push(`declarante: en un depósito privado (CWP) tiene que ser su titular (${titular}), y el de este expediente es ${declarante}`);
  }
  return titular;
}

function personasDe(expedition, declarante, faltan) {
  const { forma, importador, declarante: quienDeclara, representante } = partes(expedition, declarante, faltan);
  const correo = texto(declarante?.contact?.email);
  return {
    depositante: importador.id, declarante: quienDeclara.id, correo,
    esElMismo: forma !== '3',
    // C320: en el autodespacho no se declara representante; en la indirecta lo es el declarante.
    representante: forma === '2' ? representante.id : null,
    estatuto: forma === '1' ? null : forma
  };
}

/** Sumaria (337) o declaracion del regimen anterior (MRN con su clase delante, sin fecha). */
function previoDe(expedition, good, n, precedente, faltan) {
  if (PRECEDENTES_CON_SUMARIA.has(precedente)) {
    const sumaria = expedition.transport?.summaryDeclaration;
    const mrn = String(sumaria?.aeat?.mrn || sumaria?.number || '').trim().toUpperCase();
    if (!MRN.test(mrn)) faltan.push('MRN de la declaración sumaria');
    if (!(Number(sumaria?.item) > 0)) faltan.push('partida de la declaración sumaria');
    return { tipo: '337', referencia: mrn, partida: Number(sumaria?.item) };
  }
  const datos = expedition.declaration?.datosRegimen || {};
  const clase = CLASES_DE_PREVIO.includes(datos.previoClase) ? datos.previoClase : precedente === '71' ? 'DVD' : 'DUA';
  const mrn = String(good.regimen?.previoMrn || datos.previoMrn || '').trim().toUpperCase();
  if (!MRN.test(mrn)) faltan.push(`MRN de la declaración del régimen precedente ${precedente} de la partida ${n} (18 caracteres)`);
  return { tipo: 'MRN', referencia: `${clase}${mrn}`, partida: Number(good.regimen?.previoPartida) || n, unidad: 'KGMG', cantidad: good.grossWeight };
}

// ED 6/16: el mensaje del H2 admite dos codigos adicionales TARIC.
const MAX_ADICIONALES_TARIC = 2;
function adicionalesTaricDe(good, n, faltan) {
  const codigos = Array.from(good.codigosAdicionalesTaric || []);
  if (codigos.length > MAX_ADICIONALES_TARIC) faltan.push(`como mucho ${MAX_ADICIONALES_TARIC} códigos adicionales TARIC en la partida ${n}: el H2 no admite más`);
  return codigos;
}

function bultosDe(good, n, faltan) {
  const tipo = String(good.packages?.type || '').toUpperCase();
  if (!/^[A-Z0-9]{2}$/.test(tipo)) faltan.push(`tipo de bulto (código de dos letras) de la partida ${n}`);
  // C69: los vehiculos van uno a uno, con bastidor, marca y modelo.
  if (tipo === VEHICULO) faltan.push(`bastidor, marca y modelo de los vehículos de la partida ${n}: LUCI aún no los declara en el H2; presenta esta vinculación en la sede de la AEAT`);
  const aGranel = A_GRANEL.has(tipo);
  if (!aGranel && !(good.packages?.quantity > 0)) faltan.push(`número de bultos de la partida ${n}`);
  return { tipo, numero: aGranel ? null : good.packages?.quantity, marcas: texto(good.packages?.marks) || 'S/M' };
}

function partidaDe(expedition, good, indice, { regimen, cambio, ajustes, unidadesExigidas }, faltan) {
  const n = indice + 1;
  const codigo = String(good.taricCode || '').replace(/\D/g, '');
  if (codigo.length !== 10) faltan.push(`código TARIC de 10 dígitos de la partida ${n}`);
  if (!(good.grossWeight > 0)) faltan.push(`masa bruta de la partida ${n}`);
  if (!texto(good.originCountry)) faltan.push(`país de origen de la partida ${n}`);
  const descripcion = texto(good.descriptionEs) || texto(good.description);
  if (!descripcion) faltan.push(`descripción de la partida ${n}`);
  // R44: el importe de la base imponible es el valor en aduana, en euros.
  const baseImponible = redondear(valorConAjustes(valorEnEuros(good, cambio), ajustes[indice] || []));
  if (!(baseImponible > 0)) faltan.push(`valor de la partida ${n}`);
  return {
    numero: n, codigo, descripcion: descripcion?.slice(0, 512), baseImponible,
    masaBruta: good.grossWeight, masaNeta: good.netWeight > 0 ? good.netWeight : null,
    unidadesSuplementarias: unidadesDeLaPartida(good, unidadesExigidas[codigo] || exigenciaDeLaAeat(good, codigo), n, faltan),
    adicionalesTaric: adicionalesTaricDe(good, n, faltan),
    adicionalesNacionales: impuestoEspecialEnH1(good).adicionalesNacionales,
    regimen: { solicitado: regimen.slice(0, 2), previo: regimen.slice(2, 4) },
    origen: texto(good.originCountry)?.toUpperCase(),
    bultos: bultosDe(good, n, faltan),
    previo: previoDe(expedition, good, n, regimen.slice(2, 4), faltan),
    documentos: separarDocumentosC44(good.documentosC44).justificativos.filter((d) => !LOS_PONE_LUCI.has(d.tipo))
  };
}

const sinRepetir = (documentos) => [...new Map(documentos.map((d) => [`${d.tipo}:${d.referencia}`, d])).values()];

/**
 * @param {object} expedition
 * @param {{ declarante: object, cambio?: object, cambiosGastos?: object, mensajeId: string, lrn: string, unidadesExigidas?: object }} opciones
 * @returns {object} datos para `buildH2XML`
 * @throws {ErrorValidacion} 422 con `faltan`
 */
function expeditionToH2Data(expedition, { declarante, cambio, cambiosGastos = {}, mensajeId, lrn, unidadesExigidas = {} }) {
  const faltan = [];
  const declaration = expedition.declaration || {};
  const datos = declaration.datosRegimen || {};
  const goods = expedition.goods || [];
  const tipoCambio = cambioObligatorio(expedition, cambio);
  const personas = personasDe(expedition, declarante, faltan);
  const autorizacion = autorizacionDe(datos, faltan);
  const titular = titularDe(datos, autorizacion, personas.declarante, faltan);
  const ubicacion = ubicacionDe(expedition)?.slice(4) || null;
  if (!ubicacion) faltan.push('ubicación de las mercancías (recinto y almacén)');
  const enDeposito = String(datos.depositoUbicacion || ubicacion || '').toUpperCase();
  if (ubicacion && !UBICACION.test(enDeposito)) faltan.push('ubicación del depósito (recinto y almacén, 10 caracteres)');
  const modo = MODO_FRONTERA[String(expedition.transportMode || '').toLowerCase()];
  if (!modo) faltan.push('modo de transporte');
  const paisExportacion = texto(expedition.exporter?.country) || texto(goods[0]?.originCountry);
  if (!paisExportacion) faltan.push('país de expedición');
  if (goods.length === 0) faltan.push('al menos una partida');
  const ambito = texto(expedition.representative?.dispatchAuthorizationScope) || 'global';
  const porOperacion = personas.estatuto ? AMBITOS_AUTORIZACION[ambito] : null;

  const contexto = { regimen: regimenDelExpediente(declaration), cambio: tipoCambio, ajustes: ajustesPorPartida(expedition, tipoCambio, cambiosGastos, faltan), unidadesExigidas };
  const partidas = goods.map((g, i) => partidaDe(expedition, g, i, contexto, faltan));
  if (faltan.length > 0) {
    const unicos = [...new Set(faltan)];
    const error = new ErrorValidacion(`Faltan datos para presentar el H2 (depósito aduanero): ${unicos.join('; ')}`, { code: 'DATOS_H1_FALTANTES' });
    error.faltan = unicos;
    throw error;
  }
  const deCabecera = (d) => SOLO_EN_CABECERA.has(d.tipo);
  return {
    mensaje: { id: mensajeId },
    declaracion: { lrn, tipo: 'IM', tipoAdicional: 'A' },
    // R5231: declarar en otra aduana que la del recinto seria un despacho centralizado.
    aduana: `ES00${ubicacion.slice(0, 4)}`,
    ...personas,
    deposito: { ...autorizacion, titular, ubicacion: `ES00${enDeposito}` },
    ubicacion: `00${ubicacion}`,
    modoFrontera: modo,
    contenedores: (expedition.transport?.containers || []).map((c) => texto(c?.number)).filter(Boolean),
    paisDestino: 'ES', paisExportacion: paisExportacion.toUpperCase(),
    garantia: texto(datos.garantiaGRN),
    masaBruta: Math.round(partidas.reduce((s, p) => s + p.masaBruta, 0) * 1e6) / 1e6,
    documentos: sinRepetir([...(porOperacion ? [{ tipo: '1005', referencia: porOperacion }] : []), ...partidas.flatMap((p) => p.documentos.filter(deCabecera))]),
    partidas: partidas.map((p) => ({ ...p, documentos: p.documentos.filter((d) => !deCabecera(d)) }))
  };
}

/** La vista previa del H1 vale de resumen, pero se presenta otra declaracion y no se paga nada. */
const aplicarH2AVistaPrevia = (h1Data, datos) => ({
  ...h1Data, servicio: SERVICIO_H2, lrn: null, guarantee: datos.garantia ? { guaranteeType: null, grn: datos.garantia } : null,
  declarationHeader: { ...h1Data.declarationHeader, lrn: null, customsOfficeLodgement: datos.aduana, customsOfficePresentation: datos.aduana }
});

module.exports = { esDepositoH2, expeditionToH2Data, aplicarH2AVistaPrevia, SERVICIO_H2, TIPO_DE_DEPOSITO };
