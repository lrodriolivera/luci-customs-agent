const { escapeRegex } = require('./escapeRegex');

const MAX_BUSQUEDA = 100;

/** Filtro de Mongo que busca un texto literal en varios campos; {} si no hay texto. */
function filtroDeTexto(texto, campos) {
  const limpio = typeof texto === 'string' ? texto.trim().slice(0, MAX_BUSQUEDA) : '';
  if (!limpio) return {};
  const expresion = { $regex: escapeRegex(limpio), $options: 'i' };
  return { $or: campos.map((campo) => ({ [campo]: expresion })) };
}

module.exports = { filtroDeTexto };
