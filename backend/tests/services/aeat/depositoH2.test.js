/** Vinculacion a deposito aduanero en España (H2, servicio DVDH2V1). */
const { esDepositoH2, expeditionToH2Data, aplicarH2AVistaPrevia } = require('../../../src/services/aeat/depositoH2');
const { buildH2XML, esMensajeH2 } = require('../../../src/services/aeat/h2XmlBuilder');
const { interpretarRespuestaH2 } = require('../../../src/services/aeat/h2Response');
const { combinacionH1 } = require('../../../src/config/regimenesH1');

const AGENTE = { eori: 'ESB22477020', companyName: 'Agencia SL', contact: { name: 'Ana Ruiz', phone: '+34 910000000', email: 'aduanas@agencia.es' } };
const PRIVADO = 'ESCWP02026000001';
const PUBLICO = 'ESCW102026000001';
const IMPORTADOR = 'ESB12345674';
const ROPA = { itemNumber: 1, description: 'Ropa de cama <algodón>', taricCode: '6302100000', originCountry: 'CN', grossWeight: 900, netWeight: 850, invoiceValue: 10000, currency: 'EUR', packages: { quantity: 80, type: 'CT' } };

const expediente = (regime, datosRegimen, { good = {}, tipo = 'direct', ...resto } = {}) => ({
  expeditionId: 'EXP-1', transportMode: 'maritime',
  client: { companyName: 'Importador SL', eori: IMPORTADOR, vatNumber: IMPORTADOR, address: { city: 'Madrid', postalCode: '28001', country: 'ES' } },
  exporter: { companyName: 'Exportador Ltd', country: 'CN' },
  representative: { representationType: tipo }, incoterm: { code: 'CIF', place: 'Valencia' },
  transport: { summaryDeclaration: { item: '1', aeat: { mrn: '26ES00280180000014', location: '2801AAAAAA' } } },
  declaration: { regime, datosRegimen }, goods: [{ ...ROPA, ...good }], ...resto
});
const datos = (regime, datosRegimen = { autorizacionNumero: PRIVADO }, opciones = {}) => expeditionToH2Data(expediente(regime, datosRegimen, opciones), {
  declarante: { ...AGENTE, representationType: opciones.tipo || 'direct' }, cambio: { divisa: 'EUR', tipo: 1 }, mensajeId: 'LUCI-12345', lrn: 'LUCI1'
});
function faltan(...a) {
  try { datos(...a); return []; } catch (e) { if (!e.faltan) throw e; return e.faltan; }
}

test('el 71 va en el H2 salvo con destino Gibraltar', () => {
  expect(esDepositoH2({ regime: '7100' })).toBe(true);
  expect(esDepositoH2({ regime: '7100', additionalProcedure: '5GA' })).toBe(false);
  expect(esDepositoH2({ regime: '4071' })).toBe(false);
  expect(esDepositoH2(undefined)).toBe(false);
});

test('el catálogo ofrece las combinaciones del H2', () => {
  expect(['7100', '7121', '7151', '7153', '7171'].map((c) => combinacionH1(c)?.grupo)).toEqual(Array(5).fill('Depósito aduanero'));
  expect(combinacionH1('7151').previo).toBe('mrn');
});

test('depósito privado en representación directa: el importador es depositante, declarante y titular', () => {
  const d = datos('7100');
  expect(d).toMatchObject({
    aduana: 'ES002801', ubicacion: '002801AAAAAA', depositante: IMPORTADOR, declarante: IMPORTADOR, representante: 'ESB22477020', estatuto: '2', esElMismo: true,
    deposito: { numero: PRIVADO, tipo: 'CWP', tipoDeposito: 'U', titular: IMPORTADOR, ubicacion: 'ES002801AAAAAA' }, masaBruta: 900
  });
  expect(d.partidas[0]).toMatchObject({ baseImponible: 10000, regimen: { solicitado: '71', previo: '00' }, previo: { tipo: '337', referencia: '26ES00280180000014', partida: 1 } });
});

