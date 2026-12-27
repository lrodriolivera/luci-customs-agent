import { describe, test, expect } from 'vitest'
import {
  prerrellenarAlta, transporteParaAlta, identificacionFiscal, partidaVacia, transporteVacio
} from './prerrellenoAlta'

const formulario = (extra = {}) => ({
  operationType: 'IMPORT',
  client: { companyName: '', nif: '', eori: '', address: '', city: '', postalCode: '', country: 'ES', email: '' },
  exporter: { companyName: '', address: '', city: '', country: '' },
  consignee: { companyName: '', address: '', city: '', country: '' },
  goods: [partidaVacia()],
  transportMode: 'SEA',
  loadType: '',
  incoterm: 'CIF',
  incotermPlace: '',
  transportDetails: transporteVacio(),
  ...extra
})

const lectura = (extra = {}) => ({
  legible: true, leido: true, confianza: 90, notas: [],
  exportador: { nombre: null, direccion: null, ciudad: null, pais: null },
  importador: { nombre: null, identificacionFiscal: null, direccion: null, ciudad: null, pais: null },
  factura: { numero: null, fecha: null, moneda: null, importeTotal: null, incoterm: null, lugarIncoterm: null },
  transporte: { numeroDocumento: null, medio: null, puertoCarga: null, puertoDescarga: null, contenedores: [], tipoCarga: null },
  partidas: [],
  totales: { bultos: null, pesoBrutoKg: null, pesoNetoKg: null },
  ...extra
})

const FACTURA = lectura({
  exportador: { nombre: 'Shenzhen Tech Ltd', direccion: '88 Nanshan Rd', ciudad: 'Shenzhen', pais: 'CN' },
  importador: { nombre: 'Importadora SL', identificacionFiscal: 'ES-B12345674', direccion: 'Calle Mayor 1', ciudad: 'Valencia', pais: 'ES' },
  factura: { numero: 'INV-1', fecha: null, moneda: 'USD', importeTotal: 184800, incoterm: 'FOB', lugarIncoterm: 'Shenzhen' },
  partidas: [{ descripcion: 'Laptop 14"', codigoMercancia: '847130', paisOrigen: 'CN', cantidad: 480, unidad: 'PCS', bultos: null, tipoBulto: null, pesoBrutoKg: null, pesoNetoKg: null, importe: 184800.5 }]
})

const PACKING = lectura({
  partidas: [{ descripcion: 'Laptop 14"', codigoMercancia: null, paisOrigen: null, cantidad: null, unidad: null, bultos: 1, tipoBulto: 'CT', pesoBrutoKg: 77, pesoNetoKg: 72, importe: null }],
  totales: { bultos: 12, pesoBrutoKg: 924.48, pesoNetoKg: 864 }
})

const BL = lectura({
  transporte: { numeroDocumento: 'MEDUSZ123456', medio: 'MSC OSCAR', puertoCarga: 'Yantian', puertoDescarga: 'Valencia', contenedores: ['MSCU1150584'], tipoCarga: 'LCL' },
  totales: { bultos: 12, pesoBrutoKg: 924.48, pesoNetoKg: null }
})

