/**
 * Datos propios de cada regimen del H1 (`declaration.datosRegimen`): lectura de
 * lo que manda la pantalla. Aqui solo se comprueba el formato; lo que exige cada
 * regimen se comprueba al preparar la declaracion.
 */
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

const LECTORES = {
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

module.exports = { datosRegimenDe, datosRegimenRecibidos, clientesPorPartidaRecibidos, CAMPOS };
