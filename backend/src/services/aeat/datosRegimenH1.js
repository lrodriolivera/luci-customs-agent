/**
 * Datos propios de cada regimen del H1 (`declaration.datosRegimen`): lectura de
 * lo que manda la pantalla. Aqui solo se comprueba el formato; lo que exige cada
 * regimen se comprueba al preparar la declaracion.
 */
const { CLASES_DE_PREVIO, TIPOS_DESTINO_FINAL, MODOS_AUTORIZACION, UNIDADES, MRN } = require('./regimenEspecial');
const { normalizarGtin } = require('./h7Identificadores');
const { UBICACIONES, TIPOS_DE_DEPOSITO, DOCUMENTOS_DE_RETORNO, MRN_CON_PARTIDA } = require('./gibraltarH1');
const { limpiarIva, esIvaValido, esIvaDeOtroEstado, ESTADOS_DE_DESTINO } = require('./ivaIntracomunitario');

const ivaEspanol = (nombre) => (v) => {
  const iva = limpiarIva(v);
  return iva && !(iva.startsWith('ES') && esIvaValido(iva))
    ? { error: `El número de IVA ${nombre} es español y lleva el prefijo ES (p. ej. ESB12345674)` } : { valor: iva };
};
const ivaDeCliente = (v) => {
  const iva = limpiarIva(v);
  return iva && !esIvaDeOtroEstado(iva)
    ? { error: 'El número de IVA del cliente es de otro Estado miembro y lleva el prefijo de su país (p. ej. FR12345678901; en Grecia, EL)' } : { valor: iva };
};

const NUMERO_DE_AUTORIZACION = /^[A-Z]{2}[A-Z0-9/.-]{3,48}$/;
const compacto = (v) => String(v || '').toUpperCase().replace(/\s/g, '');
const conForma = (forma, error) => (v) => {
  const valor = compacto(v);
  return valor && !forma.test(valor) ? { error } : { valor };
};
const unoDe = (lista, error) => (v) => {
  const valor = String(v || '').trim();
  return valor && !lista.includes(valor) ? { error } : { valor };
};
const autorizacion = conForma(NUMERO_DE_AUTORIZACION, 'El número de autorización empieza por el código del país (p. ej. ESIPO02026000001)');
const mrn = conForma(MRN, 'El MRN de la declaración anterior tiene 18 caracteres (p. ej. 26ES002801I0000017)');
const fecha = (error) => (v) => {
  const valor = String(v || '').trim();
  const esFecha = /^\d{4}-\d{2}-\d{2}$/.test(valor) && !Number.isNaN(Date.parse(valor)) && new Date(valor).toISOString().startsWith(valor);
  return valor && !esFecha ? { error } : { valor };
};

const LECTORES = {
  autorizacionModo: unoDe(MODOS_AUTORIZACION, 'El tipo de autorización no es válido'),
  autorizacionNumero: autorizacion,
  tipoDestinoFinal: unoDe(TIPOS_DESTINO_FINAL, 'El tipo de destino final es N990, C990 o D019'),
  ultimacionModo: unoDe(MODOS_AUTORIZACION, 'El tipo de autorización del régimen que se ultima no es válido'),
  ultimacionNumero: autorizacion,
  unidadRegimen: unoDe(UNIDADES, 'La unidad de control del régimen es KGM o NAR'),
  aduanaSupervision: conForma(/^[A-Z]{2}[A-Z0-9]{6}$/, 'La aduana de supervisión tiene 8 caracteres (p. ej. ES002801)'),
  garantiaGRN: conForma(/^\d{2}[A-Z]{2}[A-Z0-9]{13}([A-Z]\d{6})?$/, 'El número de garantía (GRN) tiene 17 o 24 caracteres (p. ej. 26ESAGL2800000054)'),
  ioss: conForma(/^IM\d{10}$/, 'El número IOSS empieza por IM y sigue con 10 cifras'),
  previoClase: unoDe(CLASES_DE_PREVIO, 'La declaración anterior es DUA, DVD, IDA, RUN o TRS'),
  previoMrn: mrn,
  previoFechaFin: fecha('La fecha en que termina el plazo del régimen anterior no es válida'),
  // Deposito aduanero en España (H2).
  depositoTitular: conForma(/^[A-Z]{2}[A-Z0-9]{1,15}$/, 'El EORI del titular del depósito empieza por el código del país (p. ej. ESB12345674)'),
  depositoUbicacion: conForma(/^[A-Z0-9]{10}$/, 'La ubicación del depósito tiene 10 caracteres: recinto y almacén (p. ej. 2801AAAAAA)'),
  // Gibraltar.
  ubicacionGibraltar: unoDe(Object.keys(UBICACIONES), 'La ubicación en Gibraltar no es de la lista de la AEAT'),
  fechaEntradaGibraltar: fecha('La fecha de entrada en Gibraltar no es válida'),
  motivoGibraltar: (v) => {
    const valor = String(v || '').trim();
    return valor.length > 70 ? { error: 'Las circunstancias excepcionales admiten 70 caracteres' } : { valor };
  },
  depositoTipo: unoDe(TIPOS_DE_DEPOSITO, 'El tipo de depósito es C517, C518 o C519'),
  documentoGibraltar: unoDe(DOCUMENTOS_DE_RETORNO, 'El documento de Gibraltar es 1241, 1242 o 1243'),
  mrnGibraltar: conForma(MRN_CON_PARTIDA, 'El MRN del tránsito de Gibraltar tiene 18 caracteres, o 23 con la partida'),
  ivaImportador: ivaEspanol('del importador'),
  ivaRepresentanteFiscal: ivaEspanol('del representante fiscal'),
  ivaCliente: ivaDeCliente,
  paisDestino: (v) => {
    const pais = String(v || '').trim().toUpperCase();
    return pais && !ESTADOS_DE_DESTINO.includes(pais) ? { error: 'El país de destino es otro Estado miembro de la Unión Europea' } : { valor: pais };
  },
  regionDestino: (v) => {
    const region = String(v || '').trim().toUpperCase();
    return region && !/^[A-Z0-9]{1,3}$/.test(region) ? { error: 'La región de destino no es de la lista oficial' } : { valor: region };
  }
};
const CAMPOS = Object.keys(LECTORES);
const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Lo guardado, para el formulario: todos los campos, vacios si no hay. */
const datosRegimenDe = (declaration) => Object.fromEntries(CAMPOS.map((c) => [c, declaration?.datosRegimen?.[c] || '']));

