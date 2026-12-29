/**
 * Antidumping, antisubvención y código adicional TARIC en el mensaje del H1, la
 * vista previa, el PDF y la comparación con la AEAT. Importes comprobados en la
 * AEAT de pruebas el 29/12/2026.
 */
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expeditionToH1CauData } = require('../../../src/services/aeat/h1CauData');
const { buildH1CauXML } = require('../../../src/services/aeat/h1CauXmlBuilder');
const { aplicarCauAVistaPrevia, vistaPreviaProvisional } = require('../../../src/services/aeat/h1CauVistaPrevia');
const { liquidacionDeclarada, compararLiquidacion } = require('../../../src/services/aeat/h1CauLiquidacion');
const { leerDerecho } = require('../../../src/services/taric/codigosAdicionales/derechoCondicionado');
const { datosPdfH1 } = require('../../../src/services/datosPdfH1');

const ESQUEMA = path.join(__dirname, '../../fixtures/aeat-cau/CC415AV1Ent.xsd');
const siHayXmllint = spawnSync('xmllint', ['--version']).status === 0 ? test : test.skip;
const AGENTE = { eori: 'ESB22477020', companyName: 'Agencia SL', contact: { name: 'Ana Ruiz', phone: '+34 910000000', email: 'aduanas@agencia.es' }, representationType: 'indirect' };
const EUR = { divisa: 'EUR', tipo: 1, mes: '2026-12', fuente: 'BCE' };

const expediente = (good = {}, declaration = {}) => ({
  transportMode: 'maritime',
  client: { companyName: 'Importadora SL', nif: 'B12345674', eori: 'ESB12345674', address: { street: 'Calle 1', city: 'Valencia', postalCode: '46001', country: 'ES' } },
  exporter: { companyName: 'Exportadora', address: '1 Test Road', city: 'Shanghai', postalCode: '200000', country: 'CN' },
  representative: { representationType: 'indirect' }, incoterm: { code: 'CIF', place: 'Valencia' },
  transport: {
    vehicleId: 'MSC AURORA', vehicleNationality: 'pa', documentType: 'BL', documentNumber: 'MSCU1', arrivalPort: 'Valencia', containers: [{ number: 'MSCU1234567' }],
    summaryDeclaration: { number: '28016000001', item: '1', aeat: { mrn: '26ES00280180000014', location: '2801AAAAAA' } }
  },
  declaration: { customsOffice: 'ES002801', lrn: '26ESB28D4A2FC2874376', regime: '40', additionalProcedure: '000', preference: '100', invoiceNumber: 'FAC-1', paymentMethod: 'A', ...declaration },
  goods: [{
    itemNumber: 1, description: 'Vajilla de porcelana', taricCode: '6911100090', originCountry: 'CN', grossWeight: 995, netWeight: 900,
    invoiceValue: 10000, currency: 'EUR', dutyRate: 12, vatRate: 21, packages: { quantity: 90, type: 'CT', marks: 'S/M' }, ...good
  }]
});
const medida = (tipo, derecho, codigo = '') => ({ tipo, codigo, norma: 'Reglamento 2025/1198', derecho, porcentaje: null, ramas: leerDerecho(derecho) });
const defensa = (...medidas) => [[{
  clave: 'defensa', obligatorio: true, sinCodigo: medidas.filter((m) => !m.codigo),
  opciones: [...new Set(medidas.map((m) => m.codigo).filter(Boolean))].map((c) => ({ codigo: c, descripcion: '', medidas: medidas.filter((m) => m.codigo === c) }))
}]];
const datos = (exp, codigosAdicionales) => expeditionToH1CauData(exp, { declarante: AGENTE, cambio: EUR, mensajeId: 'LUCI-0001', fecha: new Date('2026-12-29T09:30:00Z'), codigosAdicionales });
const faltan = (exp, codigos) => { try { datos(exp, codigos); return null; } catch (e) { return e; } };
const tributos = (d) => d.envio.partidas[0].tributos.map((t) => [t.tipo, t.bases[0].importe ?? t.bases[0].cantidad, t.bases[0].cuota]);
const PORCELANA = defensa(medida('552', '79.000 % '));
const PROVISIONAL = defensa(medida('551', '71.200 % ', '89AA'));
const GRN = { guaranteeGRN: '26ESAGL2800000054' };

function validar(d) {
  const cuerpo = /<soapenv:Body>\s*([\s\S]*?)\s*<\/soapenv:Body>/.exec(buildH1CauXML(d))[1];
  const fichero = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cc415a-')), 'mensaje.xml');
  fs.writeFileSync(fichero, `<?xml version="1.0" encoding="UTF-8"?>\n${cuerpo}`);
  try { execFileSync('xmllint', ['--noout', '--schema', ESQUEMA, fichero], { stdio: 'pipe' }); return null; } catch (e) { return String(e.stderr || e.message); }
}

