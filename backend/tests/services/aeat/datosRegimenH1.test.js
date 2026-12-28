const { datosRegimenDe, datosRegimenRecibidos, clientesPorPartidaRecibidos, regimenDePartidas, regimenDePartidasRecibido, CAMPOS } = require('../../../src/services/aeat/datosRegimenH1');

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
    expect(datosRegimenDe({})).toEqual(Object.fromEntries(CAMPOS.map((c) => [c, ''])));
    expect(CAMPOS).toEqual(expect.arrayContaining(['ivaImportador', 'paisDestino', 'autorizacionModo', 'aduanaSupervision', 'previoMrn']));
  });

  test('regímenes especiales y precedente: normaliza y valida', () => {
    const { errores, cambios } = datosRegimenRecibidos({
      autorizacionModo: 'numero', autorizacionNumero: 'es ipo0 2026000001', unidadRegimen: 'KGM', aduanaSupervision: 'es002801',
      previoClase: 'DUA', previoMrn: '26es002801i01d10r3', previoFechaFin: '2027-06-01'
    });
    expect(errores).toEqual([]);
    expect(cambios).toMatchObject({
      'declaration.datosRegimen.autorizacionNumero': 'ESIPO02026000001', 'declaration.datosRegimen.aduanaSupervision': 'ES002801',
      'declaration.datosRegimen.previoMrn': '26ES002801I01D10R3', 'declaration.datosRegimen.previoFechaFin': '2027-06-01'
    });
  });

  test.each([
    [{ autorizacionModo: 'otra' }], [{ autorizacionNumero: '123' }], [{ tipoDestinoFinal: 'N999' }], [{ unidadRegimen: 'LTR' }],
    [{ aduanaSupervision: '2801' }], [{ previoClase: 'XXX' }], [{ previoMrn: '26ES' }], [{ previoFechaFin: '2027-02-31' }], [{ previoFechaFin: 'mañana' }]
  ])('rechaza %j', (datos) => expect(datosRegimenRecibidos(datos).errores).toHaveLength(1));

  test('datos del régimen por partida', () => {
    const goods = [{ _id: 'a', itemNumber: 1, regimen: { referenciaMercancia: 'P1' } }, { _id: 'b', itemNumber: 2 }];
    expect(regimenDePartidas(goods)).toMatchObject({ a: { referenciaMercancia: 'P1', previoMrn: '', idComercial: '' }, b: { referenciaMercancia: '', previoPartida: '' } });
    expect(regimenDePartidasRecibido({ a: { gtin: '8412345678905', valorIntrinseco: '12,50', idComercial: ' SKU ' } }, goods).cambios.map((c) => c.valor)).toEqual(['SKU', '8412345678905', '12.50']);
    expect(regimenDePartidasRecibido({ a: { gtin: '12', valorIntrinseco: '-1', refFabricante: 'x'.repeat(71) } }, goods).errores).toHaveLength(3);
    expect(regimenDePartidasRecibido({ a: { referenciaMercancia: ' PED 2 ', previoPartida: 3 }, z: { previoMrn: 'x' } }, goods)).toEqual({
      errores: [], cambios: [{ good: goods[0], campo: 'referenciaMercancia', valor: 'PED 2' }, { good: goods[0], campo: 'previoPartida', valor: '3' }]
    });
    expect(regimenDePartidasRecibido({ b: { previoPartida: '0', referenciaMercancia: 'a:b', previoMrn: 'x' } }, goods).errores).toHaveLength(3);
    expect(regimenDePartidasRecibido(undefined, goods)).toEqual({ errores: [], cambios: [] });
    expect(regimenDePartidasRecibido([], goods).errores).toHaveLength(1);
  });
});