/** @returns {{ errores: string[], cambios: Object<string, string|undefined> }} */
function datosRegimenRecibidos(datos) {
  if (datos === undefined) return { errores: [], cambios: {} };
  if (!esObjeto(datos)) return { errores: ['Los datos del régimen no son válidos'], cambios: {} };
  const errores = [];
  const cambios = {};
  for (const campo of CAMPOS.filter((c) => datos[c] !== undefined)) {
    const { error, valor } = LECTORES[campo](typeof datos[campo] === 'string' ? datos[campo] : '');
    if (error) errores.push(error);
    else cambios[`declaration.datosRegimen.${campo}`] = valor || undefined;
  }
  return { errores, cambios };
}

/** Numeros de IVA por partida (FR2) recibidos como { idDePartida: iva }; vacio = el del expediente. */
function clientesPorPartidaRecibidos(porPartida, goods) {
  if (porPartida === undefined) return { errores: [], cambios: [] };
  if (!esObjeto(porPartida)) return { errores: ['Los números de IVA por partida no son válidos'], cambios: [] };
  const errores = [];
  const cambios = [];
  for (const good of goods || []) {
    const recibido = Object.hasOwn(porPartida, String(good._id)) ? porPartida[String(good._id)] : undefined;
    if (recibido === undefined) continue;
    const { error, valor } = ivaDeCliente(typeof recibido === 'string' ? recibido : '');
    if (error) errores.push(`Partida ${good.itemNumber || ''}: ${error}`);
    else cambios.push({ good, iva: valor || undefined });
  }
  return { errores, cambios };
}

const libre = (nombre) => (v) => {
  const valor = String(v || '').trim();
  return valor.length > 70 ? { error: `${nombre} admite 70 caracteres` } : { valor };
};

const LECTORES_DE_PARTIDA = {
  // Ventas a distancia (F48, F53).
  idComercial: libre('el identificador comercial'),
  refFabricante: libre('la referencia del fabricante'),
  gtin: (v) => {
    const valor = String(v || '').replace(/[\s-]/g, '');
    return valor && !normalizarGtin(valor) ? { error: 'el código EAN o GTIN no es válido' } : { valor };
  },
  valorIntrinseco: (v) => {
    const valor = String(v ?? '').trim().replace(',', '.');
    return valor && !/^\d{1,6}(\.\d{1,2})?$/.test(valor) ? { error: 'el valor intrínseco es un importe en euros con dos decimales' } : { valor };
  },
  referenciaMercancia: (v) => {
    const valor = String(v || '').trim();
    return valor && !/^[\w./ -]{1,19}$/.test(valor) ? { error: 'la referencia de la mercancía admite 19 letras, cifras, puntos, barras o guiones' } : { valor };
  },
  previoMrn: mrn,
  previoPartida: (v) => {
    const valor = String(v ?? '').trim();
    return valor && !/^[1-9]\d{0,2}$/.test(valor) ? { error: 'la partida de la declaración anterior es un número del 1 al 999' } : { valor };
  }
};

/** Datos del regimen guardados en cada partida, para el formulario. */
const regimenDePartidas = (goods) => Object.fromEntries((goods || []).map((g) => [
  String(g._id), Object.fromEntries(Object.keys(LECTORES_DE_PARTIDA).map((c) => [c, String(g.regimen?.[c] ?? '')]))
]));

/** @returns {{ errores: string[], cambios: { good: object, campo: string, valor: string|undefined }[] }} */
function regimenDePartidasRecibido(porPartida, goods) {
  if (porPartida === undefined) return { errores: [], cambios: [] };
  if (!esObjeto(porPartida)) return { errores: ['Los datos del régimen por partida no son válidos'], cambios: [] };
  const errores = [];
  const cambios = [];
  for (const good of goods || []) {
    const recibido = Object.hasOwn(porPartida, String(good._id)) ? porPartida[String(good._id)] : undefined;
    if (!esObjeto(recibido)) continue;
    for (const campo of Object.keys(LECTORES_DE_PARTIDA).filter((c) => recibido[c] !== undefined)) {
      const { error, valor } = LECTORES_DE_PARTIDA[campo](['string', 'number'].includes(typeof recibido[campo]) ? recibido[campo] : '');
      if (error) errores.push(`Partida ${good.itemNumber || ''}: ${error}`);
      else cambios.push({ good, campo, valor: valor || undefined });
    }
  }
  return { errores, cambios };
}

module.exports = {
  regimenDePartidas, regimenDePartidasRecibido, datosRegimenDe, datosRegimenRecibidos, clientesPorPartidaRecibidos, CAMPOS
};
