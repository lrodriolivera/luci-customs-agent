const pdfGenerator = require('../../src/services/pdfGenerator');

const h1Data = {
  declarationHeader: { totalPackages: 90, declarant: { representativeStatus: '3' } },
  goodsShipment: { countryOfDispatch: 'CN', currency: 'USD', totalInvoicedAmount: 10000, placeOfUnloading: { location: 'ES002801AAAAAA' } },
  goodsItems: [{ statisticalValue: 8901.55, supportingDocuments: [{ type: 'N337', reference: '26ES00280180000014' }, { type: 'N380', reference: 'FAC-1' }] }],
  dutyTaxFee: {
    importDuty: { baseAmount: 8901.55, payableAmount: 1068.19 }, vat: { baseAmount: 9969.74, payableAmount: 2093.65 }, totalDuty: 3161.84, paymentMethod: 'R'
  }
};
const expedicion = (declaration) => ({
  expeditionId: 'EXP-1', createdAt: new Date(), transportMode: 'maritime',
  client: { companyName: 'Importadora SL', nif: 'B12345674' }, exporter: { companyName: 'Shenzhen Textiles', city: 'Shenzhen', country: 'CN' },
  representative: { companyName: 'Agencia SL', eori: 'ESB22477020' }, transport: { containers: [{ number: 'MSCU1234567' }] },
  goods: [{ description: 'Ropa', originCountry: 'CN', invoiceValue: 10000, currency: 'USD', dutyRate: 12, vatRate: 21 }], declaration
});

/** Texto de cada casilla y de cada celda que se dibuja en el PDF. */
async function dibujar(expedition) {
  const casillas = {};
  const original = pdfGenerator._drawBox;
  const espia = jest.spyOn(pdfGenerator, '_drawBox').mockImplementation(function dibujada(doc, num, label, value, ...resto) {
    casillas[num] = String(value ?? '');
    return original.call(this, doc, num, label, value, ...resto);
  });
  const PDFDocument = require('pdfkit');
  const textos = [];
  const escribir = PDFDocument.prototype.text;
  const espiaTexto = jest.spyOn(PDFDocument.prototype, 'text').mockImplementation(function escrito(t, ...resto) {
    textos.push(String(t));
    return escribir.call(this, t, ...resto);
  });
  try { await pdfGenerator.generateH1PDF(expedition, { tenant: {} }); } finally { espia.mockRestore(); espiaTexto.mockRestore(); }
  return { casillas, textos };
}

describe('PDF del H1 con los datos de la declaración (H1-18)', () => {
  test('exportador, divisa, países, bultos, ubicación y documentos', async () => {
    const { casillas, textos } = await dibujar(expedicion({ type: 'H1', h1Data }));
    expect(casillas[2]).toContain('Shenzhen Textiles');
    expect(casillas[6]).toBe('90');
    expect(casillas[14]).toBe('[3] Agencia SL\nESB22477020');
    expect(casillas[15]).toBe('CN');
    expect(casillas[19]).toBe('SI');
    expect(casillas[22]).toMatch(/^USD 10\.?000,00$/);
    expect(casillas[30]).toBe('ES002801AAAAAA');
    expect(casillas[44]).toBe('N337 26ES00280180000014, N380 FAC-1');
    expect(casillas[54]).toContain('Agencia SL');
    expect(textos.some((t) => /3\.?161,84/.test(t))).toBe(true);
    expect(textos).toContain('R');
  });

  test('la casilla 46 lleva el valor estadístico en euros, no los dólares de la factura (H1-18)', async () => {
    const con = await dibujar(expedicion({ type: 'H1', h1Data }));
    expect(con.textos).toContain('8901.55');
    expect(con.textos.filter((t) => t === '10000.00')).toHaveLength(1);
    const sin = await dibujar(expedicion({ type: 'H1' }));
    expect(sin.textos.filter((t) => t === '10000.00')).toHaveLength(1);
  });

  test('con el arancel sin calcular lo dice, no pone un total de 0,00', async () => {
    const { textos } = await dibujar(expedicion({ type: 'H1', h1Data: { ...h1Data, dutyTaxFee: { pendiente: true, importDuty: null, vat: null, totalDuty: null } } }));
    expect(textos.filter((t) => t === 'Sin calcular').length).toBeGreaterThanOrEqual(3);
  });
});
