/** Copia del cuerpo recibido con solo los campos permitidos que trae. */
function soloCampos(datos, permitidos) {
  return Object.fromEntries(permitidos.filter((campo) => datos?.[campo] !== undefined).map((campo) => [campo, datos[campo]]));
}

module.exports = { soloCampos };
