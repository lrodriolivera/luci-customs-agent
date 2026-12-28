/**
 * Certificados de la casilla 44 con los que se cumple el Reglamento (UE)
 * 2023/1115 (EUDR, productos asociados a la deforestacion) al importar o exportar.
 *
 * Fuentes (consultadas el 28/12/2026):
 * - AEAT, Nota informativa NI 29/2026, de 1 de diciembre:
 *   https://sede.agenciatributaria.gob.es/static_files/AEAT_Intranet/Aduanas/Normativa/notas_inf/NI_29_2026.pdf
 * - TARIC de la Comision (CIRCABC, diciembre de 2026): medidas 776 (importacion)
 *   y 777 (exportacion), que dicen que certificados admite cada codigo.
 * - Reglamento (UE) 2023/1115, consolidado a 18/9/2026 (CELEX 02023R1115-20260918).
 */
const { hoyOrdenable } = require('../controles/medidasControl');

const NUMERO_DDD = /^[A-Z0-9]{14}$/; // «consta de 14 caracteres alfanumericos» (NI 29/2026)
const ALFANUMERICO = /^[A-Z0-9]+$/; // la NI no da la longitud del identificador simplificado
const CONVENCIONAL_TRANSITORIO = '99EU9999999999';
const CONVENCIONAL_PYME = '22EU2222222222';
// Solo valen si la Comision declara caido el sistema EUDR.
const DE_CONTINGENCIA = new Set(['00EU0000000000', 'S00EU000000000']);
const Y141_ULTIMO_DIA = '20270629';

const CERTIFICADOS = Object.freeze({
  C716: {
    nombre: 'Declaración de diligencia debida',
    explicacion: 'El caso normal: el importador o exportador ha presentado su declaración de diligencia debida en el sistema EUDR de la Comisión (TRACES).',
    numero: 'Número de referencia de la declaración: 14 letras y cifras', formato: NUMERO_DDD
  },
  C717: {
    nombre: 'Declaración simplificada',
    explicacion: 'Solo para micro o pequeños operadores primarios, que presentan una declaración simplificada única.',
    numero: 'Identificador de la declaración simplificada', formato: ALFANUMERICO
  },
  C720: {
    nombre: 'Reimportación por un operador posterior que no es pyme',
    explicacion: 'Productos que vuelven a la Unión y ya estaban cubiertos por una declaración anterior. La empresa no es pyme y está registrada en el sistema EUDR.',
    numero: 'Número que dio el proveedor (el de su declaración) o el número convencional', formato: ALFANUMERICO, soloReimportacion: true
  },
  C725: {
    nombre: 'Reimportación por un operador posterior pyme',
    explicacion: 'Productos que vuelven a la Unión y ya estaban cubiertos por una declaración anterior. La empresa es pyme y no tiene que estar registrada en el sistema EUDR.',
    numero: `Número que dio el proveedor (el de su declaración) o el convencional ${CONVENCIONAL_PYME}`, formato: ALFANUMERICO, soloReimportacion: true
  },
  C718: {
    nombre: 'Producto comercializado en la Unión durante el período transitorio',
    explicacion: 'Exportación o reimportación de un producto que se comercializó por primera vez en la Unión entre el 30 de junio de 2023 y el 30 de diciembre de 2026.',
    numero: `Número convencional ${CONVENCIONAL_TRANSITORIO}`, formato: new RegExp(`^${CONVENCIONAL_TRANSITORIO}$`), numeroFijo: CONVENCIONAL_TRANSITORIO
  },
  Y129: {
    nombre: 'Mercancía no incluida en el reglamento',
    explicacion: 'El código abarca más productos que los del anexo I y esta mercancía no es uno de ellos (por ejemplo, un mueble de metal o de bambú).'
  },
  Y132: {
    nombre: 'Materia prima producida antes del 29 de junio de 2023',
    explicacion: 'El producto está hecho con materias primas producidas antes de la entrada en vigor del reglamento. Hay que poder demostrar la fecha.'
  },
  Y133: {
    nombre: 'Producto usado, residuo o reciclado',
    explicacion: 'Productos usados o de segunda mano, residuos y recuperados cuando el anexo I lo prevé, o fabricados por completo con material que habría sido residuo.'
  },
  Y141: {
    nombre: 'Persona física, microempresa o pequeña empresa',
    explicacion: 'El operador ya era persona física, micro o pequeña empresa el 31 de diciembre de 2024. Solo se puede declarar hasta el 29 de junio de 2027 y no vale para la madera, el papel y los muebles que ya cubría el reglamento de la madera.'
  },
  Y142: {
    nombre: 'Envío entre particulares',
    explicacion: 'Envío de un consumidor a otro, sin actividad comercial.'
  },
  Y187: {
    nombre: 'Muestras o productos para análisis',
    explicacion: 'Muestras de valor y cantidad insignificantes para hacer pedidos, o productos que se van a examinar, analizar o ensayar.'
  },
  Y188: {
    nombre: 'Exportación por un operador posterior pyme',
    explicacion: 'La empresa que exporta es pyme, compró el producto en la Unión y no tiene que estar registrada en el sistema EUDR.'
  },
  Y190: {
    nombre: 'Embalajes que acompañan a otro producto',
    explicacion: 'Material de embalaje usado solo para sostener, proteger o transportar otro producto con el que se presenta.'
  },
  Y191: {
    nombre: 'Uso farmacéutico, correspondencia o publicidad',
    explicacion: 'Productos para fabricar medicamentos, u objetos de correspondencia y material informativo que acompañan a otro producto o se dan gratis, cuando el anexo I lo prevé.'
  },
  Y196: {
    nombre: 'Exportación por un operador posterior que no es pyme',
    explicacion: 'La empresa que exporta no es pyme, compró el producto en la Unión y está registrada en el sistema EUDR.'
  }
});

// Productos del antiguo reglamento de la madera, (UE) n.º 995/2010: la prorroga de
// las pequeñas empresas (Y141) no los alcanza (art. 38.3 del EUDR). El TARIC si la
// ofrece en 9406 10, asi que ese codigo no se bloquea.
const MADERA_YA_REGULADA = /^(4401|4403|4406|4407|4408|4409|441[0-6]|4418|47|48|9403(30|40|50|60|91))/;

const esCertificadoEudr = (tipo) => Object.hasOwn(CERTIFICADOS, tipo);

/**
 * Que tiene mal el numero de un certificado; null si esta bien o no es del EUDR.
 * @param {{ tipo: string, referencia?: string }} documento
 */
function problemaDelNumero({ tipo, referencia }) {
  const certificado = esCertificadoEudr(tipo) ? CERTIFICADOS[tipo] : null;
  if (!certificado?.formato || certificado.formato.test(String(referencia || ''))) return null;
  return `${tipo}: el número «${referencia || ''}» no es válido. ${certificado.numero}, sin espacios ni guiones`;
}

/** Por que un certificado no sirve para ese codigo en esa fecha; null si sirve. */
function motivoNoAdmitido(tipo, { codigo, fecha = new Date() }) {
  if (tipo !== 'Y141') return null;
  if (hoyOrdenable(fecha) > Y141_ULTIMO_DIA) return 'Y141 solo se podía declarar hasta el 29 de junio de 2027';
  return MADERA_YA_REGULADA.test(String(codigo || ''))
    ? 'Y141 no vale para este código: ya lo cubría el reglamento de la madera, (UE) n.º 995/2010' : null;
}

module.exports = { CERTIFICADOS, DE_CONTINGENCIA, esCertificadoEudr, problemaDelNumero, motivoNoAdmitido };
