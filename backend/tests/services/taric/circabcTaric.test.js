/** Que mes de CIRCABC se usa: uno que aun no ha empezado no cuenta. */
const { mesesPublicados, CARPETA_TARIC } = require('../../../src/services/taric/circabcTaric');

const carpeta = (id, name) => ({ id, name, type: '{x}folder' });
const ARBOL = {
  [CARPETA_TARIC]: [carpeta('a26', '2026'), carpeta('a27', '2027')],
  a26: [carpeta('nov', '11 - November'), carpeta('dic', '12 - December')],
  a27: [carpeta('ene', '01 - January')]
};
const cliente = { get: async (url) => ({ data: ARBOL[/spaces\/([^/]+)\/children/.exec(url)[1]] }) };
const primero = async (ahora) => (await mesesPublicados({ cliente, ahora: new Date(ahora) }))[0].id;

test('la carpeta de enero publicada en diciembre no se usa hasta el 1 de enero en España', async () => {
  expect(await primero('2026-12-30T04:00:00Z')).toBe('dic');
  expect(await primero('2026-12-31T22:59:00Z')).toBe('dic');
  expect(await primero('2026-12-31T23:01:00Z')).toBe('ene');
});