describe('prerrellenarAlta', () => {
  test('una factura rellena las partes, la partida, el incoterm y la moneda', () => {
    const { formData, rellenados, avisos } = prerrellenarAlta(formulario(), FACTURA, { tipoDocumento: 'commercial_invoice' })

    expect(formData.client).toMatchObject({ companyName: 'Importadora SL', nif: 'B12345674', eori: 'ESB12345674', address: 'Calle Mayor 1', city: 'Valencia' })
    expect(formData.exporter).toMatchObject({ companyName: 'Shenzhen Tech Ltd', country: 'CN', city: 'Shenzhen', address: '88 Nanshan Rd' })
    expect(formData.goods[0]).toMatchObject({ description: 'Laptop 14"', originCountry: 'CN', quantity: '480', quantityUnit: 'PCS', invoiceValue: '184800,5', currency: 'USD' })
    expect(formData.incoterm).toBe('FOB')
    expect(formData.incotermPlace).toBe('Shenzhen')
    expect(avisos).toEqual([])
    expect(rellenados.map((r) => r.campo)).toEqual(expect.arrayContaining(['clientName', 'clientNif', 'counterpartName', 'description', 'invoiceValue', 'currency', 'incotermCode']))
  })

  test('el codigo postal del cliente va a su campo y no a la ciudad', () => {
    const conCp = lectura({ importador: { ...FACTURA.importador, ciudad: 'Paterna (Valencia)', codigoPostal: '46988' } })

    const { formData, rellenados } = prerrellenarAlta(formulario(), conCp, {})

    expect(formData.client.city).toBe('Paterna (Valencia)')
    expect(formData.client.postalCode).toBe('46988')
    expect(rellenados.map((r) => r.campo)).toContain('clientPostalCode')
  })

  test('el país del importador sale del documento y sustituye al que viene por defecto, no al ya leído (H1-19)', () => {
    const suizo = lectura({ importador: { ...FACTURA.importador, ciudad: 'Gruyères', pais: 'CH' } })
    const { formData, rellenados } = prerrellenarAlta(formulario(), suizo, {})
    expect(formData.client.country).toBe('CH')

    const otro = prerrellenarAlta(formData, FACTURA, { fijados: rellenados.map((r) => r.clave) })
    expect(otro.formData.client.country).toBe('CH')
    expect(otro.avisos).toContainEqual({ campo: 'clientCountry', valor: 'ES', actual: 'CH' })
  })

  test('si el documento habla de otra empresa, no le cambia el país a la que ya está puesta (H1-19)', () => {
    const suizo = lectura({ importador: { nombre: 'Laiterie Exemple SA', pais: 'CH' } })
    const base = formulario()
    const conCliente = { ...base, client: { ...base.client, companyName: 'Comercial Sevilla SL' } }

    const { formData, avisos } = prerrellenarAlta(conCliente, suizo, {})

    expect(formData.client).toMatchObject({ companyName: 'Comercial Sevilla SL', country: 'ES' })
    expect(avisos).toContainEqual({ campo: 'clientCountry', valor: 'CH', actual: 'ES' })
  })

  describe('cantidad, telefono y correo (UAT 11/Nov/2026)', () => {
    const conPartida = (partida) => lectura({ partidas: [{ descripcion: 'Portatiles', ...partida }] })

    test('«480 PCE» de la factura rellena la cantidad en piezas', () => {
      const { formData, rellenados } = prerrellenarAlta(formulario(), conPartida({ cantidad: 480, unidad: 'PCE' }), {})

      expect(formData.goods[0]).toMatchObject({ quantity: '480', quantityUnit: 'PCS' })
      expect(rellenados.map((r) => r.campo)).toContain('quantity')
    })

    test('una columna «Qty» sin unidad (packing list) cuenta piezas', () => {
      const { formData } = prerrellenarAlta(formulario(), conPartida({ cantidad: 480, unidad: null }), {})
      expect(formData.goods[0]).toMatchObject({ quantity: '480', quantityUnit: 'PCS' })
    })

    test('una unidad que el alta no ofrece no rellena la cantidad', () => {
      const { formData } = prerrellenarAlta(formulario(), conPartida({ cantidad: 10, unidad: 'rollos' }), {})
      expect(formData.goods[0]).toMatchObject({ quantity: '', quantityUnit: 'KGM' })
    })

    test('no pisa una cantidad que ya esta en el formulario', () => {
      const form = formulario({ goods: [{ ...partidaVacia(), quantity: '500', quantityUnit: 'KGM' }] })
      const { formData } = prerrellenarAlta(form, conPartida({ cantidad: 480, unidad: null }), {})
      expect(formData.goods[0]).toMatchObject({ quantity: '500', quantityUnit: 'KGM' })
    })

    test('el telefono y el correo del cliente se rellenan si el documento los trae', () => {
      const doc = lectura({ importador: { ...FACTURA.importador, telefono: '+34 601501449', email: 'compras@importadora.es' } })

      const { formData, rellenados } = prerrellenarAlta(formulario(), doc, {})

      expect(formData.client).toMatchObject({ phone: '+34 601501449', email: 'compras@importadora.es' })
      expect(rellenados.map((r) => r.campo)).toEqual(expect.arrayContaining(['clientPhone', 'clientEmail']))
    })

    test('un telefono escrito de otra forma en otro documento no avisa ni pisa el que hay', () => {
      const form = formulario()
      form.client.phone = '601 501 449'
      const doc = lectura({ importador: { ...FACTURA.importador, telefono: '+34 601501449' } })

      const { formData, avisos } = prerrellenarAlta(form, doc, {})

      expect(formData.client.phone).toBe('601 501 449')
      expect(avisos).toEqual([])
    })
  })

  test('una lectura antigua sin codigo postal no rompe nada', () => {
    const { formData } = prerrellenarAlta(formulario(), FACTURA, {})
    expect(formData.client.postalCode).toBe('')
  })

  test('un codigo de mercancia de 6 digitos no se pone como TARIC', () => {
    const { formData } = prerrellenarAlta(formulario(), FACTURA, { tipoDocumento: 'commercial_invoice' })
    expect(formData.goods[0].taricCode).toBe('')
  })

  test('un TARIC de 10 digitos si se rellena', () => {
    const conTaric = lectura({ partidas: [{ ...FACTURA.partidas[0], codigoMercancia: '8471300000' }] })
    const { formData } = prerrellenarAlta(formulario(), conTaric, {})
    expect(formData.goods[0].taricCode).toBe('8471300000')
  })

  test('no pisa lo que el agente ya ha escrito y avisa de la diferencia', () => {
    const escrito = formulario({ client: { ...formulario().client, companyName: 'Otra Empresa SA' } })

    const { formData, avisos } = prerrellenarAlta(escrito, FACTURA, { tipoDocumento: 'commercial_invoice' })

    expect(formData.client.companyName).toBe('Otra Empresa SA')
    expect(avisos).toContainEqual({ campo: 'clientName', valor: 'Importadora SL', actual: 'Otra Empresa SA' })
  })

  test('una descripcion redactada de otra forma no se cambia ni genera aviso', () => {
    const trasFactura = prerrellenarAlta(formulario(), FACTURA, {}).formData
    const otra = lectura({ partidas: [{ ...PACKING.partidas[0], descripcion: 'Laptops 14 inch' }] })

    const { formData, avisos } = prerrellenarAlta(trasFactura, otra, { tipoDocumento: 'packing_list' })

    expect(formData.goods[0].description).toBe('Laptop 14"')
    expect(avisos.filter((a) => a.campo === 'description')).toEqual([])
  })

  describe('diferencias que no lo son', () => {
    const trasFactura = () => prerrellenarAlta(formulario(), lectura({
      exportador: { nombre: 'Shanghai Hongtai Import & Export Co., Ltd.', direccion: 'No. 1288 Pudong Ave, Bldg 3', ciudad: 'Shanghai', pais: 'CN' },
      importador: { nombre: 'Distribuciones Ibérica del Levante S.L.', identificacionFiscal: null, direccion: 'Poligono Industrial Fuente del Jarro, Calle 4 nº 12', ciudad: 'Paterna (Valencia)', pais: 'ES' }
    }), {}).formData
    const avisosDe = (importador, exportador = {}) => prerrellenarAlta(trasFactura(), lectura({
      importador: { nombre: null, identificacionFiscal: null, direccion: null, ciudad: null, pais: null, ...importador },
      exportador: { nombre: null, direccion: null, ciudad: null, pais: null, ...exportador }
    }), {}).avisos

    test('una ciudad con el codigo postal en un documento y sin el en otro no es una diferencia', () => {
      expect(avisosDe({ ciudad: 'Paterna (Valencia), 46988' }, { ciudad: 'Shanghai, 200120' })).toEqual([])
      expect(avisosDe({ ciudad: '46988 Paterna (Valencia)' })).toEqual([])
    })

    test('tampoco al reves: el formulario tiene el codigo postal y el documento no', () => {
      const conCp = { ...trasFactura(), client: { ...trasFactura().client, city: 'Paterna (Valencia) 46988' } }
      const { avisos } = prerrellenarAlta(conCp, lectura({ importador: { nombre: null, identificacionFiscal: null, direccion: null, ciudad: 'Paterna (Valencia)', pais: null } }), {})
      expect(avisos).toEqual([])
    })

    test('una direccion que solo cambia en signos, tildes o el simbolo de numero no es una diferencia', () => {
      expect(avisosDe({ direccion: 'Polígono Industrial Fuente del Jarro, Calle 4 n° 12' })).toEqual([])
      expect(avisosDe({ direccion: 'Poligono Industrial Fuente del Jarro - Calle 4 nº 12, 46988' })).toEqual([])
    })

    test('una razon social que solo cambia en puntos, comas o tildes no es una diferencia', () => {
      expect(avisosDe({ nombre: 'DISTRIBUCIONES IBERICA DEL LEVANTE SL' }, { nombre: 'Shanghai Hongtai Import & Export Co Ltd' })).toEqual([])
    })

    test('una direccion con otro numero de portal si es una diferencia', () => {
      expect(avisosDe({ direccion: 'Poligono Industrial Fuente del Jarro, Calle 4 nº 14' })).toHaveLength(1)
    })

    test('otra ciudad si es una diferencia, aunque comparta palabras', () => {
      expect(avisosDe({ ciudad: 'Valencia' })).toHaveLength(1)
      expect(avisosDe({}, { ciudad: 'Shenzhen, 200120' })).toHaveLength(1)
    })

    test('otra forma juridica en la razon social si es una diferencia', () => {
      expect(avisosDe({ nombre: 'Distribuciones Iberica del Levante S.L.U.' })).toHaveLength(1)
    })

    test('un codigo postal distinto en los dos sitios si es una diferencia', () => {
      const conCp = { ...trasFactura(), client: { ...trasFactura().client, city: 'Paterna 46980' } }
      const { avisos } = prerrellenarAlta(conCp, lectura({ importador: { nombre: null, identificacionFiscal: null, direccion: null, ciudad: 'Paterna 46988', pais: null } }), {})
      expect(avisos).toHaveLength(1)
    })
  })

  test('no avisa cuando el documento dice lo mismo que hay, aunque cambie la caja', () => {
    const escrito = formulario({ client: { ...formulario().client, companyName: 'IMPORTADORA SL' } })
    const { avisos } = prerrellenarAlta(escrito, FACTURA, {})
    expect(avisos.filter((a) => a.campo === 'clientName')).toEqual([])
  })

  test('con una sola partida, el packing list aporta los totales y no el detalle de linea', () => {
    const trasFactura = prerrellenarAlta(formulario(), FACTURA, { tipoDocumento: 'commercial_invoice' }).formData

    const { formData, avisos } = prerrellenarAlta(trasFactura, PACKING, { tipoDocumento: 'packing_list' })

    expect(formData.goods[0].packages).toEqual({ quantity: '12', type: 'CT' })
    expect(formData.goods[0].grossWeight).toBe('924.48')
    expect(formData.goods[0].netWeight).toBe('864')
    expect(formData.goods[0].invoiceValue).toBe('184800,5')
    expect(avisos).toEqual([])
  })

  test('un BL fija el modo, el tipo de carga y los datos del transporte', () => {
    const { formData, rellenados } = prerrellenarAlta(formulario({ transportMode: 'AIR' }), BL, { tipoDocumento: 'bill_of_lading' })

    expect(formData.transportMode).toBe('AIR')
    const desdeDefecto = prerrellenarAlta(formulario(), BL, { tipoDocumento: 'bill_of_lading' }).formData
    expect(desdeDefecto.transportMode).toBe('SEA')
    expect(desdeDefecto.loadType).toBe('LCL')
    expect(desdeDefecto.transportDetails).toEqual({
      documentType: 'BL', documentNumber: 'MEDUSZ123456', vehicleId: 'MSC OSCAR', vehicleNationality: '', departurePort: 'Yantian', arrivalPort: 'Valencia', containers: 'MSCU1150584', seals: ''
    })
    expect(rellenados.length).toBeGreaterThan(0)
  })

  test('un AWB cambia el modo por defecto a aereo y no rellena el tipo de carga', () => {
    const awb = lectura({ transporte: { ...BL.transporte, tipoCarga: 'LCL' } })
    const { formData } = prerrellenarAlta(formulario(), awb, { tipoDocumento: 'air_waybill' })
    expect(formData.transportMode).toBe('AIR')
    expect(formData.loadType).toBe('')
    expect(formData.transportDetails.documentType).toBe('AWB')
  })

  test.each([['escrito a mano', 'MEDUSZ123456', 'MEDUSZ123456'], ['que el documento no trae', '', null]])('con el número %s, el tipo leído del BL se conserva', (_caso, escrito, leido) => {
    const datos = formulario({ transportMode: 'SEA', transportDetails: { ...transporteVacio(), documentNumber: escrito } })
    const { formData } = prerrellenarAlta(datos, lectura({ transporte: { ...BL.transporte, numeroDocumento: leido } }), { tipoDocumento: 'bill_of_lading' })
    expect(formData.transportDetails.documentType).toBe('BL')
    expect(transporteParaAlta(formData).documentType).toBe('BL')
  })

  test('el numero de documento de transporte solo se toma de un documento de transporte', () => {
    const facturaConBl = lectura({ transporte: { ...BL.transporte } })
    const { formData } = prerrellenarAlta(formulario(), facturaConBl, { tipoDocumento: 'commercial_invoice' })
    expect(formData.transportDetails.documentNumber).toBe('')
    expect(formData.transportDetails.vehicleId).toBe('MSC OSCAR')
  })

  test('un valor por defecto ya fijado por un documento anterior no se vuelve a cambiar', () => {
    const primera = prerrellenarAlta(formulario(), FACTURA, { tipoDocumento: 'commercial_invoice' })
    const otra = lectura({ factura: { ...FACTURA.factura, incoterm: 'CIF' } })
    const fob = { ...primera.formData, incoterm: 'CIF' }

    const { formData, avisos } = prerrellenarAlta(fob, lectura({ factura: { ...FACTURA.factura, incoterm: 'DAP' } }), { fijados: primera.rellenados.map((r) => r.clave) })

    expect(formData.incoterm).toBe('CIF')
    expect(avisos).toContainEqual({ campo: 'incotermCode', valor: 'DAP', actual: 'CIF' })
    expect(otra.factura.incoterm).toBe('CIF')
  })

  test('varias partidas en el documento crean las partidas del formulario en blanco', () => {
    const dos = lectura({
      factura: { ...FACTURA.factura, importeTotal: 300 },
      partidas: [
        { descripcion: 'Raton', codigoMercancia: null, paisOrigen: 'CN', cantidad: 10, unidad: 'cajas', bultos: 2, tipoBulto: 'CT', pesoBrutoKg: 5, pesoNetoKg: 4, importe: 100 },
        { descripcion: 'Teclado', codigoMercancia: null, paisOrigen: 'VN', cantidad: null, unidad: null, bultos: 3, tipoBulto: 'PX', pesoBrutoKg: 9, pesoNetoKg: 8, importe: 200 }
      ],
      totales: { bultos: 5, pesoBrutoKg: 14, pesoNetoKg: 12 }
    })

    const { formData } = prerrellenarAlta(formulario(), dos, { tipoDocumento: 'commercial_invoice' })

    expect(formData.goods).toHaveLength(2)
    expect(formData.goods[0]).toMatchObject({ description: 'Raton', quantity: '', invoiceValue: '100', packages: { quantity: '2', type: 'CT' } })
    expect(formData.goods[1]).toMatchObject({ description: 'Teclado', originCountry: 'VN', invoiceValue: '200', packages: { quantity: '3', type: 'PX' }, grossWeight: '9' })
  })

  test('si las partidas del documento no casan con las del formulario, no toca ninguna y avisa', () => {
    const escrito = formulario({ goods: [{ ...partidaVacia(), description: 'A' }, { ...partidaVacia(), description: 'B' }] })

    const { formData, avisos } = prerrellenarAlta(escrito, FACTURA, {})

    expect(formData.goods.map((g) => g.invoiceValue)).toEqual(['', ''])
    expect(avisos).toContainEqual({ campo: 'itemsMismatch', valor: 1, actual: 2 })
  })

  test('una divisa que el BCE no cotiza se propone tal cual y avisa de que hará falta el cambio aplicado', () => {
    // El peso argentino no lo cotiza el BCE: el H1 irá en euros con el código 1017.
    const ars = lectura({ factura: { ...FACTURA.factura, moneda: 'ARS' }, partidas: FACTURA.partidas })
    const { formData, avisos } = prerrellenarAlta(formulario(), ars, {})
    expect(formData.goods[0].currency).toBe('ARS')
    expect(avisos).toContainEqual({ campo: 'currencyWithoutBce', valor: 'ARS', partida: 1 })
    expect(avisos.some((a) => a.campo === 'currencyNotAvailable')).toBe(false)
  })

  test('un código de moneda que no existe no se cambia y se avisa', () => {
    const rara = lectura({ factura: { ...FACTURA.factura, moneda: 'DOLARES' }, partidas: FACTURA.partidas })
    const { formData, avisos } = prerrellenarAlta(formulario(), rara, {})
    expect(formData.goods[0].currency).toBe('EUR')
    expect(avisos).toContainEqual({ campo: 'currencyNotAvailable', valor: 'DOLARES', partida: 1 })
  })

  test('una factura en yenes se propone en yenes: el BCE cotiza la divisa', () => {
    const jpy = lectura({ factura: { ...FACTURA.factura, moneda: 'JPY' }, partidas: FACTURA.partidas })
    const { formData, avisos } = prerrellenarAlta(formulario(), jpy, {})
    expect(formData.goods[0].currency).toBe('JPY')
    expect(avisos.some((a) => a.campo === 'currencyNotAvailable')).toBe(false)
  })

  test('una identificacion fiscal que no es un NIF valido no se rellena y se avisa', () => {
    const raro = lectura({ importador: { ...FACTURA.importador, identificacionFiscal: 'VAT 12' } })
    const { formData, avisos } = prerrellenarAlta(formulario(), raro, {})
    expect(formData.client.nif).toBe('')
    expect(avisos).toContainEqual({ campo: 'fiscalIdNotRecognised', valor: 'VAT 12' })
  })

  test('en exportacion el cliente es el exportador y el importador va al destinatario', () => {
    const { formData } = prerrellenarAlta(formulario({ operationType: 'EXPORT' }), FACTURA, {})
    expect(formData.client.companyName).toBe('Shenzhen Tech Ltd')
    expect(formData.client.nif).toBe('')
    expect(formData.consignee).toMatchObject({ companyName: 'Importadora SL', country: 'ES', city: 'Valencia' })
    expect(formData.exporter.companyName).toBe('')
  })

  test('en exportacion rellena el NIF y el EORI del exportador', () => {
    const factura = { ...FACTURA, exportador: { ...FACTURA.exportador, identificacionFiscal: 'ESB12345674' } }
    const { formData } = prerrellenarAlta(formulario({ operationType: 'EXPORT' }), factura, {})
    expect(formData.client).toMatchObject({ nif: 'B12345674', eori: 'ESB12345674' })
  })

  test('los precintos leidos se rellenan junto a su contenedor', () => {
    const uno = { transporte: { contenedores: ['TGHU8842217'], equipos: [{ numero: 'TGHU8842217', precintos: ['P1', 'P2'] }] } }
    expect(prerrellenarAlta(formulario(), uno, {}).formData.transportDetails.seals).toBe('P1, P2')
    const dos = { transporte: { contenedores: ['TGHU8842217', 'TXGU7359270'], equipos: [{ numero: 'TGHU8842217', precintos: [] }, { numero: 'TXGU7359270', precintos: ['P3'] }] } }
    expect(prerrellenarAlta(formulario(), dos, {}).formData.transportDetails.seals).toBe('TXGU7359270: P3')
  })

  test('un documento ilegible o no leido no cambia nada', () => {
    const base = formulario()
    expect(prerrellenarAlta(base, { ...FACTURA, legible: false }, {})).toEqual({ formData: base, rellenados: [], avisos: [] })
    expect(prerrellenarAlta(base, { ...FACTURA, leido: false }, {}).formData).toBe(base)
    expect(prerrellenarAlta(base, null, {}).formData).toBe(base)
  })

  test('no muta el formulario de entrada', () => {
    const base = formulario()
    const copia = JSON.parse(JSON.stringify(base))
    prerrellenarAlta(base, FACTURA, { tipoDocumento: 'commercial_invoice' })
    expect(base).toEqual(copia)
  })
})

