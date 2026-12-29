/** Mensaje DVDH2V1Ent (vinculacion a deposito, H2), con el orden que exige su esquema. */
const { xml } = require('./xmlTemplate');

const BASE = 'https://www3.agenciatributaria.gob.es/static_files/common/internet/dep/aduanas/es/aeat';
const ENDPOINT_H2 = '/wlpl/ADDV-H2UC/ws/DVDH2V1SOAP';

const esNacional = (tipo) => /^\d/.test(tipo);
const siHay = (valor, fragmento) => (valor === null || valor === undefined || valor === '' ? '' : fragmento(valor));
const unidades = ({ unidad, cantidad }) => siHay(unidad, () => xml`<c:CodigoNumeroUnidades><c:UnidadMedidaTaric>${unidad}</c:UnidadMedidaTaric><c:NumeroUnidades>${cantidad}</c:NumeroUnidades></c:CodigoNumeroUnidades>`);

/** `conMedida`: las cantidades e importes solo se admiten en la partida (C232). */
const documento = (d, conMedida) => xml`<e:ED_2_3_DocCertifAutoriz>${esNacional(d.tipo)
  ? xml`<c:TipoDocumentoNacional>${d.tipo}</c:TipoDocumentoNacional>` : xml`<c:TipoDocumentoUE>${d.tipo}</c:TipoDocumentoUE>`}<c:IdentificadorDocumento>${d.referencia}</c:IdentificadorDocumento>${conMedida ? unidades(d) : ''}</e:ED_2_3_DocCertifAutoriz>`;

function cabecera(d) {
  return xml`<e:Cabecera>
<e:ED_AduanaDeclaracion>${d.aduana}</e:ED_AduanaDeclaracion>
<e:ED_2_5_NRL>${d.declaracion.lrn}</e:ED_2_5_NRL>
<e:ED_1_1_TipoDeclaracion>${d.declaracion.tipo}</e:ED_1_1_TipoDeclaracion>
<e:ED_1_2_TipoDeclaracionAdicional>${d.declaracion.tipoAdicional}</e:ED_1_2_TipoDeclaracionAdicional>
<e:ED_6_5_MasaBruta>${d.masaBruta}</e:ED_6_5_MasaBruta>
<e:ED_3_16_NumIdentifDepositante>${d.depositante}</e:ED_3_16_NumIdentifDepositante>
${d.esElMismo ? xml`<e:ED_3_17_Declarante><c:CodigoUE>00500</c:CodigoUE></e:ED_3_17_Declarante>` : ''}<e:ED_3_18_NumIdentifDeclarante>${d.declarante}</e:ED_3_18_NumIdentifDeclarante>
<e:ED_3_19_Representante><d:EmailNotificaDespacho>${d.correo}</d:EmailNotificaDespacho></e:ED_3_19_Representante>
${siHay(d.representante, (v) => xml`<e:ED_3_20_NumIdentifRepresentante>${v}</e:ED_3_20_NumIdentifRepresentante>`)}${siHay(d.estatuto, (v) => xml`<e:ED_3_21_CodEstatutoRepresentante>${v}</e:ED_3_21_CodEstatutoRepresentante>`)}
<e:ED_3_39_TitularAutorizacion><c:CodigoTipoAutorizacion>${d.deposito.tipo}</c:CodigoTipoAutorizacion><c:IdentificadorTitAutorizacion>${d.deposito.titular}</c:IdentificadorTitAutorizacion></e:ED_3_39_TitularAutorizacion>
<e:ED_7_4_ModoTransporteFrontera>${d.modoFrontera}</e:ED_7_4_ModoTransporteFrontera>
${[{ tipo: '5018', referencia: d.deposito.ubicacion }, ...d.documentos].map((x) => documento(x, false))}
<e:ED_7_2_Contenedor>${d.contenedores.length > 0 ? 1 : 0}</e:ED_7_2_Contenedor>
<e:ED_5_23_LocalizacionMercancias><c:Pais>ES</c:Pais><c:TipoUbicacion>B</c:TipoUbicacion><c:Cualificador>Y</c:Cualificador><c:LugarDeUbicacionCodificado><c:IdentificadorUbicacion>${d.ubicacion}</c:IdentificadorUbicacion></c:LugarDeUbicacionCodificado></e:ED_5_23_LocalizacionMercancias>
<e:ED_5_8_PaisDestino>${d.paisDestino}</e:ED_5_8_PaisDestino>
<e:ED_5_14_PaisExportacion>${d.paisExportacion}</e:ED_5_14_PaisExportacion>
<e:ED_2_7_Deposito><c:TipoDeposito>${d.deposito.tipoDeposito}</c:TipoDeposito><c:IdentificacionDeposito>${d.deposito.numero}</c:IdentificacionDeposito></e:ED_2_7_Deposito>
${siHay(d.garantia, (grn) => xml`<e:ED_8_3_Garantia><c:ReferenciaGRN>${grn}</c:ReferenciaGRN><c:Aduana>${d.aduana}</c:Aduana></e:ED_8_3_Garantia>`)}</e:Cabecera>`;
}

