/**
 * Sincronizacion del catalogo de contingentes con QUOTA (Comision Europea).
 *
 * El listado del año (~98 paginas) ya trae el saldo de cada contingente. El detalle,
 * que cuesta dos peticiones mas, solo se pide para los nuevos y para los que han
 * cambiado de saldo o de periodo: asi cabe en una tirada diaria. A los que siguen
 * igual se les renueva `syncedAt`, porque su saldo si se acaba de comprobar.
 *
 * Un contingente que falla se anota y conserva su fecha antigua: quien lo lea vera
 * que el saldo esta sin comprobar.
 */
const cliente = require('./quotaOfficialClient');
const quotaService = require('./quotaService');
const TariffQuota = require('../models/TariffQuota');

const PAUSA_MS = 300;
const INTENTOS = 3;
const ESPERA_REINTENTO_MS = 1500;

const espera = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/**
 * Un fallo de red no es «el contingente no existe». El primer intento reutiliza la
 * cookie; los siguientes van sin ella para que el cliente abra sesion nueva.
 */
async function consultarConReintentos(orden, ano, cookie, esperaMs) {
  let ultimo = null;
  for (let intento = 1; intento <= INTENTOS; intento++) {
    try {
      return await cliente.consultarContingente(orden, ano, intento === 1 ? cookie : null);
    } catch (err) {
      ultimo = err;
      await espera(intento * esperaMs);
    }
  }
  throw ultimo;
}

const sinCambios = (guardado, fila) => Boolean(guardado && fila.balance) &&
  guardado.startDate === fila.startDate &&
  guardado.endDate === fila.endDate &&
  guardado.balance?.amount === fila.balance.amount;

/** Reparte el listado entre lo que sigue igual y lo que hay que pedir en detalle. */
async function repartir(listado, ano, completo) {
  if (completo) return { iguales: [], cambiados: listado.map((f) => f.orderNumber) };
  const guardados = await TariffQuota.find({ year: ano }, { orderNumber: 1, startDate: 1, endDate: 1, balance: 1 }).lean();
  const porOrden = new Map(guardados.map((g) => [g.orderNumber, g]));
  const igual = (f) => sinCambios(porOrden.get(f.orderNumber), f);
  return {
    iguales: listado.filter(igual).map((f) => f.orderNumber),
    cambiados: listado.filter((f) => !igual(f)).map((f) => f.orderNumber)
  };
}

/**
 * @param {object} opciones
 * @param {number} opciones.ano
 * @param {string[]} [opciones.ordenes] - solo estos numeros de orden, sin listado
 * @param {number} [opciones.limite] - maximo de detalles que se piden
 * @param {boolean} [opciones.completo] - pide el detalle de todos
 * @param {boolean} [opciones.seco] - no escribe
 * @param {(p: object) => void} [opciones.alAvanzar]
 */
async function sincronizarContingentes({
  ano, ordenes = [], limite = 0, completo = false, seco = false,
  pausaMs = PAUSA_MS, esperaReintentoMs = ESPERA_REINTENTO_MS, alAvanzar = () => {}
}) {
  const consultadoEl = new Date();
  let cookie = await cliente.abrirSesion();

  let iguales = [];
  let aConsultar = ordenes;
  if (!ordenes.length) {
    const listado = await cliente.listarAno(ano, { cookie });
    if (!listado.length) throw new Error(`QUOTA no devolvió ningún contingente para ${ano}`);
    ({ iguales, cambiados: aConsultar } = await repartir(listado, ano, completo));
  }
  if (limite) aConsultar = aConsultar.slice(0, limite);

  if (iguales.length && !seco) {
    await TariffQuota.updateMany({ year: ano, orderNumber: { $in: iguales } }, { $set: { syncedAt: consultadoEl } });
  }

  const resultado = { ano, sinCambios: iguales.length, escritos: [], inexistentes: [], fallidos: [] };
  for (const [i, orden] of aConsultar.entries()) {
    try {
      const detalle = await consultarConReintentos(orden, ano, cookie, esperaReintentoMs);
      // La sesion caduca a mitad de la tirada: se sigue con la que haya reabierto el cliente.
      cookie = detalle?.cookieEnUso || cookie;
      if (!detalle) {
        resultado.inexistentes.push(orden);
      } else {
        if (!seco) await quotaService.guardarContingente({ ...detalle, orderNumber: orden, year: ano });
        resultado.escritos.push(orden);
      }
    } catch (err) {
      resultado.fallidos.push({ orden, error: err.message });
    }
    alAvanzar({ hechos: i + 1, total: aConsultar.length, ...resultado });
    await espera(pausaMs);
  }
  return resultado;
}

module.exports = { sincronizarContingentes };