describe('datos que pide el H1 (prueba e2e 17/11/2026)', () => {
  test('la factura rellena el número de factura y el código postal del exportador', () => {
    const conCp = { ...FACTURA, exportador: { ...FACTURA.exportador, codigoPostal: '518000' } }
    const { formData, rellenados } = prerrellenarAlta(formulario({ invoiceNumber: '' }), conCp, { tipoDocumento: 'commercial_invoice' })
    expect(formData.invoiceNumber).toBe('INV-1')
    expect(formData.exporter.postalCode).toBe('518000')
    expect(rellenados.map((r) => r.campo)).toEqual(expect.arrayContaining(['invoiceNumber', 'counterpartPostalCode']))
  })

  test('no pisa un número de factura ya escrito', () => {
    const { formData } = prerrellenarAlta(formulario({ invoiceNumber: 'FAC-PROPIA' }), FACTURA, { tipoDocumento: 'commercial_invoice' })
    expect(formData.invoiceNumber).toBe('FAC-PROPIA')
  })
})

describe('identificacionFiscal', () => {
  test('separa NIF y EORI', () => {
    expect(identificacionFiscal('ES B-12345674')).toEqual({ nif: 'B12345674', eori: 'ESB12345674' })
    expect(identificacionFiscal('b12345674')).toEqual({ nif: 'B12345674' })
    expect(identificacionFiscal('x')).toEqual({})
  })
})