/** C02: los contenedores van en la partida, como el documento precedente (error 6002 si se mezclan niveles). */
const partida = (p, contenedores) => xml`<e:Partida>
<e:ED_1_6_NumeroPartida>${p.numero}</e:ED_1_6_NumeroPartida>
${p.documentos.map((x) => documento(x, true))}<e:ED_6_8_DescripcionMercancias>${p.descripcion}</e:ED_6_8_DescripcionMercancias>
<e:ED_6_14_15_CodigoMercancia><d:CodigoMercancia>${p.codigo.slice(0, 8)}</d:CodigoMercancia><d:CodigoTaricMercancia>${p.codigo.slice(8)}</d:CodigoTaricMercancia></e:ED_6_14_15_CodigoMercancia>
${(p.adicionalesTaric || []).map((a) => xml`<e:ED_6_16_CodigoAdicionalMercancia>${a}</e:ED_6_16_CodigoAdicionalMercancia>`)}${p.adicionalesNacionales.map((a) => xml`<e:ED_6_17_CodigoAdicionalNacionalMercancia>${a}</e:ED_6_17_CodigoAdicionalNacionalMercancia>`)}<e:ED_4_4_BaseImponible><c:Importe>${p.baseImponible.toFixed(2)}</c:Importe></e:ED_4_4_BaseImponible>
${siHay(p.masaNeta, (v) => xml`<e:ED_6_1_MasaNeta>${v}</e:ED_6_1_MasaNeta>`)}<e:ED_6_5_MasaBruta>${p.masaBruta}</e:ED_6_5_MasaBruta>
${siHay(p.unidadesSuplementarias, (v) => xml`<e:ED_6_2_UnidadesSuplementarias>${v}</e:ED_6_2_UnidadesSuplementarias>`)}${contenedores.map((c) => xml`<e:ED_7_10_Contenedores>${c}</e:ED_7_10_Contenedores>`)}<e:ED_1_10_Regimen><c:RegimenSolicitado>${p.regimen.solicitado}</c:RegimenSolicitado><c:RegimenPrevio>${p.regimen.previo}</c:RegimenPrevio></e:ED_1_10_Regimen>
<e:ED_5_15_PaisOrigen>${p.origen}</e:ED_5_15_PaisOrigen>
<e:ED_6_9_10_11_Bultos><c:TipoBulto>${p.bultos.tipo}</c:TipoBulto>${siHay(p.bultos.numero, (v) => xml`<c:NumeroBultos>${v}</c:NumeroBultos>`)}<c:MarcasExpedicion>${p.bultos.marcas}</c:MarcasExpedicion></e:ED_6_9_10_11_Bultos>
<e:ED_2_1_DocumentoPrecedente><c:Tipo>${p.previo.tipo}</c:Tipo><c:Referencia>${p.previo.referencia}</c:Referencia><c:Partida>${p.previo.partida}</c:Partida>${unidades(p.previo)}</e:ED_2_1_DocumentoPrecedente>
</e:Partida>`;

/** Mensaje de alta. El entorno lo da la direccion: `IndicadorTest` no se envia porque con S no se graba nada. */
function buildH2XML(datos) {
  return String(xml`<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:e="${BASE}/addv/h2uc/ws/DVDH2V1Ent.xsd" xmlns:d="${BASE}/addv/h2uc/ws/DVDTiposDeDatos.xsd" xmlns:c="${BASE}/cau/ws/CAUTiposDeDatos.xsd"><soapenv:Body><e:DVDH2V1Ent>
<e:Mensaje><e:SegmentosDeServicio><d:Id>${datos.mensaje.id}</d:Id></e:SegmentosDeServicio></e:Mensaje>
${cabecera(datos)}
${datos.partidas.map((p) => partida(p, datos.contenedores))}
</e:DVDH2V1Ent></soapenv:Body></soapenv:Envelope>`);
}

/** Si un mensaje ya preparado es del H2 (el reenvio de un mensaje guardado solo tiene su XML). */
const esMensajeH2 = (requestXML) => String(requestXML || '').includes('<e:DVDH2V1Ent>');

module.exports = { buildH2XML, esMensajeH2, ENDPOINT_H2 };