test('mensaje: orden del esquema, datos escapados y sin indicador de prueba', () => {
  const mensaje = buildH2XML(datos('7100'));
  expect(esMensajeH2(mensaje)).toBe(true);
  expect(mensaje).toContain('Ropa de cama &lt;algodón&gt;');
  expect(mensaje).not.toContain('IndicadorTest');
  expect(mensaje).not.toMatch(/undefined|null|NaN/);
  const orden = ['ED_AduanaDeclaracion', 'ED_3_16_', 'ED_3_17_', 'ED_3_18_', 'ED_3_19_', 'ED_3_20_', 'ED_3_21_', 'ED_3_39_', 'ED_7_4_', 'ED_2_3_', 'ED_7_2_', 'ED_5_23_', 'ED_5_8_', 'ED_5_14_', 'ED_2_7_', 'ED_6_8_', 'ED_4_4_', 'ED_1_10_', 'ED_5_15_', 'ED_6_9_', 'ED_2_1_'].map((e) => mensaje.indexOf(`<e:${e}`));
  expect(orden).toEqual([...orden].sort((a, b) => a - b));
  expect(orden).not.toContain(-1);
});

test('indirecta: solo en depósito público, y el declarante es la agencia', () => {
  expect(faltan('7100', { autorizacionNumero: PRIVADO, depositoTitular: IMPORTADOR }, { tipo: 'indirect' })).toEqual([expect.stringMatching(/depósito privado/)]);
  const d = datos('7100', { autorizacionNumero: PUBLICO, depositoTitular: 'ESA00000000' }, { tipo: 'indirect' });
  expect(d).toMatchObject({ declarante: 'ESB22477020', depositante: IMPORTADOR, representante: null, estatuto: '3', esElMismo: false, deposito: { tipoDeposito: 'R', titular: 'ESA00000000' } });
  expect(buildH2XML(d)).not.toContain('ED_3_17_Declarante');
});

test('procedente de otro régimen: su MRN en vez de la sumaria', () => {
  const datosRegimen = { autorizacionNumero: PRIVADO, previoMrn: '26ES002801I0000017' };
  expect(datos('7151', datosRegimen).partidas[0].previo).toEqual({ tipo: 'MRN', referencia: 'DUA26ES002801I0000017', partida: 1, unidad: 'KGMG', cantidad: 900 });
  expect(datos('7171', datosRegimen).partidas[0].previo.referencia).toMatch(/^DVD/);
  expect(faltan('7153')).toEqual([expect.stringMatching(/régimen precedente 53/)]);
});

test('documentos: cada uno en su nivel; garantía y contenedores', () => {
  const d = datos('7100', { autorizacionNumero: PRIVADO, garantiaGRN: '26ESAGL2800000054', depositoUbicacion: '2801BBBBBB' }, {
    good: { documentosC44: [{ tipo: 'N851', referencia: 'CERT1' }, { tipo: '5004', referencia: 'CAE1' }] },
    transport: { containers: [{ number: 'MSCU1234565' }], summaryDeclaration: { item: '1', aeat: { mrn: '26ES00280180000014', location: '2801AAAAAA' } } }
  });
  expect(d.documentos.map((x) => x.tipo)).toEqual(['5004']);
  expect(d.partidas[0].documentos.map((x) => x.tipo)).toEqual(['N851']);
  expect(d.deposito.ubicacion).toBe('ES002801BBBBBB');
  const mensaje = buildH2XML(d);
  expect(mensaje).toContain('<c:ReferenciaGRN>26ESAGL2800000054</c:ReferenciaGRN>');
  expect(mensaje).toContain('<e:ED_7_2_Contenedor>1</e:ED_7_2_Contenedor>');
  // Error 6002 en la AEAT de pruebas si el contenedor va en la cabecera y la sumaria en la partida.
  expect(mensaje.split('</e:Cabecera>')[1]).toContain('<e:ED_7_10_Contenedores>MSCU1234565<');
  expect(mensaje.split('</e:Cabecera>')[0]).not.toContain('ED_7_10');
});

test('dice todo lo que falta', () => {
  const lista = faltan('7100', {}, { transportMode: undefined, transport: {}, good: { taricCode: '63', packages: { type: 'FR' } } });
  [/autorización del depósito/, /titular/, /ubicación de las mercancías/, /modo de transporte/, /sumaria/, /TARIC/, /bastidor/, /bultos/]
    .forEach((r) => expect(lista).toEqual(expect.arrayContaining([expect.stringMatching(r)])));
});

test('a granel no se declara el número de bultos', () => {
  expect(datos('7100', undefined, { good: { packages: { type: 'VL' } } }).partidas[0].bultos.numero).toBeNull();
});