describe('transporteParaAlta', () => {
  test('envia solo lo informado y los contenedores como lista', () => {
    const datos = formulario({ loadType: 'LCL', transportDetails: { ...transporteVacio(), documentType: 'BL', documentNumber: ' MEDU1 ', containers: 'mscu1150584, TGHU8842217' } })
    expect(transporteParaAlta(datos)).toEqual({
      loadType: 'LCL', documentNumber: 'MEDU1', documentType: 'BL', containers: [{ number: 'MSCU1150584' }, { number: 'TGHU8842217' }]
    })
  })

  test('envia cada precinto con su contenedor', () => {
    const con = (containers, seals) => transporteParaAlta(formulario({ transportDetails: { ...transporteVacio(), containers, seals } })).containers
    expect(con('TGHU8842217', 'p1, p2')).toEqual([{ number: 'TGHU8842217', sealNumber: 'P1, P2' }])
    expect(con('TGHU8842217, TXGU7359270', 'TXGU7359270: P3')).toEqual([{ number: 'TGHU8842217' }, { number: 'TXGU7359270', sealNumber: 'P3' }])
  })

  test('sin nada informado no envia transporte', () => {
    expect(transporteParaAlta(formulario())).toBeUndefined()
    expect(transporteParaAlta(formulario({ transportMode: 'AIR', loadType: 'LCL' }))).toBeUndefined()
  })
})

