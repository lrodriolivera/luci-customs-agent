/**
 * Lo que falta en un transito se dice antes de ofrecer el envio, con el dato
 * concreto. Reglas: guia NCTS6 v1.21 de la AEAT, mensaje CC015C.
 */
const { revisarTransito } = require('../../src/services/transitoCompleto');

const completo = (extra = {}) => ({
  transitType: 'T1',
  principal: { eori: 'ESB22477020', name: 'Titular' },
  departureOffice: { code: 'ES002801' },
  destinationOffice: { code: 'ES002901' },
  guarantee: { type: '1', grn: '26ES0002800000010', amount: 1500 },
  transport: { mode: '3' },
  locationAuthorisationNumber: '2801AAAAAC',
  consigneeEORI: 'ESB22477020',
  placeOfLoading: { country: 'ES', location: 'Algeciras' },
  goodsItems: [{
    description: 'Ropa', taricCode: '63021000', grossWeight: 25, netWeight: 20,
    packages: { count: 2, packageType: 'CT', marks: 'ABC 1-2' }, previousDocuments: [{ type: 'N337', reference: '2801600000101' }]
  }],
  ...extra
});
const partida = (extra) => ({ goodsItems: [{ ...completo().goodsItems[0], ...extra }] });

test('un tránsito completo no tiene faltas ni avisos', () => {
  expect(revisarTransito(completo())).toEqual({ faltan: [], avisos: [] });
});

test('HUMO-04: EORI y aduana imposibles, sin garantía ni documento previo', () => {
  const { faltan, avisos } = revisarTransito(completo({
    principal: { eori: 'NOVALE' }, destinationOffice: { code: 'XX99' }, guarantee: { type: '1' }, ...partida({ previousDocuments: [] })
  }), { isPRE: true });
  expect(faltan.join('|')).toMatch(/NOVALE.*XX99|XX99.*NOVALE/);
  expect(faltan.join('|')).toMatch(/Importe a cubrir/);
  expect(avisos.join('|')).toMatch(/Sin GRN.*pruebas/);
  expect(avisos.join('|')).toMatch(/sin documento previo/);
});

test('en producción la garantía y la ubicación no se suplen', () => {
  const { faltan } = revisarTransito(completo({ guarantee: { type: '1', amount: 1 }, locationAuthorisationNumber: '' }), { isPRE: false });
  expect(faltan.join('|')).toMatch(/GRN.*requerido/);
  expect(faltan.join('|')).toMatch(/Ubicación/);
});

test('lugar de carga: en producción se exige; en preproducción avisa del valor de prueba', () => {
  const sin = completo({ placeOfLoading: undefined });
  expect(revisarTransito(sin, { isPRE: false }).faltan).toEqual([expect.stringMatching(/Lugar de carga/)]);
  const pre = revisarTransito(sin, { isPRE: true });
  expect(pre.faltan).toEqual([]);
  expect(pre.avisos).toEqual([expect.stringMatching(/Valencia.*valor de prueba/)]);
  const conCiudad = completo({ placeOfLoading: undefined, principal: { eori: 'ESB22477020', name: 'T', address: { city: 'Vigo' } } });
  expect(revisarTransito(conCiudad, { isPRE: false })).toEqual({ faltan: [], avisos: [expect.stringMatching(/Vigo/)] });
});

test('el modelo guarda el lugar de carga', () => {
  const Transit = require('../../src/models/Transit');
  expect(new Transit(completo()).toObject().placeOfLoading).toEqual({ country: 'ES', location: 'Algeciras' });
});

test.each([
  [{ packages: undefined }, /número de bultos/],
  [{ packages: { count: 2, marks: 'A' } }, /clase de bulto/],
  [{ packages: { count: 2, packageType: 'CT' } }, /marcas de los bultos/],
  [{ netWeight: undefined }, /peso neto requerido/],
  [{ netWeight: 30 }, /no puede ser mayor que el bruto/],
  [{ description: 'x'.repeat(513) }, /513 caracteres y el máximo es 512/]
])('partida incompleta %#', (extra, esperado) => {
  expect(revisarTransito(completo(partida(extra))).faltan.join('|')).toMatch(esperado);
});

test('cero bultos y mercancía sin embalar sin marcas son válidos', () => {
  expect(revisarTransito(completo(partida({ packages: { count: 0, packageType: 'NE' } }))).faltan).toEqual([]);
});

test('contenedor mal formado falta; dígito de control que no cuadra avisa', () => {
  const con = (number) => revisarTransito(completo({ transport: { mode: '1', containers: [{ number }] } }));
  expect(con('MSCU1150584400').faltan.join('|')).toMatch(/MSCU1150584400/);
  expect(con('CSQU3054383')).toEqual({ faltan: [], avisos: [] });
  expect(con('CSQU3054384').avisos.join('|')).toMatch(/dígito de control/);
});
