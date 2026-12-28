/** Normas de 2026 y 2027 del RAG: se encuentran, y las que aún no rigen lo dicen en el título. */
const { buscarPorPalabras, articulo, listaDeNormas } = require('../../../src/services/normativa/articulos');

const ids = (pregunta) => buscarPorPalabras(pregunta, 5).map((a) => a.id || a);

test.each([
  ['¿Qué contingente tiene un coche híbrido de China?', 'HIBR anexo II'],
  ['¿Cuándo entra en vigor el nuevo código aduanero?', 'CAU27 287'],
  ['¿La India pierde el SPG en cuero?', 'INDIA anexo II'],
  ['¿Qué documento prueba la fusión y colada del acero?', 'FUSION 1'],
  ['acero eléctrico precio mínimo por tonelada', 'AMGO anexo I'],
  ['¿Cuánto es la tasa de gestión de la Unión?', 'TASA2 1']
])('%s → %s', (pregunta, esperado) => expect(ids(pregunta)).toContain(esperado));

test.each(['¿Cuál es el plazo de depósito temporal?', '¿Quién puede ser representante aduanero?', '¿Cómo se calcula el valor en aduana?', '¿Cómo pido una garantía global?'])(
  'el código nuevo no tapa al vigente: %s', (pregunta) => expect(ids(pregunta).filter((id) => id.startsWith('CAU27'))).toEqual([]));

test('lo que aún no rige lleva la fecha en el título', () => {
  expect(articulo('CAU27 284').titulo).toMatch(/desde el 21\/9\/2027; hoy rige el 952\/2013/);
  expect(articulo('CAU27 74').titulo).toMatch(/desde el 1\/7\/2028/);
  expect(articulo('INDIA anexo II').titulo).toMatch(/Desde el 1\/7\/2027/);
  expect(articulo('ACEROC anexo I, categoría 1.A').titulo).toMatch(/Desde el 1\/1\/2027.*categoría 1\.A/);
});

test('todas las normas tienen tema para que el modelo las elija', () => expect(listaDeNormas()).not.toContain('undefined'));