// UAT 17/Nov/2026: la nacionalidad del medio (H1) se escribia a mano.
describe('nacionalidad del medio de transporte', () => {
  const CMR = lectura({ transporte: { numeroDocumento: 'EJ-CMR-000118', medio: '34 ABC 123', nacionalidadMedio: 'TR', contenedores: [] } })

  test('un CMR rellena la matricula y su nacionalidad en un alta por carretera', () => {
    const { formData, rellenados } = prerrellenarAlta(formulario(), CMR, { tipoDocumento: 'cmr' })

    expect(formData.transportMode).toBe('ROAD')
    expect(formData.transportDetails).toMatchObject({ documentType: 'CMR', vehicleId: '34 ABC 123', vehicleNationality: 'TR' })
    expect(rellenados).toContainEqual(expect.objectContaining({ campo: 'vehicleNationality', valor: 'TR' }))
  })

  test('un CMR del tramo interior de un alta maritima no rellena la nacionalidad', () => {
    const { formData } = prerrellenarAlta(formulario(), CMR, { tipoDocumento: 'cmr', fijados: ['transportMode'] })

    expect(formData.transportMode).toBe('SEA')
    expect(formData.transportDetails.vehicleNationality).toBe('')
  })

  test('el T1 la rellena en cualquier modo (es la del medio activo en frontera) y una factura nunca', () => {
    const t1 = prerrellenarAlta(formulario(), CMR, { tipoDocumento: 'transit_document' }).formData
    const factura = prerrellenarAlta(formulario(), CMR, { tipoDocumento: 'commercial_invoice' }).formData

    expect(t1.transportDetails.vehicleNationality).toBe('TR')
    expect(t1.transportDetails.documentNumber).toBe('')
    expect(factura.transportDetails.vehicleNationality).toBe('')
  })

  test('se envia en mayusculas solo si es un codigo de dos letras', () => {
    const conNacionalidad = (valor) => transporteParaAlta(formulario({ transportDetails: { ...transporteVacio(), vehicleNationality: valor } }))

    expect(conNacionalidad(' tr ')).toEqual({ vehicleNationality: 'TR' })
    expect(conNacionalidad('Turquia')).toBeUndefined()
  })
})
