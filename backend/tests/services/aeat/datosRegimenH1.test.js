const { datosRegimenDe, datosRegimenRecibidos, clientesPorPartidaRecibidos } = require('../../../src/services/aeat/datosRegimenH1');

describe('datos del régimen recibidos de la pantalla', () => {
  test('normaliza y borra lo que llega vacío; no toca lo que no llega', () => {
    expect(datosRegimenRecibidos({ ivaImportador: 'es b-1234567.4', ivaCliente: '' })).toEqual({
      errores: [],
      cambios: { 'declaration.datosRegimen.ivaImportador': 'ESB12345674', 'declaration.datosRegimen.ivaCliente': undefined }
    });
    expect(datosRegimenRecibidos(undefined)).toEqual({ errores: [], cambios: {} });
  });

  test.each([
    [{ ivaImportador: 'B12345674' }, /prefijo ES/],
    [{ ivaRepresentanteFiscal: 'FR12345678901' }, /representante fiscal/],
    [{ ivaCliente: 'ESB12345674' }, /otro Estado miembro/],
    [{ paisDestino: 'CN' }, /otro Estado miembro/],
    [{ regionDestino: 'PARIS' }, /región de destino/],
    ['texto', /no son válidos/], [null, /no son válidos/], [[], /no son válidos/]
  ])('rechaza %j', (datos, texto) => {
    const { errores, cambios } = datosRegimenRecibidos(datos);
    expect(errores).toEqual([expect.stringMatching(texto)]);
    expect(cambios).toEqual({});
  });

  test('ignora campos desconocidos y valores que no son texto', () => {
    expect(datosRegimenRecibidos({ $set: 'x', paisDestino: { $gt: '' } })).toEqual({ errores: [], cambios: { 'declaration.datosRegimen.paisDestino': undefined } });
  });

  test('IVA del cliente por partida', () => {
    const goods = [{ _id: 'a', itemNumber: 1 }, { _id: 'b', itemNumber: 2 }];
    expect(clientesPorPartidaRecibidos({ a: 'DE123456789', otra: 'x' }, goods)).toEqual({ errores: [], cambios: [{ good: goods[0], iva: 'DE123456789' }] });
    expect(clientesPorPartidaRecibidos({ b: 'DE1' }, goods).errores).toEqual([expect.stringMatching(/^Partida 2/)]);
    expect(clientesPorPartidaRecibidos('x', goods).errores).toHaveLength(1);
  });

  test('para el formulario, todos los campos', () => {
    expect(datosRegimenDe({})).toEqual({ ivaImportador: '', ivaRepresentanteFiscal: '', ivaCliente: '', paisDestino: '', regionDestino: '' });
  });
});
