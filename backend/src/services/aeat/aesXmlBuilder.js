/**
 * AES XML Builder - Declaracion de exportacion
 * Schema: CC515CV1Ent.xsd -> ES_CC515C_v514.xsd (formato EU EUCDM qualified)
 * Endpoint: /wlpl/ADEX-JDIT/ws/aes/CC515CV1SOAP
 * IMPORTANTE: elementFormDefault="qualified" - TODOS los hijos llevan prefijo ent:
 *
 * Reglas AEAT validadas 13/Feb/2026:
 * - Si EORI presente, NO enviar name/Address (reglas 1289/1290)
 * - Si additionalDeclarationType A: invoiceCurrency + totalAmountInvoiced obligatorios en ExportOperation
 * - Si no hay Representative, ContactPerson es obligatorio en Declarant
 * - Representative solo en representacion directa (status 2, Declarant = Exporter);
 *   en indirecta Declarant = agente y sin Representative (guia V1.25, p. 46 y 76-79)
 * - messageSender = NIF del firmante, sin prefijo ES (guia V1.25, p. 69)
 * - PhaseID solo en pruebas (guia V1.25, §25.5)
 * - Este builder no rellena huecos: los datos obligatorios los valida aesData.js
 * - security=2 obligatorio para destinos fuera UE con additionalDeclarationType A
 * - DeliveryTerms: UNLocode O (location+country) - no ambos
 * - LocationOfGoods qualifier Y: usa authorisationNumber, NO CustomsOffice
 * - DepartureTransportMeans + ActiveBorderTransportMeans obligatorios para modo carretera
 * - supplementaryUnits obligatorio si TARIC lo exige
 * - Origin obligatorio si countryOfExport=ES
 */

const { xml } = require('./xmlTemplate');
const { generateTransactionId } = require('./queryXmlBuilder');
const NS_ENT = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aduanas/es/aeat/adex/jdit/ws/aes/CC515CV1Ent.xsd';
const NS_SOAP = 'http://schemas.xmlsoap.org/soap/envelope/';

