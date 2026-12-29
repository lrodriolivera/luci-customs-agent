import { describe, test, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import PreferencesCalculator from './PreferencesCalculator'
import { preferencesAPI } from '../../services/api'
import toast from 'react-hot-toast'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key })
}))

vi.mock('react-hot-toast', () => ({
  default: { error: vi.fn(), success: vi.fn() }
}))

vi.mock('../../services/api', () => ({
  preferencesAPI: {
    checkEligibility: vi.fn(),
    validateCertificate: vi.fn(),
    getRecommendations: vi.fn()
  }
}))

// El catalogo real (src/data/countries.js) es ISO 3166-1 y NO lleva `agreement`: el
// acuerdo depende del par pais+mercancia y lo resuelve el backend. El mock lo incluia,
// y por eso ningun test veia que la UI pintaba "Canada ()" en las 194 opciones.
vi.mock('../../data/countries', () => ({
  countriesGrouped: [
    {
      group: 'Comunes',
      countries: [
        { code: 'CA', label: 'Canada' },
        { code: 'CN', label: 'China' },
        { code: 'BR', label: 'Brasil' },
        { code: 'FR', label: 'Francia' },
        { code: 'US', label: 'Estados Unidos' }
      ]
    }
  ]
}))

describe('<PreferencesCalculator />', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    preferencesAPI.getRecommendations.mockResolvedValue({ data: { success: true, data: { recommendations: [] } } })
  })

  // Helper para encontrar inputs por placeholder
  const getTaricInput = () => screen.getByPlaceholderText(/ej\. 8517120000/i)
  const getValueInput = () => screen.getByPlaceholderText(/50000\.00/i)
  const getRexNumberInput = () => screen.getByPlaceholderText(/ej\. REREG\/2026\/12345/i)
  const getAuthNumberInput = () => screen.getByPlaceholderText(/ej\. ES\/001\/2026/i)
  const getCertNumberInput = () => screen.getByPlaceholderText(/ej\. ES123456/i)
  const getExporterNameInput = () => screen.getByPlaceholderText(/Empresa exportadora/i)
  const getConsigneeNameInput = () => screen.getByPlaceholderText(/Empresa importadora/i)
  const getOriginCountryInputCert = () => screen.getByPlaceholderText(/ej\. CA, JP, GB/i)

  test('renderiza el título y la tab eligibility por defecto', () => {
    render(<PreferencesCalculator />)
    expect(screen.getByText('preferencesCalc.title')).toBeInTheDocument()
    expect(screen.getByText('Verificar Elegibilidad')).toBeInTheDocument()
  })

  test('cambio entre tabs muestra/oculta contenido correcto', () => {
    render(<PreferencesCalculator />)
    expect(screen.getByText('Datos del Producto')).toBeInTheDocument()
    expect(screen.queryByText(/Validar Certificado de Origen/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    expect(screen.getByText(/Validar Certificado de Origen/i)).toBeInTheDocument()
    expect(screen.queryByText('Datos del Producto')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Recomendaciones/i }))
    expect(screen.getByText(/Recomendaciones de Optimizacion/i)).toBeInTheDocument()
    expect(screen.queryByText('Datos del Producto')).not.toBeInTheDocument()
  })

  test('validación: taricCode vacío muestra toast y no llama API', async () => {
    render(<PreferencesCalculator />)
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Complete el país de origen y el código TARIC'))
    expect(preferencesAPI.checkEligibility).not.toHaveBeenCalled()
  })

  test('verificación exitosa: preferencia disponible + ahorro', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: {
            name: 'CETA',
            certificate: 'EUR.1',
            conditions: [{ type: 'preferential', rate: 0 }]
          },
          agreements: [{ name: 'CETA', certificate: 'EUR.1', conditions: [] }],
          savings: 125,
          aeatAvailable: true,
          requirements: ['Certificado EUR.1'],
          warnings: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '8517120000' } })
    fireEvent.change(getValueInput(), { target: { value: '1000' } })

    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalledWith({
      originCountry: 'CA',
      goods: [{
        taricCode: '8517120000',
        customsValue: 1000,
        description: 'Producto a verificar'
      }]
    }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Preferencias verificadas'))
    expect(screen.getByText('Preferencia Disponible')).toBeInTheDocument()
    expect(screen.getByText('CETA')).toBeInTheDocument()
    expect(screen.getAllByText('EUR.1')[0]).toBeInTheDocument()
    expect(screen.getByText(/125\.00 EUR/i)).toBeInTheDocument()
  })

  /**
   * El "Ahorro Total" se calculaba en el frontend con `standard: 0.125` fijo
   * ("Default standard rate"): un arancel del 12,5% INVENTADO, igual para toda
   * mercancia. Detectado en produccion el 10/Ago/2026 con el TARIC 8471300000
   * (portatiles, arancel real 0%) desde Canada: el backend devolvia `savings: 0`
   * y la pantalla anunciaba un ahorro de 6.250 EUR sobre 50.000 que no existe.
   *
   * El test anterior no lo detectaba porque pasaba por coincidencia:
   * 1000 x 0.125 = 125, justo el `savings` del mock.
   */
  test('el ahorro es el que calcula el backend, no un arancel inventado', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: { name: 'CETA', certificate: 'EUR.1', conditions: [] },
          agreements: [{ name: 'CETA', certificate: 'EUR.1', conditions: [] }],
          savings: 0, // arancel NMF ya es 0%: el acuerdo no ahorra nada
          aeatAvailable: true, standardRate: 0,
          requirements: [], warnings: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '8471300000' } })
    fireEvent.change(getValueInput(), { target: { value: '50000' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))

    await waitFor(() => expect(screen.getByText('Preferencia Disponible')).toBeInTheDocument())
    expect(screen.getByText(/0\.00 EUR/)).toBeInTheDocument()
    // 50.000 x 12,5% = 6.250: el importe que se anunciaba con el arancel de relleno.
    expect(screen.queryByText(/6250\.00 EUR/)).not.toBeInTheDocument()
    expect(screen.getByText(/no supone ahorro arancelario/i)).toBeInTheDocument()
  })

  test('sin tipos del backend no se pinta un arancel NMF de relleno', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: { name: 'CETA', certificate: 'EUR.1', conditions: [] },
          agreements: [{ name: 'CETA', certificate: 'EUR.1', conditions: [] }],
          savings: 0, requirements: [], warnings: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '8471300000' } })
    fireEvent.change(getValueInput(), { target: { value: '50000' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))

    await waitFor(() => expect(screen.getByText('Preferencia Disponible')).toBeInTheDocument())
    expect(screen.queryByText(/12\.5%/)).not.toBeInTheDocument()
    expect(screen.queryByText('Arancel NMF (sin preferencia):')).not.toBeInTheDocument()
  })

  // Las 194 opciones se pintaban como "Canada ()" leyendo un `agreement` inexistente.
  test('el desplegable de paises muestra el codigo ISO, no un parentesis vacio', () => {
    render(<PreferencesCalculator />)
    const opcion = screen.getByRole('option', { name: /Canada/ })
    expect(opcion).toHaveTextContent('Canada (CA)')
    expect(opcion.textContent).not.toMatch(/\(\s*\)/)
  })

  test('verificación exitosa: preferencia NO disponible', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: false,
          agreements: [],
          savings: 0,
          requirements: [],
          warnings: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '2204210000' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('No Elegible')).toBeInTheDocument())
    expect(screen.getByText('No se encontraron preferencias para este producto')).toBeInTheDocument()
  })

  test('error de API en checkEligibility muestra toast', async () => {
    preferencesAPI.checkEligibility.mockRejectedValue(new Error('Network error'))

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Error al verificar preferencias'))
  })

  test('response.data.success=false muestra error', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: { success: false, error: 'País no soportado' }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '9999999999' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('País no soportado'))
  })

  /**
   * Estos dos tests EXIGIAN el comportamiento incorrecto: sus mocks ni siquiera
   * enviaban `savings`, y esperaban el importe que salia del arancel inventado
   * (2000 x (0,125 - 0,05) = 150; 1234,56 x 0,125 = 154,32). Reescritos contra el
   * `savings` que calcula el backend, que es el unico dato real.
   */
  test('el ahorro con tasa preferencial no-cero es el del backend', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: {
            name: 'EU-MEXICO',
            certificate: 'EUR.1',
            conditions: [{ type: 'preferential', rate: 0.05 }]
          },
          savings: 150,
          aeatAvailable: true, standardRate: 12.5, preferentialRate: 5,
          agreements: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '5555555555' } })
    fireEvent.change(getValueInput(), { target: { value: '2000' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText(/150\.00 EUR/i)).toBeInTheDocument())
  })

  test('el ahorro con valor decimal se muestra con dos decimales', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: {
            name: 'CETA',
            certificate: 'Form A',
            conditions: [{ type: 'preferential', rate: 0 }]
          },
          savings: 154.32,
          aeatAvailable: true,
          agreements: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1111111111' } })
    fireEvent.change(getValueInput(), { target: { value: '1234.56' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText(/154\.32 EUR/i)).toBeInTheDocument())
  })

  /**
   * UAT 16/Nov/2026: Japon y Chile aparecian con EUR.1 y el tipo preferencial era un
   * 0 % fijo. Ahora la prueba de origen viene del backend (declaracion del exportador)
   * y los tipos son los del Arancel Integrado de la AEAT.
   */
  const respuestaJapon = (extra = {}) => ({
    data: {
      success: true,
      data: {
        eligible: true,
        recommended: {
          name: 'EU-Japan Economic Partnership Agreement',
          certificate: 'Declaración de origen (statement on origin, Anexo 3-D) o conocimiento del importador',
          proofKind: 'exporter_declaration',
          conditions: []
        },
        agreements: [],
        savings: 650,
        aeatAvailable: true,
        standardRate: 6.5,
        preferentialRate: 0,
        preferenceMeasure: '142-PREF',
        requirements: [],
        warnings: [],
        ...extra
      }
    }
  })

  test('Mauricio: lo que dice el acuerdo no se atribuye a la aduana de origen', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue(respuestaJapon({
      recommended: {
        name: 'Acuerdo interino UE-África Oriental y Meridional',
        certificate: 'Compruebe en el acuerdo si se admite el EUR.1 o la declaración en factura',
        proofKind: 'certificate',
        conditions: []
      }
    }))

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '0905100000' } })
    fireEvent.change(getValueInput(), { target: { value: '20000' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))

    await waitFor(() => expect(screen.getAllByText(/Compruebe en el acuerdo/).length).toBeGreaterThan(0))
    expect(screen.queryByText(/emitido por autoridad aduanera/)).not.toBeInTheDocument()
  })

  test('Japon: prueba de origen sin EUR.1 y tipos reales de la AEAT', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue(respuestaJapon())

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '8703239000' } })
    fireEvent.change(getValueInput(), { target: { value: '10000' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))

    await waitFor(() => expect(screen.getByText('Preferencia Disponible')).toBeInTheDocument())
    expect(screen.getByText('preferencesCalc.proofOfOrigin:')).toBeInTheDocument()
    expect(screen.getAllByText(/conocimiento del importador/).length).toBeGreaterThan(0)
    expect(screen.getByText('preferencesCalc.noEur1')).toBeInTheDocument()
    // Ni el aviso de "EUR.1 emitido por aduanas" de mas de 6.000 EUR ni el de validez
    expect(screen.queryByText(/no basta la declaración de un exportador sin acreditar/)).not.toBeInTheDocument()
    expect(screen.queryByText(/emitido por autoridad aduanera/)).not.toBeInTheDocument()
    expect(screen.queryByText(/máximo 10 meses/)).not.toBeInTheDocument()
    expect(screen.getByText('6.5%')).toBeInTheDocument()
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.getByText(/650\.00 EUR/)).toBeInTheDocument()
    expect(screen.getByText(/preferencesCalc\.ratesSource \(142-PREF\)/)).toBeInTheDocument()
  })

  test('si la AEAT no responde lo dice y no pinta tipos ni ahorro', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue(respuestaJapon({
      aeatAvailable: false, savings: null, standardRate: null, preferentialRate: null, preferenceMeasure: null,
      warnings: [{ code: 'AEAT_NO_DISPONIBLE', message: 'timeout' }]
    }))

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '8703239000' } })
    fireEvent.change(getValueInput(), { target: { value: '10000' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))

    await waitFor(() => expect(screen.getByTestId('aeat-no-disponible')).toBeInTheDocument())
    // Muestra el motivo que da el servidor.
    expect(screen.getByTestId('aeat-no-disponible')).toHaveTextContent('timeout')
    expect(screen.queryByText('Ahorro Total:')).not.toBeInTheDocument()
    expect(screen.queryByText(/0\.00 EUR/)).not.toBeInTheDocument()
  })

  test('sin preferencia en la AEAT para el codigo y origen lo explica', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue(respuestaJapon({
      eligible: false, savings: 0, preferentialRate: null, preferenceMeasure: null,
      warnings: [{ code: 'SIN_PREFERENCIA_AEAT', message: 'sin preferencia' }]
    }))

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '8703239000' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))

    await waitFor(() => expect(screen.getByText('No Elegible')).toBeInTheDocument())
    expect(screen.getByTestId('sin-preferencia-aeat')).toHaveTextContent('preferencesCalc.noAeatPreference')
  })

  /**
   * SPG/SPG+/EBA: la prueba es la comunicacion sobre el origen del exportador REX
   * (RE 2015/2447, arts. 78-79, 92 y 99), con 12 meses de validez; el Form A ya no.
   */
  test('SPG: comunicacion sobre el origen REX, sin EUR.1 y con la validez del acuerdo', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue(respuestaJapon({
      recommended: {
        name: 'Everything But Arms (EBA)',
        certificate: 'Comunicación sobre el origen extendida por un exportador registrado (REX); cualquier exportador si el envío no supera 6.000 EUR. El Form A ya no se acepta',
        proofKind: 'exporter_declaration',
        proofValidity: '12 meses desde su extensión',
        conditions: []
      }
    }))

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '6109100010' } })
    fireEvent.change(getValueInput(), { target: { value: '10000' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))

    await waitFor(() => expect(screen.getByText('Preferencia Disponible')).toBeInTheDocument())
    expect(screen.getByText('preferencesCalc.noEur1')).toBeInTheDocument()
    expect(screen.queryByText(/no basta la declaración de un exportador sin acreditar/)).not.toBeInTheDocument()
    expect(screen.getByText(/Verificar validez de la prueba de origen \(12 meses desde su extensión\)/)).toBeInTheDocument()
    expect(screen.queryByText(/máximo 10 meses/)).not.toBeInTheDocument()
  })

  const consultarConExportador = async (recommended, valor, tipo, numero) => {
    preferencesAPI.checkEligibility.mockResolvedValue(respuestaJapon({
      recommended: { name: 'Acuerdo', certificate: 'Declaración', proofKind: 'exporter_declaration', conditions: [], ...recommended }
    }))
    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '6109100010' } })
    fireEvent.change(getValueInput(), { target: { value: valor } })
    if (tipo) fireEvent.change(screen.getByDisplayValue('Normal (sin acreditación)'), { target: { value: tipo } })
    if (numero) fireEvent.change(screen.getByPlaceholderText('ej. REREG/2026/12345'), { target: { value: numero } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))
    await waitFor(() => expect(screen.getByText('preferencesCalc.noEur1')).toBeInTheDocument())
  }
  const SPG = { exporterThreshold: { eur: 6000, accreditation: 'rex' } }

  test('por encima de 6.000 EUR y sin acreditar no se titula «Preferencia Disponible»', async () => {
    await consultarConExportador(SPG, '6100')
    expect(screen.getByTestId('exportador-sin-acreditar')).toHaveTextContent('preferencesCalc.exporterNeedsRex')
    expect(screen.queryByText('Preferencia Disponible')).not.toBeInTheDocument()
  })

  test.each([['hasta 6.000 EUR', SPG, '5900', undefined], ['con REX', SPG, '6100', 'rex'], ['acuerdo sin umbral', {}, '6100', undefined]])(
    '%s la preferencia esta disponible', async (_, acuerdo, valor, tipo) => {
      await consultarConExportador(acuerdo, valor, tipo)
      expect(screen.getByText('Preferencia Disponible')).toBeInTheDocument()
    })

  test('el numero REX escrito y la nota del acuerdo llegan a la documentacion', async () => {
    await consultarConExportador({ exporterNote: 'Nota de Chile' }, '6100', 'rex', 'CLREX0000000001')
    expect(screen.getByText('CLREX0000000001')).toBeInTheDocument()
    expect(screen.getByText('Nota de Chile')).toBeInTheDocument()
  })

  test('con EUR.1 y validez del acuerdo se muestra esa validez, no la generica', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue(respuestaJapon({
      recommended: {
        name: 'EU-Mexico Free Trade Agreement (Decision 2/2000)',
        certificate: 'Certificado EUR.1 o declaración en factura',
        proofKind: 'certificate',
        proofValidity: '10 meses desde su expedición',
        conditions: []
      }
    }))

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '8703239000' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))

    await waitFor(() => expect(screen.getByText('Preferencia Disponible')).toBeInTheDocument())
    expect(screen.getByText(/Verificar validez de la prueba de origen \(10 meses desde su expedición\)/)).toBeInTheDocument()
    expect(screen.queryByText(/máximo 10 meses/)).not.toBeInTheDocument()
  })

  const consultar = async (acuerdo) => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: { success: true, data: { eligible: true, recommended: acuerdo, agreements: [acuerdo] } }
    })
    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    fireEvent.submit(screen.getByText('Datos del Producto').closest('form'))
    await screen.findByText('Preferencia Disponible')
  }

  test('reglas de origen: no da un porcentaje igual para todo, remite a la regla del producto', async () => {
    await consultar({ name: 'CETA', certificate: 'Declaración', conditions: [{ type: 'rvc', value: 0.50 }] })
    expect(screen.getByText('Reglas de Origen')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Access2Markets' })).toBeInTheDocument()
    expect(screen.queryByText(/45%/)).not.toBeInTheDocument()
    expect(screen.queryByText(/10% de materiales/)).not.toBeInTheDocument()
  })

  test('unión aduanera (Andorra): pide el T2L, no un EUR.1 de la aduana ni reglas de origen', async () => {
    await consultar({ name: 'Unión Aduanera UE-Andorra', type: 'CU', certificate: 'T2L (industriales)', proofKind: 'certificate', conditions: [] })
    expect(screen.getAllByText(/T2L \(industriales\)/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/emitido por autoridad aduanera/)).not.toBeInTheDocument()
    expect(screen.queryByText('Reglas de Origen')).not.toBeInTheDocument()
  })

  test('la nota del acuerdo sale también donde la prueba es un certificado (Ucrania)', async () => {
    await consultar({ name: 'UE-Ucrania', certificate: 'EUR.1', proofKind: 'certificate', exporterNote: 'No cubre Crimea', conditions: [] })
    expect(screen.getByText('No cubre Crimea')).toBeInTheDocument()
  })

  test('no ofrece controles que no hacen nada ni el Form A, que ya no se admite', () => {
    render(<PreferencesCalculator />)
    expect(screen.queryByText('Certificado de Origen Disponible')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Incluye declaración de origen/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    expect(screen.queryByRole('option', { name: /Form A/ })).not.toBeInTheDocument()
  })

  test('exporterType=normal + customsValue>6000 muestra advertencia', async () => {
    render(<PreferencesCalculator />)
    fireEvent.change(getValueInput(), { target: { value: '7000' } })
    expect(screen.getByText(/Por encima de 6.000 EUR no basta/i)).toBeInTheDocument()
  })

  test('exporterType=rex muestra campo REX e info', async () => {
    render(<PreferencesCalculator />)
    const selects = screen.getAllByRole('combobox')
    const exporterTypeSelect = selects.find(s => s.value === 'normal')
    fireEvent.change(exporterTypeSelect, { target: { value: 'rex' } })
    expect(getRexNumberInput()).toBeInTheDocument()
    expect(screen.getByText(/Certificado válido: Declaración de origen en factura/i)).toBeInTheDocument()
  })

  test('exporterType=authorized muestra campo auth e info', async () => {
    render(<PreferencesCalculator />)
    const selects = screen.getAllByRole('combobox')
    const exporterTypeSelect = selects.find(s => s.value === 'normal')
    fireEvent.change(exporterTypeSelect, { target: { value: 'authorized' } })
    expect(getAuthNumberInput()).toBeInTheDocument()
    expect(screen.getAllByText(/sin límite de valor/i).length).toBeGreaterThan(0)
  })

  test('documentación necesaria para exporterType=rex con rexNumber', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: { name: 'CETA', certificate: 'EUR.1', conditions: [] },
          agreements: []
        }
      }
    })

    render(<PreferencesCalculator />)
    const selects = screen.getAllByRole('combobox')
    const exporterTypeSelect = selects.find(s => s.value === 'normal')
    fireEvent.change(exporterTypeSelect, { target: { value: 'rex' } })
    fireEvent.change(getRexNumberInput(), { target: { value: 'REREG/2026/12345' } })
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(screen.getAllByText(/Statement/i).length).toBeGreaterThan(0))
    expect(screen.getByText(/REREG\/2026\/12345/i)).toBeInTheDocument()
  })

  test('documentación necesaria para exporterType=authorized', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: { name: 'GSP', certificate: 'Form A', conditions: [] },
          agreements: []
        }
      }
    })

    render(<PreferencesCalculator />)
    const selects = screen.getAllByRole('combobox')
    const exporterTypeSelect = selects.find(s => s.value === 'normal')
    fireEvent.change(exporterTypeSelect, { target: { value: 'authorized' } })
    fireEvent.change(getAuthNumberInput(), { target: { value: 'ES/001/2026' } })
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(screen.getAllByText(/Declaración de origen/i).length).toBeGreaterThan(0))
    expect(screen.getByText(/ES\/001\/2026/i)).toBeInTheDocument()
  })

  test('documentación necesaria para exporterType=normal con valor>6000', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: { name: 'JEFTA', certificate: 'EUR.1', conditions: [] },
          agreements: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    fireEvent.change(getValueInput(), { target: { value: '8000' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(screen.getAllByText(/EUR\.1/i).length).toBeGreaterThan(0))
    expect(screen.getByText(/emitido por autoridad aduanera/i)).toBeInTheDocument()
  })

  test('documentación necesaria para exporterType=normal con valor<=6000', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: { name: 'EU-CHILE', certificate: 'EUR.1', conditions: [] },
          agreements: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    fireEvent.change(getValueInput(), { target: { value: '5000' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(screen.getAllByText(/hasta 6\.000 EUR/i).length).toBeGreaterThan(0))
  })

  test('tab validation: validación de campos requeridos', async () => {
    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    const form = screen.getByText(/Validar Certificado de Origen/i).closest('form')
    fireEvent.submit(form)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Complete el tipo y la fecha de emisión'))
    expect(preferencesAPI.validateCertificate).not.toHaveBeenCalled()
  })

  test('validación de certificado exitosa: certificado válido', async () => {
    preferencesAPI.validateCertificate.mockResolvedValue({
      data: {
        success: true,
        data: {
          valid: true,
          issues: [],
          warnings: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    const dateInputs = screen.getAllByRole('textbox').filter(i => i.type === 'date' || i.value === '')
    // Busco el input de tipo date (HTML5)
    const allInputs = document.querySelectorAll('input[type="date"]')
    const dateInput = allInputs[0]
    fireEvent.change(dateInput, { target: { value: '2026-01-15' } })
    fireEvent.change(getCertNumberInput(), { target: { value: 'ES123456' } })
    const form = screen.getByText(/Validar Certificado de Origen/i).closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.validateCertificate).toHaveBeenCalledWith({
      type: 'EUR.1',
      certificateNumber: 'ES123456',
      issuedDate: '2026-01-15',
      exporterName: '',
      consigneeName: '',
      originCountry: ''
    }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Certificado válido'))
    expect(screen.getByText('Certificado Válido')).toBeInTheDocument()
  })

  test('validación de certificado: certificado inválido con issues', async () => {
    preferencesAPI.validateCertificate.mockResolvedValue({
      data: {
        success: true,
        data: {
          valid: false,
          issues: [
            { field: 'Fecha', message: 'Certificado expirado' },
            { field: 'Exportador', message: 'Nombre no coincide' }
          ],
          warnings: []
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    const dateInput = document.querySelectorAll('input[type="date"]')[0]
    fireEvent.change(dateInput, { target: { value: '2020-01-01' } })
    const form = screen.getByText(/Validar Certificado de Origen/i).closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.validateCertificate).toHaveBeenCalled())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Certificado con problemas'))
    expect(screen.getByText('Certificado no Válido')).toBeInTheDocument()
    expect(screen.getByText('Certificado expirado')).toBeInTheDocument()
  })

  test('validación de certificado: con warnings', async () => {
    preferencesAPI.validateCertificate.mockResolvedValue({
      data: {
        success: true,
        data: {
          valid: true,
          issues: [],
          warnings: [
            { field: 'Consignatario', message: 'Dirección incompleta' }
          ]
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    const dateInput = document.querySelectorAll('input[type="date"]')[0]
    fireEvent.change(dateInput, { target: { value: '2026-01-01' } })
    const form = screen.getByText(/Validar Certificado de Origen/i).closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.validateCertificate).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText(/Advertencias:/i)).toBeInTheDocument())
    expect(screen.getByText('Dirección incompleta')).toBeInTheDocument()
  })

  test('error de API en validateCertificate muestra toast', async () => {
    preferencesAPI.validateCertificate.mockRejectedValue(new Error('Server error'))

    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    const dateInput = document.querySelectorAll('input[type="date"]')[0]
    fireEvent.change(dateInput, { target: { value: '2026-01-01' } })
    const form = screen.getByText(/Validar Certificado de Origen/i).closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.validateCertificate).toHaveBeenCalled())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Error al validar certificado'))
  })

  test('response.data.success=false en validateCertificate muestra error', async () => {
    preferencesAPI.validateCertificate.mockResolvedValue({
      data: { success: false, error: 'Certificado no encontrado en BD' }
    })

    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    const dateInput = document.querySelectorAll('input[type="date"]')[0]
    fireEvent.change(dateInput, { target: { value: '2026-01-01' } })
    const form = screen.getByText(/Validar Certificado de Origen/i).closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Certificado no encontrado en BD'))
  })

  test('tab optimize sin recomendaciones muestra mensaje vacío', () => {
    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Recomendaciones/i }))
    expect(screen.getByText(/Verifique la elegibilidad.*para obtener recomendaciones/i)).toBeInTheDocument()
  })

  test('tab optimize con recomendaciones high priority', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: {
        success: true,
        data: {
          eligible: true,
          recommended: { name: 'CETA', certificate: 'EUR.1', conditions: [] },
          agreements: []
        }
      }
    })
    preferencesAPI.getRecommendations.mockResolvedValue({
      data: {
        success: true,
        data: {
          recommendations: [
            {
              type: 'preference',
              priority: 'high',
              action: 'Usar acuerdo CETA en lugar de GSP',
              description: 'Mayor reducción arancelaria',
              requirements: ['Certificado EUR.1', 'Prueba de origen'],
              savings: 250.50
            }
          ]
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.getRecommendations).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: /Recomendaciones/i }))
    expect(screen.getByText('Usar acuerdo CETA en lugar de GSP')).toBeInTheDocument()
    expect(screen.getByText('Mayor reducción arancelaria')).toBeInTheDocument()
    expect(screen.getByText(/250\.50 EUR/i)).toBeInTheDocument()
    expect(screen.getByText(/Preferencia/i)).toBeInTheDocument()
  })

  test('recomendaciones con priority medium', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: { success: true, data: { eligible: true, recommended: { name: 'GSP', certificate: 'Form A', conditions: [] }, agreements: [] } }
    })
    preferencesAPI.getRecommendations.mockResolvedValue({
      data: {
        success: true,
        data: {
          recommendations: [
            {
              type: 'cumulation',
              priority: 'medium',
              action: 'Considerar acumulación Pan-Euro-Med',
              description: 'Puede permitir cumplir reglas de origen',
              requirements: [],
              savings: 0
            }
          ]
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.getRecommendations).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: /Recomendaciones/i }))
    expect(screen.getByText(/acumulación Pan-Euro-Med/i)).toBeInTheDocument()
    expect(screen.getAllByText(/Acumulacion/i).length).toBeGreaterThan(0)
  })

  test('recomendaciones con priority low', async () => {
    preferencesAPI.checkEligibility.mockResolvedValue({
      data: { success: true, data: { eligible: true, recommended: { name: 'EU-UK', certificate: 'Statement on Origin', conditions: [] }, agreements: [] } }
    })
    preferencesAPI.getRecommendations.mockResolvedValue({
      data: {
        success: true,
        data: {
          recommendations: [
            {
              type: 'documentation',
              priority: 'low',
              action: 'Revisar formato de declaración de origen',
              description: 'Asegurar texto exacto según acuerdo',
              requirements: [],
              savings: 0
            }
          ]
        }
      }
    })

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    await waitFor(() => expect(preferencesAPI.getRecommendations).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: /Recomendaciones/i }))
    expect(screen.getByText('Revisar formato de declaración de origen')).toBeInTheDocument()
    expect(screen.getByText(/Documentación/i)).toBeInTheDocument()
  })

  test('muestra spinner durante checkEligibility', async () => {
    preferencesAPI.checkEligibility.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: { success: true, data: { eligible: false, agreements: [] } } }), 100)))

    render(<PreferencesCalculator />)
    fireEvent.change(getTaricInput(), { target: { value: '1234567890' } })
    const form = screen.getByText('Datos del Producto').closest('form')
    fireEvent.submit(form)

    expect(screen.getByText('Verificando...')).toBeInTheDocument()
    await waitFor(() => expect(preferencesAPI.checkEligibility).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('Verificando...')).not.toBeInTheDocument())
  })

  test('muestra spinner durante validateCertificate', async () => {
    preferencesAPI.validateCertificate.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: { success: true, data: { valid: true, issues: [] } } }), 100)))

    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    const dateInput = document.querySelectorAll('input[type="date"]')[0]
    fireEvent.change(dateInput, { target: { value: '2026-01-01' } })
    const form = screen.getByText(/Validar Certificado de Origen/i).closest('form')
    fireEvent.submit(form)

    expect(screen.getByText('Validando...')).toBeInTheDocument()
    await waitFor(() => expect(preferencesAPI.validateCertificate).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('Validando...')).not.toBeInTheDocument())
  })

  test('sin resultado muestra placeholder en eligibility tab', () => {
    render(<PreferencesCalculator />)
    expect(screen.getByText(/Complete el formulario y verifique la elegibilidad/i)).toBeInTheDocument()
  })

  test('sin validación muestra placeholder en validation tab', () => {
    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    expect(screen.getByText(/Complete el formulario para validar un certificado/i)).toBeInTheDocument()
  })

  test('cambio de exporterType resetea rexNumber y authorizedExporterNumber', () => {
    render(<PreferencesCalculator />)
    const selects = screen.getAllByRole('combobox')
    const exporterTypeSelect = selects.find(s => s.value === 'normal')
    fireEvent.change(exporterTypeSelect, { target: { value: 'rex' } })
    fireEvent.change(getRexNumberInput(), { target: { value: 'REX123' } })
    fireEvent.change(exporterTypeSelect, { target: { value: 'authorized' } })
    expect(screen.queryByPlaceholderText(/ej\. REREG\/2026\/12345/i)).not.toBeInTheDocument()
    expect(getAuthNumberInput()).toBeInTheDocument()
  })

  test('uppercase automático en originCountry del certData', () => {
    render(<PreferencesCalculator />)
    fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
    const input = getOriginCountryInputCert()
    fireEvent.change(input, { target: { value: 'ca' } })
    expect(input.value).toBe('CA')
  })

  test('uppercase automático en rexNumber y authorizedExporterNumber', () => {
    render(<PreferencesCalculator />)
    const selects = screen.getAllByRole('combobox')
    const exporterTypeSelect = selects.find(s => s.value === 'normal')
    fireEvent.change(exporterTypeSelect, { target: { value: 'rex' } })
    const inputRex = getRexNumberInput()
    fireEvent.change(inputRex, { target: { value: 'rereg/2026/test' } })
    expect(inputRex.value).toBe('REREG/2026/TEST')

    fireEvent.change(exporterTypeSelect, { target: { value: 'authorized' } })
    const inputAuth = getAuthNumberInput()
    fireEvent.change(inputAuth, { target: { value: 'es/001/test' } })
    expect(inputAuth.value).toBe('ES/001/TEST')
  })

  /**
   * Los codigos ofrecidos deben ser los que ACEPTA el backend (`validTypes` de
   * preferencesService): 'EUR.1', 'EUR-MED', 'Form A', 'Statement on Origin', 'ATR'.
   * El formulario de validacion ya los usaba bien; el de elegibilidad enviaba 'EUR1',
   * 'FORMA' y 'STATEMENT'. Ese campo hoy no se manda a ningun endpoint, pero el
   * desajuste estaba puesto para morder en cuanto se usara.
   */
  describe('Codigos de certificado alineados con el backend', () => {
    const ACEPTADOS = ['EUR.1', 'EUR-MED', 'Form A', 'Statement on Origin', 'ATR']

    it('todos los tipos ofrecidos son tipos que el backend acepta', () => {
      render(<PreferencesCalculator />)
      fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
      // Confirma que la pestaña ha cambiado antes de buscar el desplegable.
      expect(screen.getByText(/Validar Certificado de Origen/i)).toBeInTheDocument()

      // Los campos no tienen <label for>: se localiza el select por sus opciones.
      const select = [...document.querySelectorAll('select')]
        .find(sel => /Certificado de circulaci/i.test(sel.textContent))
      const valores = [...select.options].map(o => o.value).filter(v => v && v !== 'NONE')

      expect(valores.length).toBeGreaterThan(0)
      for (const v of valores) {
        expect(ACEPTADOS).toContain(v)
      }
    })

    // El `field` es el nombre interno (issuedDate, certificateNumber...): iba en
    // negrita COMO TITULAR del problema, con el mensaje legible detras.
    it('el problema se titula con el mensaje, no con el nombre del campo', async () => {
      preferencesAPI.validateCertificate.mockResolvedValue({
        data: { success: true, data: { valid: false, issues: [
          { field: 'issuedDate', message: 'Certificado expirado (>10 meses desde emision)' }
        ], warnings: [] } }
      })

      render(<PreferencesCalculator />)
      fireEvent.click(screen.getByRole('button', { name: /Validar Certificado/i }))
      fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2025-06-01' } })
      fireEvent.submit(screen.getByText('Validar Certificado de Origen').closest('form'))

      const mensaje = await screen.findByText(/Certificado expirado/i)
      expect(mensaje).toBeInTheDocument()
      expect(screen.queryByText('issuedDate')).not.toBeInTheDocument()
    })
  })
})
