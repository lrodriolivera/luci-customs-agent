/**
 * Origen de un contingente a partir del texto que publica QUOTA.
 *
 * La fuente da en «Orígenes» un nombre de pais («Túnez»), un grupo («Mercosur»),
 * «ERGA OMNES» o la descripcion del producto. Cuando es un pais o un grupo de
 * composicion conocida se puede decir si el origen declarado entra; en lo demas
 * no se afirma nada. Textos vistos en el listado de 2026 (1.708 contingentes).
 */
const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// Nombres de la fuente que no coinciden con los de Intl.DisplayNames.
const NOMBRES_DE_LA_FUENTE = {
  'feroe (islas)': 'FO',
  'africa del sur': 'ZA',
  'bosnia-hercegovina': 'BA',
  'rusia, federacion de': 'RU',
  'iran, republica islamica de': 'IR',
  'macedonia del norte': 'MK',
  moldavia: 'MD',
  bangladesh: 'BD'
};

const GRUPOS = {
  mercosur: ['AR', 'BR', 'PY', 'UY'],
  'america central': ['CR', 'GT', 'HN', 'NI', 'PA', 'SV']
};

const TODOS = new Set(['erga omnes', 'todos los terceros paises']);

const PAISES_POR_NOMBRE = (() => {
  const nombres = new Intl.DisplayNames(['es'], { type: 'region', fallback: 'none' });
  const mapa = new Map(Object.entries(NOMBRES_DE_LA_FUENTE));
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const codigo = String.fromCharCode(a, b);
      const nombre = nombres.of(codigo);
      if (nombre && !mapa.has(normalizar(nombre))) mapa.set(normalizar(nombre), codigo);
    }
  }
  return mapa;
})();

/** @returns {boolean|null} si el origen entra en el contingente; null si no se sabe. */
function origenAdmitido(textoOrigenes, pais) {
  const texto = normalizar(textoOrigenes);
  const origen = String(pais || '').trim().toUpperCase();
  if (!texto || !origen) return null;
  if (TODOS.has(texto)) return true;
  if (GRUPOS[texto]) return GRUPOS[texto].includes(origen);
  const codigo = PAISES_POR_NOMBRE.get(texto);
  return codigo ? codigo === origen : null;
}

module.exports = { origenAdmitido };