function buildAESExportXML(data) {
  const {
    lrn = '', declarationType = 'EX',
    additionalDeclarationType = 'A',
    security = '2',
    // Facturacion - van en ExportOperation
    invoiceCurrency = 'EUR', totalAmountInvoiced = 0,
    // Aduanas
    customsOfficeExport = '', customsOfficeExit = '',
    // Exportador
    exporterEORI = '', exporterName = '', exporterStreet = '', exporterCity = '', exporterPostcode = '', exporterCountry = 'ES',
    // Declarante (contacto obligatorio si no hay representante) y representante
    // (solo en representacion directa: { id, status: '2', contact })
    declarantEORI = '', declarantName = '',
    declarantContactName = '', declarantContactPhone = '', declarantContactEmail = '',
    declarantContact = null, representative = null,
    // Remitente: NIF del firmante (sin prefijo ES). PhaseID: solo en pruebas.
    messageSender = '', phaseId = null,
    // Consignatario
    consigneeEORI = '', consigneeName = '', consigneeStreet = '', consigneeCity = '', consigneePostcode = '', consigneeCountry = '',
    // Envio
    countryOfExport = 'ES', destinationCountry = '',
    natureOfTransaction = '11',
    // Claves de informacion adicional de la cabecera (p. ej. I1033, exportador particular)
    claves = [],
    // Documentos justificativos de la cabecera (p. ej. 1005, autorizacion de despacho por operacion)
    justificativos = [],
    // Transporte
    modeOfTransportAtBorder = '3', inlandModeOfTransport = '3',
    transportDocType = 'N730', transportDocRef = '',
    // Transport means
    departureTransportType = '30', departureTransportId = '', departureTransportCountry = '',
    activeBorderTransportType = '30', activeBorderTransportId = '', activeBorderTransportCountry = '',
    // Alternativa agrupada: { tipo, id, pais } (aesData.js)
    departureTransport = null, activeBorderTransport = null,
    // Condiciones entrega - opcion 1: UNLocode; opcion 2: location+country
    incotermCode = 'DAP', incotermUNLocode = '', incotermLocation = '', incotermCountry = '',
    // Localizacion
    locationOfGoodsType = 'B', locationOfGoodsQualifier = 'Y',
    locationAuthorisationNumber = '',
    // Contenedores y precintos: [{ numero, precintos: [], partidas: [] }]
    equipos = [],
    // Paises del itinerario, en orden (vacio = origen y destino)
    paisesRuta = [],
    // EORI del transportista y del expedidor (datos de seguridad)
    carrierEORI = '', consignorEORI = '',
    // Partidas
    goodsItems = [],
    test = true
  } = data;

  const transId = generateTransactionId();
  const declarantId = declarantEORI || exporterEORI;
  const sender = String(messageSender || declarantId || '').trim().toUpperCase().replace(/^ES/, '');
  const contacto = declarantContact || (declarantContactName || declarantName
    ? { name: declarantContactName || declarantName, phone: declarantContactPhone, email: declarantContactEmail }
    : null);
  const salida = departureTransport || { tipo: departureTransportType, id: departureTransportId, pais: departureTransportCountry || countryOfExport };
  const activo = activeBorderTransport || ((activeBorderTransportId || departureTransportId)
    ? { tipo: activeBorderTransportType || departureTransportType, id: activeBorderTransportId || departureTransportId, pais: activeBorderTransportCountry || departureTransportCountry || countryOfExport }
    : null);
  const contactXML = (c, sangria) => (c && c.name && c.phone ? xml`
${sangria}<ent:ContactPerson>
${sangria}  <ent:name>${c.name}</ent:name>
${sangria}  <ent:phoneNumber>${c.phone}</ent:phoneNumber>${c.email ? xml`
${sangria}  <ent:eMailAddress>${c.email}</ent:eMailAddress>` : ''}
${sangria}</ent:ContactPerson>` : '');
  const ruta = paisesRuta.length > 0 ? paisesRuta : [countryOfExport, destinationCountry];
  // 1 = mercancia en contenedor; exige al menos un TransportEquipment con su numero.
  const enContenedor = equipos.some((e) => e.numero);
  // GoodsReference solo se omite con un unico equipo que sea un contenedor (guia V1.26).
  const conReferencias = !(equipos.length === 1 && enContenedor);
  const equiposXML = equipos.map((e, i) => xml`
            <ent:TransportEquipment>
              <ent:sequenceNumber>${i + 1}</ent:sequenceNumber>${e.numero ? xml`
              <ent:containerIdentificationNumber>${e.numero}</ent:containerIdentificationNumber>` : ''}
              <ent:numberOfSeals>${e.precintos.length}</ent:numberOfSeals>${e.precintos.map((p, j) => xml`
              <ent:Seal>
                <ent:sequenceNumber>${j + 1}</ent:sequenceNumber>
                <ent:identifier>${p}</ent:identifier>
              </ent:Seal>`)}${conReferencias ? e.partidas.map((n, j) => xml`
              <ent:GoodsReference>
                <ent:sequenceNumber>${j + 1}</ent:sequenceNumber>
                <ent:declarationGoodsItemNumber>${n}</ent:declarationGoodsItemNumber>
              </ent:GoodsReference>`) : ''}
            </ent:TransportEquipment>`);
  const totalGross = goodsItems.reduce((s, g) => s + (g.grossWeight || 0), 0);
  const totalInvoiced = totalAmountInvoiced || goodsItems.reduce((s, g) => s + (g.value || g.statisticalValue || 0), 0);

  const itemsXML = goodsItems.map((g, i) => xml`
        <ent:GoodsItem>
          <ent:declarationGoodsItemNumber>${i + 1}</ent:declarationGoodsItemNumber>
          <ent:statisticalValue>${Number(g.statisticalValue || g.value || 0).toFixed(2)}</ent:statisticalValue>
          <ent:Procedure>
            <ent:requestedProcedure>10</ent:requestedProcedure>
            <ent:previousProcedure>00</ent:previousProcedure>${g.regimenAdicional ? xml`
            <ent:AdditionalProcedure>
              <ent:sequenceNumber>1</ent:sequenceNumber>
              <ent:additionalProcedure>${g.regimenAdicional}</ent:additionalProcedure>
            </ent:AdditionalProcedure>` : ''}
          </ent:Procedure>${(g.countryOfOrigin || (countryOfExport === 'ES' && g.regionOfDispatch)) ? xml`
          <ent:Origin>${g.countryOfOrigin ? xml`
            <ent:countryOfOrigin>${g.countryOfOrigin}</ent:countryOfOrigin>` : ''}${countryOfExport === 'ES' && g.regionOfDispatch ? xml`
            <ent:regionOfDispatch>${g.regionOfDispatch}</ent:regionOfDispatch>` : ''}
          </ent:Origin>` : ''}
          <ent:Commodity>
            <ent:descriptionOfGoods>${(g.description || '').substring(0, 512)}</ent:descriptionOfGoods>
            <ent:CommodityCode>
              <ent:harmonizedSystemSubHeadingCode>${(g.taricCode || '').substring(0, 6)}</ent:harmonizedSystemSubHeadingCode>
              <ent:combinedNomenclatureCode>${(g.taricCode || '').substring(6, 8)}</ent:combinedNomenclatureCode>
            </ent:CommodityCode>
            <ent:GoodsMeasure>
              <ent:grossMass>${Number(g.grossWeight || 0).toFixed(3)}</ent:grossMass>
              <ent:netMass>${Number(g.netWeight || 0).toFixed(3)}</ent:netMass>${g.supplementaryUnits != null ? xml`
              <ent:supplementaryUnits>${g.supplementaryUnits}</ent:supplementaryUnits>` : ''}
            </ent:GoodsMeasure>
          </ent:Commodity>
          <ent:Packaging>
            <ent:sequenceNumber>1</ent:sequenceNumber>
            <ent:typeOfPackages>${g.packageType || 'PK'}</ent:typeOfPackages>
            <ent:numberOfPackages>${g.packages}</ent:numberOfPackages>
            <ent:shippingMarks>${g.shippingMarks || 'N/M'}</ent:shippingMarks>
          </ent:Packaging>
          <ent:SupportingDocument>
            <ent:sequenceNumber>1</ent:sequenceNumber>
            <ent:type>N380</ent:type>
            <ent:referenceNumber>${g.invoiceRef}</ent:referenceNumber>
          </ent:SupportingDocument>${(g.documentos?.justificativos || []).map((d, j) => xml`
          <ent:SupportingDocument>
            <ent:sequenceNumber>${j + 2}</ent:sequenceNumber>
            <ent:type>${d.tipo}</ent:type>
            <ent:referenceNumber>${d.referencia}</ent:referenceNumber>
          </ent:SupportingDocument>`)}${(g.documentos?.referencias || []).map((d, j) => xml`
          <ent:AdditionalReference>
            <ent:sequenceNumber>${j + 1}</ent:sequenceNumber>
            <ent:type>${d.tipo}</ent:type>${d.referencia ? xml`
            <ent:referenceNumber>${d.referencia}</ent:referenceNumber>` : ''}
          </ent:AdditionalReference>`)}
        </ent:GoodsItem>`);

  // DeliveryTerms: opcion 1 = UNLocode (R), opcion 2 = location (R) + country (R)
  const deliveryTermsXML = incotermUNLocode
    ? xml`<ent:DeliveryTerms>
            <ent:incotermCode>${incotermCode}</ent:incotermCode>
            <ent:UNLocode>${incotermUNLocode}</ent:UNLocode>
          </ent:DeliveryTerms>`
    : xml`<ent:DeliveryTerms>
            <ent:incotermCode>${incotermCode}</ent:incotermCode>
            <ent:location>${incotermLocation}</ent:location>
            <ent:country>${incotermCountry || destinationCountry}</ent:country>
          </ent:DeliveryTerms>`;

  return xml`<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="${NS_SOAP}">
  <soapenv:Body>
    <ent:CC515CV1Ent xmlns:ent="${NS_ENT}" Id="${transId}">
      <ent:CC515C${phaseId ? xml` PhaseID="${phaseId}"` : ''}>
        <ent:messageSender>${sender}</ent:messageSender>
        <ent:messageRecipient>NECA.ES</ent:messageRecipient>
        <ent:preparationDateAndTime>${new Date().toISOString().substring(0, 19)}</ent:preparationDateAndTime>
        <ent:messageIdentification>${transId.substring(0, 14)}</ent:messageIdentification>
        <ent:messageType>CC515C</ent:messageType>
        <ent:ExportOperation>
          <ent:LRN>${lrn || transId}</ent:LRN>
          <ent:declarationType>${declarationType}</ent:declarationType>
          <ent:additionalDeclarationType>${additionalDeclarationType}</ent:additionalDeclarationType>
          <ent:security>${security}</ent:security>
          <ent:totalAmountInvoiced>${Number(totalInvoiced).toFixed(2)}</ent:totalAmountInvoiced>
          <ent:invoiceCurrency>${invoiceCurrency}</ent:invoiceCurrency>
        </ent:ExportOperation>
        <ent:CustomsOfficeOfExport>
          <ent:referenceNumber>${customsOfficeExport}</ent:referenceNumber>
        </ent:CustomsOfficeOfExport>
        <ent:CustomsOfficeOfExitDeclared>
          <ent:referenceNumber>${customsOfficeExit}</ent:referenceNumber>
        </ent:CustomsOfficeOfExitDeclared>
        <ent:Exporter>
          <ent:identificationNumber>${exporterEORI}</ent:identificationNumber>${!exporterEORI ? xml`
          <ent:name>${exporterName}</ent:name>
          <ent:Address>
            <ent:streetAndNumber>${exporterStreet}</ent:streetAndNumber>
            <ent:postcode>${exporterPostcode}</ent:postcode>
            <ent:city>${exporterCity}</ent:city>
            <ent:country>${exporterCountry}</ent:country>
          </ent:Address>` : ''}
        </ent:Exporter>
        <ent:Declarant>
          <ent:identificationNumber>${declarantId}</ent:identificationNumber>${representative ? '' : contactXML(contacto, '          ')}
        </ent:Declarant>${representative ? xml`
        <ent:Representative>
          <ent:identificationNumber>${representative.id}</ent:identificationNumber>
          <ent:status>${representative.status || '2'}</ent:status>${contactXML(representative.contact, '          ')}
        </ent:Representative>` : ''}
        <ent:GoodsShipment>
          <ent:natureOfTransaction>${natureOfTransaction}</ent:natureOfTransaction>
          <ent:countryOfExport>${countryOfExport}</ent:countryOfExport>
          <ent:countryOfDestination>${destinationCountry}</ent:countryOfDestination>
          ${deliveryTermsXML}${justificativos.map((d, i) => xml`
          <ent:SupportingDocument>
            <ent:sequenceNumber>${i + 1}</ent:sequenceNumber>
            <ent:type>${d.tipo}</ent:type>
            <ent:referenceNumber>${d.referencia}</ent:referenceNumber>
          </ent:SupportingDocument>`)}${claves.map((codigo, i) => xml`
          <ent:AdditionalInformation>
            <ent:sequenceNumber>${i + 1}</ent:sequenceNumber>
            <ent:code>${codigo}</ent:code>
          </ent:AdditionalInformation>`)}
          <ent:Consignment>
            <ent:containerIndicator>${enContenedor ? '1' : '0'}</ent:containerIndicator>${!data.directExport && inlandModeOfTransport ? xml`
            <ent:inlandModeOfTransport>${inlandModeOfTransport}</ent:inlandModeOfTransport>` : ''}
            <ent:modeOfTransportAtTheBorder>${modeOfTransportAtBorder}</ent:modeOfTransportAtTheBorder>
            <ent:grossMass>${totalGross.toFixed(3)}</ent:grossMass>${carrierEORI ? xml`
            <ent:Carrier>
              <ent:identificationNumber>${carrierEORI}</ent:identificationNumber>
            </ent:Carrier>` : ''}${consignorEORI && security === '2' ? xml`
            <ent:Consignor>
              <ent:identificationNumber>${consignorEORI}</ent:identificationNumber>
            </ent:Consignor>` : ''}
            <ent:Consignee>${consigneeEORI ? xml`
              <ent:identificationNumber>${consigneeEORI}</ent:identificationNumber>` : xml`
              <ent:name>${consigneeName}</ent:name>
              <ent:Address>
                <ent:streetAndNumber>${consigneeStreet}</ent:streetAndNumber>${consigneePostcode ? xml`
                <ent:postcode>${consigneePostcode}</ent:postcode>` : ''}
                <ent:city>${consigneeCity}</ent:city>
                <ent:country>${consigneeCountry || destinationCountry}</ent:country>
              </ent:Address>`}
            </ent:Consignee>${equiposXML}
            <ent:LocationOfGoods>
              <ent:typeOfLocation>${locationOfGoodsType}</ent:typeOfLocation>
              <ent:qualifierOfIdentification>${locationOfGoodsQualifier}</ent:qualifierOfIdentification>
              <ent:authorisationNumber>${locationAuthorisationNumber || customsOfficeExport}</ent:authorisationNumber>
            </ent:LocationOfGoods>
${!data.directExport && !['5', '7'].includes(inlandModeOfTransport) ? xml`            <ent:DepartureTransportMeans>
              <ent:sequenceNumber>1</ent:sequenceNumber>
              <ent:typeOfIdentification>${salida.tipo}</ent:typeOfIdentification>
              <ent:identificationNumber>${salida.id}</ent:identificationNumber>
              <ent:nationality>${salida.pais}</ent:nationality>
            </ent:DepartureTransportMeans>` : ''}${security === '2' ? ruta.map((pais, i) => xml`
            <ent:CountryOfRoutingOfConsignment>
              <ent:sequenceNumber>${i + 1}</ent:sequenceNumber>
              <ent:country>${pais}</ent:country>
            </ent:CountryOfRoutingOfConsignment>`) : ''}${activo ? xml`
            <ent:ActiveBorderTransportMeans>
              <ent:typeOfIdentification>${activo.tipo}</ent:typeOfIdentification>
              <ent:identificationNumber>${activo.id}</ent:identificationNumber>
              <ent:nationality>${activo.pais}</ent:nationality>
            </ent:ActiveBorderTransportMeans>` : ''}
            <ent:TransportDocument>
              <ent:sequenceNumber>1</ent:sequenceNumber>
              <ent:type>${transportDocType}</ent:type>
              <ent:referenceNumber>${transportDocRef}</ent:referenceNumber>
            </ent:TransportDocument>
          </ent:Consignment>${itemsXML}
        </ent:GoodsShipment>
      </ent:CC515C>
    </ent:CC515CV1Ent>
  </soapenv:Body>
</soapenv:Envelope>`.toString();
}

module.exports = { buildAESExportXML };
