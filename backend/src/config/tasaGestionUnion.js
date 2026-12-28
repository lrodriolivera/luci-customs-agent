/**
 * Tasa de gestion de la Union (tributo F00) en las ventas a distancia: 2 EUR por
 * categoria de articulo desde el 1/11/2026, sin fecha de fin y sin limite de valor.
 * La debe el deudor de la deuda aduanera y entra en la base del IVA a la importacion.
 * No es la gestion que cobra el transportista.
 *
 * Reglamento (UE) 2026/2108, art. 20 (http://data.europa.eu/eli/reg/2026/2108/oj),
 * Reglamento Delegado (UE) 2026/2152 (http://data.europa.eu/eli/reg_del/2026/2152/oj)
 * y guia del H7 de la AEAT v3.23: una por linea del H7.
 */
const { esVentaADistancia } = require('../services/aeat/h7Identificadores');

const TASA_GESTION_UNION = {
  fechaAplicacion: new Date('2026-10-31T23:00:00Z'), // 1/11/2026 a las 0:00 en la Peninsula
  importePorArticulo: 2.00
};

/** Tasa del envio H7 en euros: 0 si no es una venta a distancia o aun no se aplicaba. */
function tasaGestionUnion(declaration, fecha = new Date()) {
  if (fecha < TASA_GESTION_UNION.fechaAplicacion || !esVentaADistancia(declaration)) return 0;
  return TASA_GESTION_UNION.importePorArticulo * Math.max(declaration.items?.length || 0, 1);
}

module.exports = { TASA_GESTION_UNION, tasaGestionUnion };
