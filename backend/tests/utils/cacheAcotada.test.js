const { CacheAcotada } = require('../../src/utils/cacheAcotada');

const crear = (extra) => new CacheAcotada({ maxEntradas: 2, maxTamano: 100, caducidadMs: 1000, ...extra });

test('descarta la entrada que lleva más tiempo sin usarse', () => {
  const c = crear();
  c.set('a', 1, 1);
  c.set('b', 2, 1);
  c.get('a');
  c.set('c', 3, 1);
  expect([c.get('a'), c.get('b'), c.get('c')]).toEqual([1, undefined, 3]);
});

test('respeta el tamaño total y no guarda lo que no cabe ni solo', () => {
  const c = crear({ maxEntradas: 10 });
  c.set('a', 1, 60);
  c.set('b', 2, 60);
  expect([c.size, c.tamano, c.get('b')]).toEqual([1, 60, 2]);
  c.set('enorme', 3, 101);
  expect([c.get('enorme'), c.get('b')]).toEqual([undefined, 2]);
});

test('caduca, y volver a guardar no cuenta dos veces', () => {
  const c = crear();
  const ahora = jest.spyOn(Date, 'now').mockReturnValue(0);
  c.set('a', 1, 10);
  c.set('a', 2, 10);
  expect(c.tamano).toBe(10);
  ahora.mockReturnValue(1000);
  expect(c.get('a')).toBeUndefined();
  expect([c.size, c.tamano]).toEqual([0, 0]);
});