describe('H1 con antidumping', () => {
  test('el definitivo es un A30 y entra en la base del IVA (26ES002801I01D41R6)', () => {
    expect(tributos(datos(expediente(), PORCELANA))).toEqual([['A00', 10000, 1200], ['A30', 10000, 7900], ['B00', 19100, 4011]]);
  });

  test('el código adicional va en la casilla 33; sin él, no se presenta', () => {
    const codigos = defensa(medida('552', '24.200 % ', '8999'));
    const d = datos(expediente({ codigosAdicionalesTaric: ['8999'] }), codigos);
    expect(d.envio.partidas[0].codigo.adicionalesTaric).toEqual(['8999']);
    expect(String(buildH1CauXML(d))).toContain('<taricAdditionalCode>8999</taricAdditionalCode>');
    const error = faltan(expediente(), codigos);
    expect(error.faltan).toEqual([expect.stringMatching(/^partida 1: falta el código adicional TARIC/)]);
    expect(error.conCodigoAdicional).toBe(true);
  });

  test('el provisional se garantiza: exige GRN aunque se pague al contado y no entra en el IVA (26ES002801I01D5BR0)', () => {
    const good = { codigosAdicionalesTaric: ['89AA'] };
    expect(faltan(expediente(good), PROVISIONAL).faltan).toEqual([expect.stringMatching(/GRN.*provisionales/)]);
    const d = datos(expediente(good, GRN), PROVISIONAL);
    expect(tributos(d)).toEqual([['A00', 10000, 1200], ['A35', 10000, 7120], ['B00', 11200, 2352]]);
    expect(d.garantias).toEqual([{ tipo: '1', referencias: [{ grn: GRN.guaranteeGRN }] }]);
  });

  test('sin provisionales, al contado sigue sin declararse garantía', () => {
    expect(datos(expediente({}, GRN), PORCELANA).garantias).toEqual([]);
  });

  test('en un retorno (sin arancel) no se declara el derecho', () => {
    const d = datos(expediente({ documentosC44: [] }, { regime: '40', additionalProcedure: 'C08' }), PORCELANA);
    expect(tributos(d).map((t) => t[0])).not.toContain('A30');
  });

  siHayXmllint('el XML con código, unidad y garantía valida contra el XSD oficial', () => {
    const porUnidad = defensa(medida('552', '38.980 EUR NAR ', 'C999'), medida('554', '3.750 EUR NAR ', 'C999'));
    expect(validar(datos(expediente({ codigosAdicionalesTaric: ['C999'], supplementaryUnits: 100 }), porUnidad))).toBeNull();
    expect(validar(datos(expediente({ codigosAdicionalesTaric: ['89AA'] }, GRN), PROVISIONAL))).toBeNull();
  });
});

describe('vista previa y PDF', () => {
  const generado = { declarationHeader: {}, goodsShipment: {}, goodsItems: [{}], dutyTaxFee: { importDuty: {}, vat: {}, antidumpingDuty: { payableAmount: 999 } } };

  test('enseñan el antidumping del mensaje y lo suman al total', () => {
    const h1Data = aplicarCauAVistaPrevia(generado, datos(expediente(), PORCELANA));
    expect(h1Data.dutyTaxFee).toMatchObject({ antidumpingDuty: null, totalDuty: 13111 });
    expect(h1Data.dutyTaxFee.tradeDefenceDuties).toEqual([expect.objectContaining({ item: 1, type: 'A30', rate: 79, payableAmount: 7900, guaranteed: false })]);
    expect(datosPdfH1({ goods: [], declaration: { h1Data } }).tributos.defensa).toHaveLength(1);
  });

  test('el provisional se enseña como garantizado y no suma', () => {
    const h1Data = aplicarCauAVistaPrevia(generado, datos(expediente({ codigosAdicionalesTaric: ['89AA'] }, GRN), PROVISIONAL));
    expect(h1Data.dutyTaxFee.totalDuty).toBe(3552);
    expect(h1Data.dutyTaxFee.tradeDefenceDuties[0].guaranteed).toBe(true);
  });

  test('si aún falta algo, no se da por calculada una liquidación que depende del código', () => {
    const exp = expediente();
    const previa = vistaPreviaProvisional(generado, { expedition: exp, declarante: AGENTE, faltan: ['x'], tenant: {}, conCodigoAdicional: true });
    expect(previa.dutyTaxFee).toMatchObject({ pendiente: true, totalDuty: null });
  });
});

describe('comparación con la AEAT', () => {
  test('el provisional cuadra: la AEAT lo da como garantía y repite el IVA garantizado', () => {
    const declarada = liquidacionDeclarada(String(buildH1CauXML(datos(expediente({ codigosAdicionalesTaric: ['89AA'] }, GRN), PROVISIONAL))));
    expect(declarada.total).toBe(3552);
    const aeat = { totalAPagar: 3552, partidas: [{ numero: 1, tributos: [
      { tipo: 'A00', bases: [{ importe: 10000, cuota: 1200, aGarantizar: 1200 }] },
      { tipo: 'B00', bases: [{ importe: 11200, cuota: 2352, aGarantizar: null }, { importe: 18320, cuota: null, aGarantizar: 3847.2 }] },
      { tipo: 'A35', bases: [{ importe: 10000, cuota: null, aGarantizar: 7120 }] }
    ] }] };
    expect(compararLiquidacion(declarada, aeat)).toMatchObject({ cuadra: true, diferencia: 0 });
  });
});
