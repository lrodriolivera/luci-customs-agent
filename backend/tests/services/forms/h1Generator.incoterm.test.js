/**
 * h1Generator (vista previa cuando aún no se puede preparar el mensaje CAU):
 * el país del incoterm y el valor en aduana salen de las mismas reglas que el
 * H1 CAU (`lugarDeEntrega.js`, `ajustesDelValor.js`). Antes ponía «ES» a
 * cualquier incoterm y no restaba el transporte posterior a la entrada.
 */
const h1Generator = require('../../../src/services/forms/h1Generator');
const { lugarDeEntrega, avisoLugarDeEntrega } = require('../../../src/services/forms/lugarDeEntrega');

const TENANT = { name: 'Agencia Test SL', customsConfig: { eoriNumbers: { ES: 'ESA00000001' } } };

function expediente(incoterm, costs = {}) {
  return {
    client: {
      nif: 'B22477020', eori: 'ESB22477020', companyName: 'Cliente Test',
      address: { street: 'Calle Test 1', city: 'Barcelona', postalCode: '08001' }, contact: { name: 'Contacto' }
    },
    exporter: { companyName: 'Shenzhen Ltd', country: 'CN' },
    incoterm,
    goodsSummary: { totalPackages: 10, totalGrossWeight: 100, totalValue: 10000 },
    costs,
    transport: { arrivalPort: 'BARCELONA', departurePort: 'SHANGHAI' },
    goods: [{
      hsCode: '851830', taricCode: '8518300090', description: 'Auriculares', invoiceValue: 10000, currency: 'EUR',
      grossWeight: 100, netWeight: 95, packages: { quantity: 10, type: 'CT', marks: 'S/M' }, dutyRate: 0
    }]
  };
}

test('una ciudad del exportador que se llama como el puerto de llegada es el destino', () => {
  const exp = { ...expediente({ code: 'CIF', place: 'Cartagena' }), exporter: { country: 'CO', city: 'Cartagena' }, transport: { arrivalPort: 'CARTAGENA' } };
  expect(lugarDeEntrega(exp, 'CO').pais).toBe('ES');
  expect(avisoLugarDeEntrega(exp)).toBeNull();
});

describe('h1Generator: país del lugar del incoterm', () => {
  test('FOB: el lugar está en el país de expedición', () => {
    const { data } = h1Generator.generate(expediente({ code: 'FOB', place: 'Shanghai' }, { freight: 0, insurance: 0 }), {}, { tenant: TENANT });
    expect(data.goodsShipment.deliveryTerms).toEqual({ code: 'FOB', location: 'Shanghai', country: 'CN' });
  });

  test('DAP: el lugar está en España', () => {
    const { data } = h1Generator.generate(expediente({ code: 'DAP', place: 'Madrid' }, { freightAfterEntry: { amount: 0 } }), {}, { tenant: TENANT });
    expect(data.goodsShipment.deliveryTerms).toEqual({ code: 'DAP', location: 'Madrid', country: 'ES' });
  });
});

describe('CIF con el puerto de salida como lugar (H1-02, H1-13, H1-27)', () => {
  const cif = (place, extra = {}) => ({
    incoterm: { code: 'CIF', place }, exporter: { city: 'Hà Nội', country: 'VN' }, transport: { departurePort: 'Haiphong', arrivalPort: 'Valencia' }, ...extra
  });

  test('no se declara en España y se avisa', () => {
    expect(lugarDeEntrega(cif('HAIPHONG'), 'VN')).toEqual({ incoterm: 'CIF', lugar: 'HAIPHONG', pais: 'VN' });
    expect(lugarDeEntrega(cif('Ha Noi'), 'VN').pais).toBe('VN');
    expect(avisoLugarDeEntrega(cif('Haiphong'))).toMatchObject({ codigo: 'LUGAR_DEL_INCOTERM_EN_ORIGEN' });
  });

  test('con el puerto de destino sigue en España y sin aviso; con FOB no se avisa', () => {
    expect(lugarDeEntrega(cif('Valencia'), 'VN').pais).toBe('ES');
    expect(lugarDeEntrega(cif(''), 'VN')).toEqual({ incoterm: 'CIF', lugar: 'Valencia', pais: 'ES' });
    expect(avisoLugarDeEntrega(cif('Valencia'))).toBeNull();
    expect(avisoLugarDeEntrega(cif(''))).toBeNull();
    expect(avisoLugarDeEntrega({ ...cif('Haiphong'), incoterm: { code: 'FOB', place: 'Haiphong' } })).toBeNull();
  });
});

describe('h1Generator: transporte después de la entrada (BA)', () => {
  test('DAP: el transporte interior se resta del valor en aduana y de la base del IVA', () => {
    const { data } = h1Generator.generate(
      expediente({ code: 'DAP', place: 'Madrid' }, { freightAfterEntry: { amount: 400, currency: 'EUR' } }), {}, { tenant: TENANT }
    );
    expect(data.valuation.deductions.freightAfterImport).toBe(400);
    expect(data.valuation.customsValue).toBe(9600);
    expect(data.goodsItems[0].customsValue).toBe(9600);
    // La base del IVA tampoco lo lleva: así liquida la AEAT (PRE, 16/11/2026).
    expect(data.dutyTaxFee.vat.baseAmount).toBe(9600);
  });

  test('ajustes opcionales: cánones (AI) suman y comisiones de compra (BF) restan', () => {
    const costs = { otherAdjustments: [{ code: 'AI', amount: 300, currency: 'EUR' }, { code: 'BF', amount: 100, currency: 'EUR' }] };
    const { data } = h1Generator.generate(expediente({ code: 'CIF', place: 'Barcelona' }, costs), {}, { tenant: TENANT });
    expect(data.valuation.additions.royalties).toBe(300);
    expect(data.valuation.deductions.buyingCommissions).toBe(100);
    expect(data.valuation.customsValue).toBe(10200);
  });
});