test('vista previa: marca el servicio y la aduana', () => {
  expect(aplicarH2AVistaPrevia({ declarationHeader: { importer: 1 } }, datos('7100'))).toMatchObject({ servicio: 'DVDH2V1', declarationHeader: { importer: 1, customsOfficePresentation: 'ES002801' } });
});

const salida = (cuerpo) => `<env:Envelope xmlns:env="x"><env:Body><DVDH2V1Sal xmlns="y" xmlns:dvdt="z">${cuerpo}</DVDH2V1Sal></env:Body></env:Envelope>`;

test('respuesta: rechazo real de la AEAT (28/12/2026)', () => {
  const r = interpretarRespuestaH2(salida('<Respuesta><CodigoRespuesta>R</CodigoRespuesta><ED_2_5_NRL>LUCI1</ED_2_5_NRL></Respuesta><Errores><Error><dvdt:TipoError>F</dvdt:TipoError><dvdt:CodigoError>6007</dvdt:CodigoError><dvdt:DescripcionError>Autorizacion de Deposito inexistente o erronea</dvdt:DescripcionError><dvdt:EtiquetaConError>CABECERA.ED_2_7_Deposito.IdentificacionDeposito</dvdt:EtiquetaConError></Error></Errores>'));
  expect(r).toMatchObject({ success: false, servicio: 'DVDH2V1', tipo: 'error_funcional', lrn: 'LUCI1', errores: [{ codigo: '6007' }] });
  expect(r.error).toMatch(/inexistente.*ED_2_7_Deposito/);
});

test('respuesta: admisión, con la deuda solo garantizada', () => {
  const r = interpretarRespuestaH2(salida('<Respuesta><CodigoRespuesta>A</CodigoRespuesta><CodigoOperacion>0</CodigoOperacion><MRN>26ES002801D00001R0</MRN><Circuito>V</Circuito><FechaAdmision>20261228</FechaAdmision><HoraAdmision>234942</HoraAdmision><FechaLevante>20261228</FechaLevante><HoraLevante>234943</HoraLevante><TotalAgarantizar>3552.00</TotalAgarantizar><Partida><dvdt:ED_1_6_NumeroPartida>1</dvdt:ED_1_6_NumeroPartida><dvdt:CBimporteArancelCalculado>1200</dvdt:CBimporteArancelCalculado></Partida></Respuesta>'));
  expect(r).toMatchObject({ success: true, mrn: '26ES002801D00001R0', channel: 'green', fechaAdmision: '2026-12-28T23:49:42', levante: { fecha: '2026-12-28T23:49:43' }, liquidacion: { totalAPagar: 0, totalAGarantizar: 3552, partidas: [{ numero: 1, arancel: 1200 }] } });
});

test('respuesta: una predeclaración no tiene circuito', () => {
  expect(interpretarRespuestaH2(salida('<Respuesta><CodigoRespuesta>A</CodigoRespuesta><CodigoOperacion>1</CodigoOperacion><MRN>26ES002801D00001R0</MRN><Circuito>V</Circuito></Respuesta>')))
    .toMatchObject({ success: true, channel: null, estado: expect.stringMatching(/Predeclaración/) });
});

test('respuesta: vacía, ilegible, fallo del servidor y de otro servicio', () => {
  expect(interpretarRespuestaH2('').error).toMatch(/sin contenido/);
  expect(interpretarRespuestaH2('no es xml').success).toBe(false);
  expect(interpretarRespuestaH2('<a xmlns="x"><Fault><faultcode>env:Server</faultcode><faultstring>Caído</faultstring></Fault></a>')).toMatchObject({ tipo: 'fault', reintentable: true, error: 'Caído' });
  expect(interpretarRespuestaH2('<a xmlns="x"><b/></a>').error).toMatch(/DVDH2V1/);
});

test('el portal no pide pagar el 031 de una mercancía en depósito', () => {
  const { pagoTributosDe, admiteJustificante031 } = require('../../../src/services/portal/pagoTributos');
  const con = (servicio) => ({ declaration: { mrn: '26ES002801D00001R0', paymentMethod: 'A', aeatResponse: { servicio, liquidacion: { totalAPagar: 0, partidas: [] } } } });
  expect(pagoTributosDe(con('DVDH2V1'))).toMatchObject({ pendientePago: false, modelo031: null, h1Definitivo: false });
  expect(admiteJustificante031(con('DVDH2V1'))).toBe(false);
  expect(pagoTributosDe(con('CC415AV1')).pendientePago).toBe(true);
});
