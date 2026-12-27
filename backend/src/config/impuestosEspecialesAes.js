/**
 * Regimen adicional nacional (D.E. 1/11) de las exportaciones de productos
 * objeto de impuestos especiales. Sin el, la AEAT rechaza el CC515C con el
 * error 2014 («con IIEE exige AdditionalProcedure 121, 122, …»).
 *
 * Fuentes (consultadas el 27/12/2026):
 *  - Resolucion de 11 de julio de 2014 (BOE-A-2014-7683, texto consolidado),
 *    casilla 37.2, «Exportacion: codigos Impuestos Especiales».
 *  - Nota de la AEAT de 13/06/2024 sobre la devolucion de cuotas (121 y 127).
 * La lista de la pantalla (AesDatosSalida.jsx) debe tener estos mismos codigos.
 */
const CODIGOS_IIEE_AES = Object.freeze(['121', '122', '123', '124', '125', '126', '127', '128']);

// Bebidas alcoholicas y alcohol (2203 a 2208) y labores del tabaco (2402 y 2403).
const EXIGEN = /^(220[3-8]|240[23])/;
// Hidrocarburos: no todos los de estas partidas tributan; se admite sin exigirlo.
const ADMITEN = /^(2710|2711)/;

const cifras = (codigo) => String(codigo || '').replace(/\D/g, '');

const exigeRegimenIiee = (codigo) => EXIGEN.test(cifras(codigo));
const admiteRegimenIiee = (codigo) => exigeRegimenIiee(codigo) || ADMITEN.test(cifras(codigo));

module.exports = { CODIGOS_IIEE_AES, exigeRegimenIiee, admiteRegimenIiee };
