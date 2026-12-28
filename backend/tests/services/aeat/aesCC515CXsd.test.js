/**
 * El cuerpo CC515CV1Ent que genera LUCI valida contra el XSD OFICIAL de la AEAT
 * (CC515CV1Ent.xsd + ES_CC515C_v514.xsd y tipos, guía AES V1.25).
 * Casos: autodespacho, representación directa e indirecta, en PRE y producción.
 * Requiere `xmllint` (libxml2); si no está instalado el bloque se omite.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expeditionToAesData } = require('../../../src/services/aeat/aesData');
const { buildAESExportXML } = require('../../../src/services/aeat/aesXmlBuilder');
const { TENANT_AGENTE, expedienteAes } = require('../../fixtures/aeat-aes/expedienteAes');

const XSD = path.join(__dirname, '../../fixtures/aeat-aes-xsd/CC515CV1Ent.xsd');
const hayXmllint = (() => {
  try { execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; }
})();

function cuerpo(expedition, isPRE = true) {
  const xml = buildAESExportXML(expeditionToAesData(expedition, { tenant: TENANT_AGENTE, isPRE }));
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + xml.match(/<ent:CC515CV1Ent[\s\S]*<\/ent:CC515CV1Ent>/)[0];
}

function validar(xml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aesxsd-'));
  const f = path.join(dir, 'aes.xml');
  fs.writeFileSync(f, xml);
  try {
    execFileSync('xmllint', ['--noout', '--schema', XSD, f], { stdio: 'pipe' });
    return '';
  } catch (e) {
    return String(e.stderr || e.message);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const autodespacho = () => expedienteAes({ client: { ...expedienteAes().client, eori: 'ESB22477020', nif: 'B22477020' } });

(hayXmllint ? describe : describe.skip)('CC515CV1Ent contra el XSD oficial', () => {
  test('autodespacho (exportador = tenant)', () => {
    expect(validar(cuerpo(autodespacho()))).toBe('');
  });
  test('exportador cliente con representación directa (Representative status 2)', () => {
    const xml = cuerpo(expedienteAes());
    expect(xml).toContain('<ent:Representative>');
    expect(validar(xml)).toBe('');
  });
  test('exportador cliente con representación indirecta', () => {
    expect(validar(cuerpo(expedienteAes({ representative: { representationType: 'indirect' } })))).toBe('');
  });
  test('exportador particular, sin EORI: clave I1033 en la cabecera (AES-10)', () => {
    const base = expedienteAes();
    const xml = cuerpo(expedienteAes({ client: { ...base.client, nif: '89890001K', eori: undefined }, declaration: { ...base.declaration, aes: { exportadorParticular: true, autorizacionDespacho: 'OCRE' } } }));
    expect(xml).toContain('<ent:code>I1033</ent:code>');
    expect(xml).toContain('<ent:referenceNumber>OCRE</ent:referenceNumber>');
    expect(validar(xml)).toBe('');
  });
  test('whisky con el régimen adicional de impuestos especiales', () => {
    const base = expedienteAes();
    const goods = [{ ...base.goods[0], taricCode: '2208303000', supplementaryUnits: 1680 }];
    const xml = cuerpo(expedienteAes({ goods, declaration: { ...base.declaration, aes: { regimenIiee: '125' } } }));
    expect(xml).toMatch(/<ent:AdditionalProcedure>\s*<ent:sequenceNumber>1<\/ent:sequenceNumber>\s*<ent:additionalProcedure>125</);
    expect(validar(xml)).toBe('');
  });
  test('salida indirecta y destinatario sin código postal, en producción', () => {
    const declaration = { ...expedienteAes().declaration, officeOfExit: 'ES004601', goodsLocation: '2801AAAAAC' };
    const consignee = { companyName: 'HK Ltd', address: { street: '1 Queen Rd', city: 'Hong Kong', country: 'HK' } };
    expect(validar(cuerpo(expedienteAes({ declaration, consignee }), false))).toBe('');
  });
  test('contenedores con precintos, transporte interior propio, escalas, transportista y expedidor', () => {
    const base = expedienteAes();
    const xml = cuerpo(expedienteAes({
      transportMode: 'maritime',
      goods: [base.goods[0], { ...base.goods[0], itemNumber: 2 }],
      transport: {
        ...base.transport, vehicleId: 'MSC ANNA', vehicleNationality: 'PA', documentType: 'BL',
        containers: [{ number: 'MSCU1234565', sealNumber: 'ES1, ES2', goodsItems: [1] }, { number: 'TGHU8842210', goodsItems: [2] }]
      },
      declaration: {
        ...base.declaration, officeOfExit: 'ES004601', goodsLocation: '2801AAAAAC',
        aes: {
          inlandTransportMode: '3', inlandVehicleId: '1234BCD', inlandVehicleNationality: 'ES',
          routingCountries: ['ES', 'MA', 'US'], carrierEori: 'NL123456789', consignorEori: 'ESB12345674'
        }
      }
    }), false);
    expect(validar(xml)).toBe('');
  });
  test('documentos de la casilla 44 de la partida: antes se guardaban y no se declaraban', () => {
    const documentosC44 = [{ tipo: 'N002', referencia: 'CERT-1' }, { tipo: 'Y901' }];
    const xml = cuerpo(expedienteAes({ goods: [{ ...expedienteAes().goods[0], documentosC44 }] }));
    expect(xml).toMatch(/<ent:type>N002<\/ent:type>\s*<ent:referenceNumber>CERT-1</);
    expect(xml).toMatch(/<ent:AdditionalReference>[\s\S]*<ent:type>Y901</);
    expect(validar(xml)).toBe('');
  });
  test('vehículo precintado sin contenedor', () => {
    expect(validar(cuerpo(expedienteAes({ transport: { ...expedienteAes().transport, containers: [{ sealNumber: 'ES1' }] } })))).toBe('');
  });
});

test('AES: exige el certificado de deforestación y admite el del operador posterior', () => {
  const deforestacion = [{ medida: '777', vigente: true, certificados: ['C716', 'Y188'] }];
  const datosCon = (documentosC44) => expeditionToAesData(expedienteAes({ goods: [{ ...expedienteAes().goods[0], documentosC44 }] }), { tenant: TENANT_AGENTE, isPRE: true, deforestacion });
  expect(() => datosCon([])).toThrow(/deforestación, partida 1: falta el certificado/);
  expect(buildAESExportXML(datosCon([{ tipo: 'Y188' }]))).toContain('Y188');
});
