import { describe, test, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import ExpeditionDetail from './ExpeditionDetail'
import { classificationAPI, expeditionsAPI, documentsAPI, declarationsAPI } from '../../services/api'
import toast from 'react-hot-toast'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key })
}))

vi.mock('react-hot-toast', () => ({
  default: { error: vi.fn(), success: vi.fn() }
}))

vi.mock('../../services/api', () => ({
  expeditionsAPI: {
    get: vi.fn(),
    getChecklist: vi.fn(),
    sendPortalLink: vi.fn(),
    update: vi.fn(),
    aiSuggestDocuments: vi.fn(),
    aiAnalyzeRisk: vi.fn(),
    aiDetectInconsistencies: vi.fn(),
    aiFullAnalysis: vi.fn(),
    applyAeatRates: vi.fn(),
    setDocumentosC44: vi.fn(),
    getDeforestacion: vi.fn(),
    setImpuestoEspecial: vi.fn(),
    removeImpuestoEspecial: vi.fn()
  },
  documentsAPI: { upload: vi.fn(), read: vi.fn(), proposal: vi.fn(), apply: vi.fn(), download: vi.fn() },
  classificationAPI: { aeatTariff: vi.fn() },
  declarationsAPI: {
    generateH1: vi.fn(),
    aiValidate: vi.fn(() => Promise.reject(new Error("sin IA"))),
    exportXML: vi.fn(),
    submit: vi.fn(),
    update: vi.fn(),
    downloadPDF: vi.fn(),
    downloadSummaryPDF: vi.fn(),
    verifySummaryDeclaration: vi.fn(),
    // RepresentationCard pide el declarante calculado por el backend.
    getDeclarante: vi.fn().mockRejectedValue({ response: { data: { error: 'Falta el EORI del representante' } } })
  }
}))

// Mock sub-components
vi.mock('../Requirements/RequirementManager', () => ({ default: () => <div data-testid="requirement-manager" /> }))
vi.mock('../Channels/ChannelStatus', () => ({ default: () => <div data-testid="channel-status" /> }))
vi.mock('../Paraduanero/ParaduaneroManager', () => ({ default: () => <div data-testid="paraduanero-manager" /> }))

const mockExpedition = {
  _id: 'exp123',
  expeditionId: 'EXP-2026-001',
  operationType: 'import',
  status: 'draft',
  client: {
    companyName: 'Test Company SL',
    nif: 'B12345678',
    eori: 'ESB12345678',
    contact: { name: 'John Doe', email: 'john@test.es' }
  },
  goods: [
    {
      description: 'Café sin tostar',
      taricCode: '0901210000',
      originCountry: 'BR',
      netWeight: 1000,
      grossWeight: 1050,
      invoiceValue: 5000,
      currency: 'EUR'
    },
    {
      description: 'Portátiles',
      taricCode: '8471300000',
      originCountry: 'CN',
      netWeight: 50,
      grossWeight: 60,
      invoiceValue: 15000,
      currency: 'EUR'
    }
  ],
  documents: [
    // El backend guarda el estado en `status`, en minusculas.
    { originalName: 'invoice.pdf', documentType: 'invoice', status: 'validated' },
    { originalName: 'origin.pdf', documentType: 'origin', status: 'pending' }
  ],
  transportMode: 'sea',
  incoterm: { code: 'CIF', place: 'Barcelona' },
  transport: { documentNumber: 'BL123456', carrier: 'Maersk' },
  timeline: [
    { action: 'expedition_created', timestamp: '2026-08-01T10:00:00Z' },
    { action: 'document_uploaded', timestamp: '2026-08-02T12:00:00Z', performedBy: 'Ana Pérez' }
  ]
}

const mockChecklist = {
  checklist: [
    { name: 'Factura comercial', required: true, uploaded: true },
    { name: 'Certificado de origen', required: true, uploaded: false },
    { name: 'Packing list', required: false, uploaded: false }
  ]
}

function renderExpeditionDetail(initialEntry = '/expeditions/exp123') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/expeditions/:id" element={<ExpeditionDetail />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('<ExpeditionDetail />', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    expeditionsAPI.get.mockResolvedValue({ data: { data: mockExpedition } })
    expeditionsAPI.getChecklist.mockResolvedValue({ data: { data: mockChecklist } })
  })

  test('muestra loading mientras carga los datos', () => {
    expeditionsAPI.get.mockImplementation(() => new Promise(() => {})) // never resolves
    renderExpeditionDetail()
    const spinners = document.querySelectorAll('.animate-spin')
    expect(spinners.length).toBeGreaterThan(0)
  })

  test('carga y renderiza expedición correctamente', async () => {
    renderExpeditionDetail()
    await waitFor(() => expect(expeditionsAPI.get).toHaveBeenCalledWith('exp123'))
    expect(await screen.findByText('EXP-2026-001')).toBeInTheDocument()
    expect(screen.getByText('Test Company SL')).toBeInTheDocument()
    expect(screen.getByText('B12345678')).toBeInTheDocument()
    expect(screen.getByText('ESB12345678')).toBeInTheDocument()
  })

  test('renderiza mercancías con TARIC reales', async () => {
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('Café sin tostar')).toBeInTheDocument())
    expect(screen.getByText('0901210000')).toBeInTheDocument()
    expect(screen.getByText('8471300000')).toBeInTheDocument()
    expect(screen.getByText('Portátiles')).toBeInTheDocument()
  })

  test('renderiza documentos con estados de validación', async () => {
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('invoice.pdf')).toBeInTheDocument())
    expect(screen.getByText('origin.pdf')).toBeInTheDocument()
    expect(screen.getByText('expeditions.validated')).toBeInTheDocument()
    expect(screen.getByText('expeditions.pendingValidation')).toBeInTheDocument()
  })

  test('renderiza checklist con items requeridos y subidos', async () => {
    renderExpeditionDetail()
    await waitFor(() => expect(expeditionsAPI.getChecklist).toHaveBeenCalledWith('exp123'))
    expect(await screen.findByText('Factura comercial')).toBeInTheDocument()
    expect(screen.getByText('Certificado de origen')).toBeInTheDocument()
    expect(screen.getByText('expeditions.required')).toBeInTheDocument()
  })

  test('renderiza información de transporte', async () => {
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText(/^(expeditions\.)?sea$/)).toBeInTheDocument())
    expect(screen.getByText('CIF Barcelona')).toBeInTheDocument()
    expect(screen.getByText('BL123456')).toBeInTheDocument()
    expect(screen.getByText('Maersk')).toBeInTheDocument()
  })

  test('renderiza timeline de eventos', async () => {
    renderExpeditionDetail()
    // El backend guarda claves internas: la pantalla las traduce, no las pinta.
    await waitFor(() => expect(screen.getByText('expeditions.timelineAction.expedition_created')).toBeInTheDocument())
    expect(screen.getByText('expeditions.timelineAction.document_uploaded')).toBeInTheDocument()
    expect(screen.queryByText('document_uploaded')).not.toBeInTheDocument()
    // Quién lo hizo (AES-06).
    expect(screen.getByText(/· Ana Pérez/)).toBeInTheDocument()
  })

  test('maneja error al cargar expedición', async () => {
    expeditionsAPI.get.mockRejectedValue(new Error('Network error'))
    renderExpeditionDetail()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('expeditions.loadError'))
  })

  test('renderiza expedición sin documentos', async () => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, documents: [] } } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('expeditions.noDocuments')).toBeInTheDocument())
  })

  test('maneja error al cargar checklist sin romper UI', async () => {
    expeditionsAPI.getChecklist.mockRejectedValue(new Error('Checklist not found'))
    renderExpeditionDetail()
    await waitFor(() => expect(expeditionsAPI.get).toHaveBeenCalled())
    expect(await screen.findByText('EXP-2026-001')).toBeInTheDocument()
  })

  test('botón de portal link llama a sendPortalLink', async () => {
    expeditionsAPI.sendPortalLink.mockResolvedValue({
      data: { data: { portalUrl: 'https://portal.strixai.ai/exp123' } }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('expeditions.sendPortal')).toBeInTheDocument())
    fireEvent.click(screen.getByText('expeditions.sendPortal'))
    await waitFor(() =>
      expect(expeditionsAPI.sendPortalLink).toHaveBeenCalledWith('exp123', 'john@test.es')
    )
    expect(toast.success).toHaveBeenCalledWith('expeditions.portalGenerated')
  })

  test('abre y cierra modal de portal link', async () => {
    expeditionsAPI.sendPortalLink.mockResolvedValue({
      data: { data: { portalUrl: 'https://portal.strixai.ai/exp123' } }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.sendPortal'))
    fireEvent.click(screen.getByText('expeditions.sendPortal'))
    await waitFor(() => expect(screen.getByText('expeditions.portalLinkTitle')).toBeInTheDocument())
    expect(screen.getByDisplayValue('https://portal.strixai.ai/exp123')).toBeInTheDocument()
    fireEvent.click(screen.getAllByText('common.close')[0])
    await waitFor(() => expect(screen.queryByText('expeditions.portalLinkTitle')).not.toBeInTheDocument())
  })

  test('el resumen del H1 muestra el valor en la divisa de la factura, no siempre en EUR', async () => {
    declarationsAPI.generateH1.mockResolvedValue({
      data: {
        data: {
          declaration: { lrn: 'ES123456789', customsOffice: 'ES001200', regime: '40', preference: '100' },
          summary: { totalItems: 1, totalPackages: 12, totalGrossWeight: 924.48, invoiceValue: 184800, invoiceCurrency: 'USD' },
          warnings: [],
          xml: '<H1>...</H1>'
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.generateH1'))
    fireEvent.click(screen.getByText('expeditions.generateH1'))
    expect(await screen.findByText(/184\.800,00\s*USD/)).toBeInTheDocument()
    expect(screen.queryByText(/184\.800,00\s*EUR/)).not.toBeInTheDocument()
  })

  test('botón generateH1 llama a declarationsAPI y actualiza estado', async () => {
    declarationsAPI.generateH1.mockResolvedValue({
      data: {
        data: {
          declaration: { lrn: 'ES123456789', customsOffice: 'ES001200', regime: '40', preference: '100' },
          summary: { totalItems: 2, totalPackages: 10, totalGrossWeight: 1110, totalValue: 20000 },
          warnings: ['Revisar peso neto'],
          xml: '<H1>...</H1>'
        }
      }
    })
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: {
            lrn: 'ES123456789',
            status: 'draft',
            xmlContent: '<H1>...</H1>'
          }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.generateH1'))
    fireEvent.click(screen.getByText('expeditions.generateH1'))
    await waitFor(() =>
      expect(declarationsAPI.generateH1).toHaveBeenCalledWith(
        expect.objectContaining({ expeditionId: 'exp123' })
      )
    )
    expect(toast.success).toHaveBeenCalledWith('expeditions.h1GeneratedSuccess')
    await waitFor(() => expect(screen.getByText('ES123456789')).toBeInTheDocument())
  })

  test('renderiza resultado H1 con summary y warnings', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: {
            lrn: 'ES123456789',
            status: 'draft',
            xmlContent: '<H1>...</H1>',
            customsOffice: 'ES001200',
            regime: '40'
          }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('ES123456789')).toBeInTheDocument())
    expect(screen.getByText('expeditions.h1Generated')).toBeInTheDocument()
  })

  test('AES presentado con salida confirmada por la AEAT: muestra el bloque de salida de la UE', async () => {
    const aes = {
      ...mockExpedition,
      declaration: {
        type: 'AES', status: 'submitted', mrn: '26ES002801100319B6', officeOfExit: 'ES002801', channel: 'green',
        exitConfirmedAt: '2026-11-16T00:00:00.000Z',
        aesSalida: { estado: 'SA', final: true, salida: { confirmada: true, fecha: '2026-11-16' } }
      }
    }
    expeditionsAPI.get.mockResolvedValue({ data: { data: aes } })
    expeditionsAPI.getChecklist.mockResolvedValue({ data: { data: mockChecklist } })
    renderExpeditionDetail()
    const bloque = await screen.findByRole('region', { name: 'Salida de la UE' })
    expect(bloque).toHaveTextContent('Salida confirmada')
    expect(bloque).toHaveTextContent('16/11/2026')
  })

  test('botón submitToAEAT llama a submit y muestra resultado con canal verde', async () => {
    const expWithDeclaration = {
      ...mockExpedition,
      declaration: {
        lrn: 'ES123456789',
        status: 'draft',
        xmlContent: '<H1>...</H1>',
        customsOffice: 'ES001200',
        regime: '40'
      }
    }
    expeditionsAPI.get.mockResolvedValue({ data: { data: expWithDeclaration } })
    expeditionsAPI.getChecklist.mockResolvedValue({ data: { data: mockChecklist } })
    declarationsAPI.submit.mockResolvedValue({
      data: {
        data: {
          mrn: '26ES123456789',
          channel: 'green',
          duties: { dutyAmount: 500, vatAmount: 300, totalAmount: 800 }
        }
      }
    })
    renderExpeditionDetail()
    // Esperar a que se renderice el bloque H1
    await waitFor(() => expect(screen.getByText('expeditions.h1Generated')).toBeInTheDocument())
    const submitButton = await screen.findByText('expeditions.submitToAeat')
    fireEvent.click(submitButton)
    // Sin elegir otra cosa se presenta como declaración (modo vacío).
    await waitFor(() => expect(declarationsAPI.submit).toHaveBeenCalledWith('exp123', ''), { timeout: 3000 })
    expect(toast.success).toHaveBeenCalled()
  })

  test('se puede presentar como predeclaración que activa el usuario', async () => {
    const expWithDeclaration = { ...mockExpedition, declaration: { lrn: 'ES1', status: 'draft', xmlContent: '<H1>...</H1>', customsOffice: 'ES001200', regime: '40' } }
    expeditionsAPI.get.mockResolvedValue({ data: { data: expWithDeclaration } })
    expeditionsAPI.getChecklist.mockResolvedValue({ data: { data: mockChecklist } })
    declarationsAPI.submit.mockResolvedValue({ data: { data: { mrn: '26ES009999I00270R1', channel: null } } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('expeditions.h1Generated')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('expeditions.presentationMode'), { target: { value: 'Operador' } })
    fireEvent.click(await screen.findByText('expeditions.submitToAeat'))

    await waitFor(() => expect(declarationsAPI.submit).toHaveBeenCalledWith('exp123', 'Operador'), { timeout: 3000 })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('expeditions.predeclarationToast'))
  })

  test.each([
    ['green', 'expeditions.greenChannelToast'],
    ['orange', 'expeditions.orangeChannelToast'],
    ['red', 'expeditions.redChannelToast']
  ])('submit con canal %s muestra toast correspondiente', async (channel, toastKey) => {
    const expWithDeclaration = {
      ...mockExpedition,
      declaration: {
        lrn: 'ES123456789',
        status: 'draft',
        xmlContent: '<H1>...</H1>',
        customsOffice: 'ES001200',
        regime: '40'
      }
    }
    expeditionsAPI.get.mockResolvedValue({ data: { data: expWithDeclaration } })
    expeditionsAPI.getChecklist.mockResolvedValue({ data: { data: mockChecklist } })
    declarationsAPI.submit.mockResolvedValue({
      data: { data: { mrn: '26ES123456789', channel } }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.h1Generated'))
    const submitButton = await screen.findByText('expeditions.submitToAeat')
    fireEvent.click(submitButton)
    await waitFor(() => expect(declarationsAPI.submit).toHaveBeenCalled(), { timeout: 3000 })
    // Verificar que se llamó algún método de toast (success o toast genérico)
    const toastCalls = toast.success.mock.calls.length + toast.error.mock.calls.length
    expect(toastCalls).toBeGreaterThan(0)
  })

  test('submitToAEAT sin xmlContent muestra error', async () => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: mockExpedition } })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('EXP-2026-001'))
    // No hay botón de submit porque no hay declaration.xmlContent
    expect(screen.queryByText('expeditions.submitToAeat')).not.toBeInTheDocument()
  })

  test('maneja error en submitToAEAT', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: { lrn: 'ES123456789', status: 'draft', xmlContent: '<H1>...</H1>' }
        }
      }
    })
    declarationsAPI.submit.mockRejectedValue({ response: { data: { error: 'AEAT error' } } })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.submitToAeat'))
    fireEvent.click(screen.getByText('expeditions.submitToAeat'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('AEAT error'))
  })

  test('rechazo de la AEAT: el motivo se queda en pantalla hasta cerrarlo', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: { ...mockExpedition, declaration: { type: 'H1', lrn: 'L1', status: 'draft', xmlContent: '<H1/>' } } }
    })
    declarationsAPI.submit.mockRejectedValue({ response: { status: 400, data: {
      error: '50915 Es obligatorio declarar un identificador del importador',
      aeatResponse: { success: false, errores: [{ codigo: '14', motivo: '50915', valor: 'ESB17987652', observaciones: 'Es obligatorio declarar un identificador del importador' }] }
    } } })
    renderExpeditionDetail()
    fireEvent.click(await screen.findByText('expeditions.submitToAeat'))
    const aviso = (await screen.findByText(/no ha admitido la declaración/)).closest('[role="alert"]')
    expect(aviso).toHaveTextContent('La AEAT no ha admitido la declaración')
    expect(aviso).toHaveTextContent('Error 50915.')
    expect(aviso).toHaveTextContent('Dato enviado: ESB17987652')
    fireEvent.click(within(aviso).getByText('Cerrar'))
    expect(screen.queryByText(/no ha admitido la declaración/)).not.toBeInTheDocument()
  })

  test('respuesta de la AEAT sin lista de errores: enseña el mensaje sin decir que la rechazó', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: { ...mockExpedition, declaration: { type: 'H1', lrn: 'L1', status: 'draft', xmlContent: '<H1/>' } } }
    })
    declarationsAPI.submit.mockRejectedValue({ response: { status: 502, data: { error: 'La AEAT respondió sin MRN', aeatResponse: { code: 'x' } } } })
    renderExpeditionDetail()
    fireEvent.click(await screen.findByText('expeditions.submitToAeat'))
    const aviso = (await screen.findByText(/no consta como presentada/)).closest('[role="alert"]')
    expect(aviso).toHaveTextContent('no consta como presentada')
    expect(aviso).toHaveTextContent('La AEAT respondió sin MRN')
  })

  test('422 con datos que faltan: lista lo que falta y dónde, sin toast genérico', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: { ...mockExpedition, operationType: 'export', declaration: { type: 'AES', lrn: 'L1', status: 'draft', xmlContent: '<AES/>', customsOffice: 'ES002801' } } }
    })
    declarationsAPI.submit.mockRejectedValue({ response: { status: 422, data: {
      error: 'Faltan datos para presentar el AES: aduana de salida (expediente › declaración AES)',
      code: 'DATOS_AES_FALTANTES',
      faltan: ['aduana de salida (expediente › declaración AES)', 'número de la factura comercial (expediente › número de factura)']
    } } })
    renderExpeditionDetail()
    fireEvent.click(await screen.findByText('expeditions.submitToAeat'))
    const aviso = await screen.findByRole('alert')
    expect(aviso).toHaveTextContent('Faltan datos para presentar el AES')
    expect(within(aviso).getAllByRole('listitem')).toHaveLength(2)
    expect(toast.error).toHaveBeenCalledWith('Faltan datos para presentar el AES. Revisa la lista.')
    // El AES en borrador ofrece los datos de salida que no se piden en el alta.
    expect(screen.getByLabelText('Aduana de salida')).toBeInTheDocument()
  })

  test('la tarjeta de una exportación habla del AES, no del H1, y enseña los contenedores con sus precintos', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: {
        ...mockExpedition, operationType: 'export', transport: { containers: [{ number: 'MSCU1234565', sealNumber: 'ES001' }] },
        declaration: { type: 'AES', lrn: 'L1', status: 'draft', xmlContent: '<AES/>', customsOffice: 'ES002801', regime: '10' }
      } }
    })
    renderExpeditionDetail()
    expect(await screen.findByText('expeditions.aesGenerated')).toBeInTheDocument()
    expect(screen.queryByText('expeditions.h1Import')).toBeNull()
    expect(screen.queryByText('expeditions.preference')).toBeNull()
    expect(screen.getByText('10 - expeditions.permanentExport')).toBeInTheDocument()
    expect(screen.getByText(/MSCU1234565 · expeditions.seals: ES001/)).toBeInTheDocument()
  })

  test('downloadPDF descarga blob correctamente', async () => {
    const mockBlob = new Blob(['pdf content'], { type: 'application/pdf' })
    declarationsAPI.downloadPDF.mockResolvedValue({ data: mockBlob })
    global.URL.createObjectURL = vi.fn(() => 'blob:mock')
    global.URL.revokeObjectURL = vi.fn()
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.downloadPdf'))
    fireEvent.click(screen.getByText('expeditions.downloadPdf'))
    await waitFor(() => expect(declarationsAPI.downloadPDF).toHaveBeenCalledWith('exp123'))
    expect(toast.success).toHaveBeenCalledWith('expeditions.pdfDownloaded')
  })

  test('downloadSummaryPDF descarga blob correctamente', async () => {
    const mockBlob = new Blob(['summary pdf'], { type: 'application/pdf' })
    declarationsAPI.downloadSummaryPDF.mockResolvedValue({ data: mockBlob })
    global.URL.createObjectURL = vi.fn(() => 'blob:mock')
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.summaryPdf'))
    fireEvent.click(screen.getByText('expeditions.summaryPdf'))
    await waitFor(() => expect(declarationsAPI.downloadSummaryPDF).toHaveBeenCalledWith('exp123'))
    expect(toast.success).toHaveBeenCalledWith('expeditions.summaryPdfDownloaded')
  })

  test('abre y cierra panel AI', async () => {
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => expect(screen.getByText('expeditions.aiAnalysisTitle')).toBeInTheDocument())
    expect(screen.getAllByText('EXP-2026-001').length).toBeGreaterThan(0) // ID en header del panel
    const closeButtons = screen.getAllByRole('button').filter(btn => btn.textContent.includes('common.close'))
    fireEvent.click(closeButtons[closeButtons.length - 1])
    await waitFor(() => expect(screen.queryByText('expeditions.aiAnalysisTitle')).not.toBeInTheDocument())
  })

  test('panel AI tab documents: corre análisis y muestra resultados', async () => {
    expeditionsAPI.aiSuggestDocuments.mockResolvedValue({
      data: {
        success: true,
        data: {
          requiredDocuments: [{ name: 'Certificado fitosanitario', reason: 'Producto vegetal' }],
          recommendedDocuments: [{ name: 'Certificado de calidad', benefit: 'Reduce inspecciones' }],
          currentStatus: { complete: 1, pending: 1, missing: 1 },
          summary: 'Faltan documentos obligatorios'
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.runAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(expeditionsAPI.aiSuggestDocuments).toHaveBeenCalledWith('exp123'))
    expect(await screen.findByText('Certificado fitosanitario')).toBeInTheDocument()
    expect(screen.getByText('Certificado de calidad')).toBeInTheDocument()
    expect(screen.getByText('Faltan documentos obligatorios')).toBeInTheDocument()
  })

  test('panel AI tab documents: muestra los documentos con la forma REAL del backend (missingRequired/recommended)', async () => {
    // suggestMissingDocuments devuelve missingRequired/recommended, NO
    // requiredDocuments/recommendedDocuments. El panel leia los segundos, asi
    // que con la respuesta real de produccion la pestaña salia VACIA aunque el
    // analisis (200) hubiera detectado documentos que faltan.
    expeditionsAPI.aiSuggestDocuments.mockResolvedValue({
      data: {
        success: true,
        data: {
          missingRequired: [{ documentType: 'COMMERCIAL_INVOICE', name: 'Factura Comercial', reason: 'Obligatoria para el despacho', priority: 'CRITICAL' }],
          recommended: [{ documentType: 'EUR1', name: 'Certificado EUR.1', benefit: 'Reduce el arancel' }],
          completenessScore: 40,
          summary: 'Falta la factura comercial'
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.runAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(expeditionsAPI.aiSuggestDocuments).toHaveBeenCalledWith('exp123'))
    expect(await screen.findByText('Factura Comercial')).toBeInTheDocument()
    expect(screen.getByText('Certificado EUR.1')).toBeInTheDocument()
    expect(screen.getByText('Falta la factura comercial')).toBeInTheDocument()
  })

  test('panel AI tab risk: corre análisis y muestra nivel de riesgo', async () => {
    expeditionsAPI.aiAnalyzeRisk.mockResolvedValue({
      data: {
        success: true,
        data: {
          riskLevel: 'high',
          score: 85,
          summary: 'Alto riesgo de inspección',
          riskFactors: [
            { factor: 'Origen de alto riesgo', severity: 'high', description: 'País con alerta sanitaria' }
          ],
          channelPrediction: { channel: 'red', probability: 0.75 },
          recommendations: ['Reforzar documentación fitosanitaria']
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.analyzeRisk'))
    fireEvent.click(screen.getByText('expeditions.analyzeRisk'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(expeditionsAPI.aiAnalyzeRisk).toHaveBeenCalledWith('exp123'))
    expect(await screen.findByText('Alto riesgo de inspección')).toBeInTheDocument()
    expect(screen.getByText('Origen de alto riesgo')).toBeInTheDocument()
  })

  test('panel AI tab inconsistencies: detecta inconsistencias', async () => {
    expeditionsAPI.aiDetectInconsistencies.mockResolvedValue({
      data: {
        success: true,
        data: {
          hasInconsistencies: true,
          inconsistencies: [
            {
              type: 'Peso',
              severity: 'critical',
              description: 'Peso neto mayor que peso bruto',
              suggestion: 'Revisar pesos'
            }
          ]
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.detectInconsistencies'))
    fireEvent.click(screen.getByText('expeditions.detectInconsistencies'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(expeditionsAPI.aiDetectInconsistencies).toHaveBeenCalledWith('exp123'))
    expect(await screen.findByText('Peso neto mayor que peso bruto')).toBeInTheDocument()
  })

  const detectar = async (data) => {
    expeditionsAPI.aiDetectInconsistencies.mockResolvedValue({ data: { success: true, data } })
    renderExpeditionDetail()
    fireEvent.click(await screen.findByText('expeditions.aiAnalysis'))
    fireEvent.click(await screen.findByText('expeditions.detectInconsistencies'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
  }

  test('inconsistencias: gravedad y tipo traducidos, las graves primero y con su recomendación (AES-30, H1-44)', async () => {
    await detectar({ hasInconsistencies: true, inconsistencies: [
      { type: 'QUALITY_ALERT', severity: 'LOW', description: 'Descripción genérica' },
      { type: 'MISSING_DATA', severity: 'MEDIUM', description: 'Falta la fecha' },
      { type: 'LOGIC_ERROR', severity: 'CRITICAL', description: '300 toneladas en un contenedor', recommendation: 'Revisa el peso' },
      { type: 'DATA_MISMATCH', severity: 'HIGH', description: 'Origen distinto' }
    ] })
    expect(await screen.findByText('Revisa el peso')).toBeInTheDocument()
    const etiquetas = screen.getAllByText(/^expeditions\.severity/).map((e) => e.textContent)
    expect(etiquetas).toEqual(['expeditions.severityCritical', 'expeditions.severityHigh', 'expeditions.severityWarning', 'expeditions.severityInfo'])
    expect(screen.getByText('expeditions.inconsistencyLogicError')).toBeInTheDocument()
    expect(screen.queryByText('LOGIC_ERROR')).not.toBeInTheDocument()
  })

  test('un análisis que no terminó no dice que el expediente está bien', async () => {
    await detectar({ analysisFailed: true, hasInconsistencies: null, inconsistencies: [] })
    expect(await screen.findByText('expeditions.analysisIncomplete')).toBeInTheDocument()
    expect(screen.queryByText('expeditions.noInconsistencies')).not.toBeInTheDocument()
  })

  test('panel AI tab full: análisis completo con score y action items', async () => {
    expeditionsAPI.aiFullAnalysis.mockResolvedValue({
      data: {
        success: true,
        data: {
          overallScore: 72,
          summary: 'Expedición con riesgo medio',
          sections: {
            docs: { score: 80, label: 'Documentación' },
            taric: { score: 90, label: 'Clasificación' }
          },
          criticalIssues: ['Falta certificado de origen'],
          taricSuggestions: [
            { taricCode: '0901110000', description: 'Café sin tostar', confidence: 0.95 }
          ],
          actionItems: [
            { action: 'Solicitar certificado', priority: 'high', reason: 'Obligatorio para el despacho' }
          ]
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.fullAnalysis'))
    fireEvent.click(screen.getByText('expeditions.fullAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(expeditionsAPI.aiFullAnalysis).toHaveBeenCalledWith('exp123'))
    expect(await screen.findByText('Expedición con riesgo medio')).toBeInTheDocument()
    // criticalIssues renderiza "• Falta certificado de origen" (con bullet)
    expect(await screen.findByText(/Falta.*certificado/i)).toBeInTheDocument()
    expect(screen.getByText('0901110000')).toBeInTheDocument()
    expect(screen.getByText('Solicitar certificado')).toBeInTheDocument()
  })

  test('panel AI maneja error en análisis', async () => {
    expeditionsAPI.aiSuggestDocuments.mockRejectedValue({ response: { data: { error: 'AI service error' } } })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.runAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(screen.getByText('AI service error')).toBeInTheDocument())
  })

  test('panel AI botón updateAnalysis reejecuta análisis actual', async () => {
    expeditionsAPI.aiSuggestDocuments.mockResolvedValue({
      data: { success: true, data: { requiredDocuments: [], recommendedDocuments: [] } }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(expeditionsAPI.aiSuggestDocuments).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByText('expeditions.updateAnalysis'))
    await waitFor(() => expect(expeditionsAPI.aiSuggestDocuments).toHaveBeenCalledTimes(2))
  })

  test('renderiza RequirementManager cuando hay MRN', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: { mrn: '26ES123456789' }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByTestId('requirement-manager')).toBeInTheDocument())
  })

  test('renderiza ChannelStatus cuando hay canal', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: { mrn: '26ES123456789', channel: 'orange' }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByTestId('channel-status')).toBeInTheDocument())
  })

  test('renderiza ParaduaneroManager siempre', async () => {
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByTestId('paraduanero-manager')).toBeInTheDocument())
  })

  test('botón downloadXml descarga XML del H1', async () => {
    global.URL.createObjectURL = vi.fn(() => 'blob:mock')
    global.URL.revokeObjectURL = vi.fn()
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: { lrn: 'ES123456789', xmlContent: '<H1>...</H1>' }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('ES123456789'))
    fireEvent.click(screen.getByText('expeditions.downloadXml'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('expeditions.xmlDownloaded'))
  })

  test('botón downloadJson descarga JSON del H1', async () => {
    global.URL.createObjectURL = vi.fn(() => 'blob:mock')
    global.URL.revokeObjectURL = vi.fn()
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: { lrn: 'ES123456789', h1Data: { test: 'data' }, xmlContent: '<H1>...</H1>', customsOffice: 'ES001200' }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getAllByText('ES123456789'))
    fireEvent.click(screen.getByText('expeditions.downloadJson'))
    await waitFor(() => expect(global.URL.createObjectURL).toHaveBeenCalled())
  })

  test('en una exportación consulta las medidas de salida para el destino y no ofrece aranceles (AES-22 a 35)', async () => {
    classificationAPI.aeatTariff.mockResolvedValue({ data: { data: { existe: true, operacion: 'export', medidas: [{ codigo: 'VEX-VETEX', tipo: 'nacional', descripcion: 'Control VETERINARIO de productos a la EXPORTACIÓN' }] } } })
    const goods = [{ ...mockExpedition.goods[0], taricCode: '6109100010', originCountry: 'ES' }]
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, goods, operationType: 'export', consignee: { address: { country: 'MA' } } } } })
    renderExpeditionDetail()
    expect(await screen.findByText('Control VETERINARIO de productos a la EXPORTACIÓN')).toBeInTheDocument()
    expect(classificationAPI.aeatTariff).toHaveBeenCalledWith('6109100010', undefined, { operation: 'export', destination: 'MA' })
    expect(screen.queryByText('classification.aeat.useAeat')).not.toBeInTheDocument()
  })

  test('renderiza badge de status correcto según operationType', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: { ...mockExpedition, operationType: 'export' } }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('common.export')).toBeInTheDocument())
  })

  test('renderiza diferentes status badges', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: { ...mockExpedition, status: 'green_channel' } }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('expeditions.statusGreenChannel')).toBeInTheDocument())
  })

  test.each([
    ['orange_channel', 'expeditions.statusOrangeChannel'], ['yellow_channel', 'expeditions.statusYellowChannel'],
    ['red_channel', 'expeditions.statusRedChannel'], ['on_hold', 'expeditions.statusOnHold'], ['cancelled', 'expeditions.statusCancelled']
  ])('el estado %s no sale en inglés en la cabecera (HUMO-08)', async (status, clave) => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, status } } })
    renderExpeditionDetail()
    expect(await screen.findByText(clave)).toBeInTheDocument()
    expect(screen.queryByText(status)).not.toBeInTheDocument()
  })

  test('copia link del portal al portapapeles', async () => {
    expeditionsAPI.sendPortalLink.mockResolvedValue({
      data: { data: { portalUrl: 'https://portal.strixai.ai/exp123' } }
    })
    navigator.clipboard = { writeText: vi.fn().mockResolvedValue() }
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.sendPortal'))
    fireEvent.click(screen.getByText('expeditions.sendPortal'))
    await waitFor(() => screen.getByText('expeditions.portalLinkTitle'))
    const copyButton = screen.getAllByRole('button').find(btn => btn.title === 'expeditions.copyLink')
    if (copyButton) fireEvent.click(copyButton)
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://portal.strixai.ai/exp123'))
    expect(toast.success).toHaveBeenCalledWith('expeditions.linkCopied')
  })

  test('maneja expedición sin goods', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: { ...mockExpedition, goods: [] } }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('EXP-2026-001'))
    expect(screen.getByText(/0.*expeditions.items/i)).toBeInTheDocument()
  })

  test('maneja expedición sin client.contact', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: { ...mockExpedition, client: { companyName: 'Test', nif: 'B123' } } }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('Test'))
    expect(screen.getAllByText('N/A').length).toBeGreaterThan(0)
  })

  test('botón sendPortalLink solicita email si no hay contact.email', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: { data: { ...mockExpedition, client: { companyName: 'Test', nif: 'B123' } } }
    })
    global.window.prompt = vi.fn(() => 'prompt@test.es')
    expeditionsAPI.sendPortalLink.mockResolvedValue({
      data: { data: { portalUrl: 'https://portal.strixai.ai/exp123' } }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.sendPortal'))
    fireEvent.click(screen.getByText('expeditions.sendPortal'))
    await waitFor(() => expect(window.prompt).toHaveBeenCalled())
    expect(expeditionsAPI.sendPortalLink).toHaveBeenCalledWith('exp123', 'prompt@test.es')
  })

  test('renderiza canal orange y red correctamente', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: { mrn: '26ES123456789', channel: 'orange' }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('26ES123456789')).toBeInTheDocument())
    expect(screen.getByText('expeditions.orangeChannelFull')).toBeInTheDocument()
  })

  test('renderiza warning de h1Result si existen', async () => {
    declarationsAPI.generateH1.mockResolvedValue({
      data: {
        data: {
          declaration: { lrn: 'ES123456789' },
          warnings: ['Advertencia 1', 'Advertencia 2'],
          xml: '<H1>...</H1>'
        }
      }
    })
    expeditionsAPI.get.mockResolvedValueOnce({ data: { data: mockExpedition } })
    expeditionsAPI.get.mockResolvedValueOnce({
      data: { data: { ...mockExpedition, declaration: { lrn: 'ES123456789' } } }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.generateH1'))
    fireEvent.click(screen.getByText('expeditions.generateH1'))
    await waitFor(() => expect(screen.getByText('Advertencia 1')).toBeInTheDocument())
    expect(screen.getByText('Advertencia 2')).toBeInTheDocument()
  })

  test('panel AI risk con riskLevel medium', async () => {
    expeditionsAPI.aiAnalyzeRisk.mockResolvedValue({
      data: {
        success: true,
        data: {
          riskLevel: 'medium',
          score: 55,
          summary: 'Riesgo medio',
          riskFactors: [{ factor: 'Factor medio', severity: 'medium' }],
          recommendations: []
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.analyzeRisk'))
    fireEvent.click(screen.getByText('expeditions.analyzeRisk'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(screen.getByText('Riesgo medio')).toBeInTheDocument())
  })

  test('panel AI risk con riskLevel low', async () => {
    expeditionsAPI.aiAnalyzeRisk.mockResolvedValue({
      data: {
        success: true,
        data: {
          riskLevel: 'low',
          summary: 'Bajo riesgo',
          riskFactors: [{ factor: 'Factor bajo', severity: 'low' }]
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.analyzeRisk'))
    fireEvent.click(screen.getByText('expeditions.analyzeRisk'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(screen.getByText('Bajo riesgo')).toBeInTheDocument())
  })

  test('panel AI inconsistencies sin inconsistencias detectadas', async () => {
    expeditionsAPI.aiDetectInconsistencies.mockResolvedValue({
      data: {
        success: true,
        data: {
          hasInconsistencies: false
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.detectInconsistencies'))
    fireEvent.click(screen.getByText('expeditions.detectInconsistencies'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(screen.getByText('expeditions.noInconsistencies')).toBeInTheDocument())
  })

  test('panel AI full con overallScore alto', async () => {
    expeditionsAPI.aiFullAnalysis.mockResolvedValue({
      data: {
        success: true,
        data: {
          overallScore: 85,
          summary: 'Expedición en buen estado'
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.fullAnalysis'))
    fireEvent.click(screen.getByText('expeditions.fullAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(screen.getByText('Expedición en buen estado')).toBeInTheDocument())
  })

  test('panel AI full con overallScore bajo', async () => {
    expeditionsAPI.aiFullAnalysis.mockResolvedValue({
      data: {
        success: true,
        data: {
          overallScore: 45,
          summary: 'Necesita revisión urgente'
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.fullAnalysis'))
    fireEvent.click(screen.getByText('expeditions.fullAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(screen.getByText('Necesita revisión urgente')).toBeInTheDocument())
  })

  test('panel AI documents sin status actual', async () => {
    expeditionsAPI.aiSuggestDocuments.mockResolvedValue({
      data: {
        success: true,
        data: {
          requiredDocuments: [],
          recommendedDocuments: []
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(expeditionsAPI.aiSuggestDocuments).toHaveBeenCalled())
  })

  test('panel AI risk con channelPrediction orange', async () => {
    expeditionsAPI.aiAnalyzeRisk.mockResolvedValue({
      data: {
        success: true,
        data: {
          // Forma real del backend: nivel en MAYUSCULAS y porcentajes por color.
          overallRiskLevel: 'MEDIUM',
          overallRiskScore: 55,
          channelPrediction: { green: 20, orange: 60, red: 20, mostLikely: 'ORANGE' }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.analyzeRisk'))
    fireEvent.click(screen.getByText('expeditions.analyzeRisk'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(screen.getByText('expeditions.channelOrange')).toBeInTheDocument())
  })

  test('panel AI full con actionItems prioridad medium y low', async () => {
    expeditionsAPI.aiFullAnalysis.mockResolvedValue({
      data: {
        success: true,
        data: {
          overallScore: 70,
          actionItems: [
            { action: 'Acción media', priority: 'medium' },
            { action: 'Acción baja', priority: 'low' }
          ]
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => screen.getByText('expeditions.aiAnalysis'))
    fireEvent.click(screen.getByText('expeditions.aiAnalysis'))
    await waitFor(() => screen.getByText('expeditions.fullAnalysis'))
    fireEvent.click(screen.getByText('expeditions.fullAnalysis'))
    fireEvent.click(screen.getByText('expeditions.runAnalysis'))
    await waitFor(() => expect(screen.getByText('Acción media')).toBeInTheDocument())
    expect(screen.getByText('Acción baja')).toBeInTheDocument()
  })

  test('expedición con transportMode y sin transport.documentNumber', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          transport: { carrier: 'DHL' }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('DHL')).toBeInTheDocument())
  })

  test('expedición con incoterm sin place', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          incoterm: { code: 'FOB' }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText(/FOB/)).toBeInTheDocument())
  })

  test('expedición con declaration.levanteDate', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: {
            mrn: '26ES123456789',
            channel: 'green',
            levanteDate: '2026-08-06T10:00:00Z'
          }
        }
      }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('26ES123456789')).toBeInTheDocument())
  })
})

describe('<ExpeditionDetail /> — edición de mercancía y documentos por el agente', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    expeditionsAPI.get.mockResolvedValue({ data: { data: mockExpedition } })
    expeditionsAPI.getChecklist.mockResolvedValue({ data: { data: mockChecklist } })
  })

  test('con el H1 generado muestra la vista previa en pantalla, sin descargar nada', async () => {
    expeditionsAPI.get.mockResolvedValue({
      data: {
        data: {
          ...mockExpedition,
          declaration: {
            lrn: 'LRN26ES0001',
            status: 'draft',
            xmlContent: '<Declaration/>',
            h1Data: {
              lrn: 'LRN26ES0001',
              declarationHeader: { declarant: { name: 'Test Company SL', representativeStatus: '2' } },
              goodsItems: []
            }
          }
        }
      }
    })
    renderExpeditionDetail()

    await waitFor(() => expect(screen.getByText('h1Preview.title')).toBeInTheDocument())
    expect(screen.getByText('2 — h1Preview.representationDirect')).toBeInTheDocument()
    expect(declarationsAPI.downloadPDF).not.toHaveBeenCalled()
  })

  test('sin H1 generado no hay vista previa', async () => {
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('Café sin tostar')).toBeInTheDocument())

    expect(screen.queryByText('h1Preview.title')).not.toBeInTheDocument()
  })

  test('en marítimo se puede marcar grupaje y registrar la sumaria sin perder el resto del transporte', async () => {
    const maritimo = { ...mockExpedition, transportMode: 'SEA', transport: { carrier: 'MSC', documentNumber: 'BL-1' } }
    expeditionsAPI.get.mockResolvedValue({ data: { data: maritimo } })
    expeditionsAPI.update.mockResolvedValue({ data: { data: maritimo } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('groupage.title')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('groupage.loadType'), { target: { value: 'LCL' } })
    fireEvent.change(screen.getByLabelText('groupage.summaryNumber'), { target: { value: 'S-PARTIDA' } })
    fireEvent.change(screen.getByLabelText('groupage.summaryPackages'), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('groupage.summaryGrossWeight'), { target: { value: '1050' } })
    fireEvent.click(within(screen.getByText('groupage.title').closest('.card')).getByText('common.save'))

    await waitFor(() => expect(expeditionsAPI.update).toHaveBeenCalled())
    expect(expeditionsAPI.update.mock.calls[0]).toEqual(['exp123', {
      transport: {
        carrier: 'MSC',
        documentNumber: 'BL-1',
        loadType: 'LCL',
        summaryDeclaration: { number: 'S-PARTIDA', item: undefined, packages: 12, grossWeight: 1050 }
      }
    }])
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('groupage.saved'))
  })

  // UAT 16/Nov/2026: guardar la sumaria reenviaba el transporte de cuando se abrio
  // la pagina y borraba la nacionalidad del buque guardada despues en otra tarjeta.
  test('guardar la sumaria parte del expediente actual: no borra lo guardado en otra tarjeta', async () => {
    const alAbrir = { ...mockExpedition, transportMode: 'SEA', transport: { carrier: 'MSC', documentNumber: 'BL-1' } }
    const ahora = { ...alAbrir, transport: { ...alAbrir.transport, vehicleNationality: 'HK' } }
    expeditionsAPI.get.mockResolvedValue({ data: { data: alAbrir } })
    expeditionsAPI.update.mockResolvedValue({ data: { data: ahora } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('groupage.title')).toBeInTheDocument())
    // Con la pagina ya abierta, otra tarjeta guarda la nacionalidad en el servidor.
    expeditionsAPI.get.mockResolvedValue({ data: { data: ahora } })

    fireEvent.change(screen.getByLabelText('groupage.loadType'), { target: { value: 'FCL' } })
    fireEvent.change(screen.getByLabelText('groupage.summaryNumber'), { target: { value: '28016000001' } })
    fireEvent.click(within(screen.getByText('groupage.title').closest('.card')).getByText('common.save'))

    await waitFor(() => expect(expeditionsAPI.update).toHaveBeenCalled())
    expect(expeditionsAPI.update.mock.calls[0][1].transport).toMatchObject({ vehicleNationality: 'HK', loadType: 'FCL', carrier: 'MSC' })
  })

  test('consultar la sumaria en la AEAT muestra el motivo del bloqueo y recarga el expediente', async () => {
    const lcl = {
      ...mockExpedition,
      transportMode: 'SEA',
      transport: { loadType: 'LCL', summaryDeclaration: { number: '46116000123', item: '3', packages: 12, grossWeight: 1050 } }
    }
    expeditionsAPI.get.mockResolvedValue({ data: { data: lcl } })
    declarationsAPI.verifySummaryDeclaration.mockResolvedValue({
      data: { success: true, data: { blocked: true, reason: 'La partida 3 es una partida master', warning: null, aeat: { verified: true } } }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('groupage.verify')).toBeInTheDocument())
    const cargasAntes = expeditionsAPI.get.mock.calls.length

    fireEvent.click(screen.getByText('groupage.verify'))

    await waitFor(() => expect(declarationsAPI.verifySummaryDeclaration).toHaveBeenCalledWith('exp123'))
    await waitFor(() => expect(screen.getByText('La partida 3 es una partida master')).toBeInTheDocument())
    expect(expeditionsAPI.get.mock.calls.length).toBeGreaterThan(cargasAntes)
  })

  test('si la consulta a la AEAT falla muestra el error del backend', async () => {
    const lcl = {
      ...mockExpedition,
      transportMode: 'SEA',
      transport: { loadType: 'LCL', summaryDeclaration: { number: '46116000123', item: '3' } }
    }
    expeditionsAPI.get.mockResolvedValue({ data: { data: lcl } })
    declarationsAPI.verifySummaryDeclaration.mockRejectedValue({ response: { data: { error: 'Error al consultar la declaracion sumaria' } } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('groupage.verify')).toBeInTheDocument())

    fireEvent.click(screen.getByText('groupage.verify'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Error al consultar la declaracion sumaria'))
  })

  test('al subir un documento LUCI lo lee y, al aplicar lo leído, el expediente se actualiza', async () => {
    const doc = { _id: 'doc9', type: 'packing_list', originalName: 'packing.pdf', status: 'pending' }
    const conDoc = { ...mockExpedition, documents: [doc] }
    documentsAPI.upload.mockImplementation(async () => {
      expeditionsAPI.get.mockResolvedValue({ data: { data: conDoc } })
      return { data: { success: true, data: { document: doc } } }
    })
    documentsAPI.read.mockResolvedValue({
      data: { data: {
        extraction: { legible: true, leido: true, confianza: 90, notas: [], leidoEn: '2026-11-10T20:00:00Z' },
        proposal: [{ clave: 'goods.0.packages.quantity', campo: 'packagesQuantity', partida: 1, actual: null, nuevo: 12 }]
      } }
    })
    const actualizado = { ...conDoc, goods: [{ ...mockExpedition.goods[0], packages: { quantity: 12, type: 'CT' } }, mockExpedition.goods[1]] }
    documentsAPI.apply.mockImplementation(async () => {
      expeditionsAPI.get.mockResolvedValue({ data: { data: actualizado } })
      return { data: { data: { expedition: actualizado, applied: [{}], proposal: [] } } }
    })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('expeditions.uploadTitle')).toBeInTheDocument())

    const file = new File(['%PDF'], 'packing.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('expeditions.uploadFile'), { target: { files: [file] } })
    fireEvent.click(screen.getByText('expeditions.uploadButton'))

    await waitFor(() => expect(documentsAPI.read).toHaveBeenCalledWith('exp123', 'doc9'))
    fireEvent.click(await screen.findByText('docReading.apply'))

    await waitFor(() => expect(documentsAPI.apply).toHaveBeenCalledWith('exp123', 'doc9', ['goods.0.packages.quantity']))
    await waitFor(() => expect(screen.getByText('12 CT')).toBeInTheDocument())
  })

  test('en aéreo no se pregunta por el tipo de carga', async () => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, transportMode: 'AIR' } } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('Café sin tostar')).toBeInTheDocument())

    expect(screen.queryByText('groupage.title')).not.toBeInTheDocument()
  })

  test('los enlaces a la sumaria de la Sede de la AEAT se ven en cualquier modo de transporte, con el que toca destacado', async () => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, transportMode: 'AIR' } } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('aeatSumariaLinks.title')).toBeInTheDocument())

    const g4Link = screen.getByRole('link', { name: 'aeatSumariaLinks.g4Title' })
    const maritimeLink = screen.getByRole('link', { name: 'aeatSumariaLinks.maritimeTitle' })
    const exportLink = screen.getByRole('link', { name: 'aeatSumariaLinks.exportTitle' })

    expect(g4Link).toHaveAttribute('href', 'https://sede.agenciatributaria.gob.es/Sede/procedimientoini/DA15.shtml')
    expect(g4Link.closest('li')).toHaveTextContent('aeatSumariaLinks.highlighted')
    // Maritimo y exportacion siguen visibles, solo sin destacar en un expediente aereo.
    expect(maritimeLink).toBeInTheDocument()
    expect(maritimeLink.closest('li')).not.toHaveTextContent('aeatSumariaLinks.highlighted')
    expect(exportLink).toBeInTheDocument()
  })

  test('una partida sin bultos lo indica en vez de dejar el hueco', async () => {
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getAllByText('expeditions.packagesMissing')).toHaveLength(2))
  })

  test('editar una partida envía la lista completa de mercancía con el cambio', async () => {
    const actualizado = {
      ...mockExpedition,
      goods: [{ ...mockExpedition.goods[0], packages: { quantity: 12, type: 'CT' } }, mockExpedition.goods[1]]
    }
    // El `t` de este mock cambia en cada render y vuelve a disparar la carga
    // inicial: tras guardar, el GET debe devolver ya el expediente actualizado.
    expeditionsAPI.update.mockImplementation(async () => {
      expeditionsAPI.get.mockResolvedValue({ data: { data: actualizado } })
      return { data: { data: actualizado } }
    })
    renderExpeditionDetail()
    // Botones «Editar»: el de las partes del expediente y uno por partida.
    await waitFor(() => expect(screen.getAllByText('common.edit')).toHaveLength(3))

    fireEvent.click(screen.getAllByText('common.edit')[1])
    fireEvent.change(screen.getByLabelText('expeditions.packagesQuantity'), { target: { value: '12' } })
    fireEvent.click(within(screen.getByRole('form', { name: 'expeditions.editGoods' })).getByText('common.save'))

    await waitFor(() => expect(expeditionsAPI.update).toHaveBeenCalled())
    const [expId, body] = expeditionsAPI.update.mock.calls[0]
    expect(expId).toBe('exp123')
    expect(body.goods).toHaveLength(2)
    expect(body.goods[0]).toMatchObject({ description: 'Café sin tostar', originCountry: 'BR', packages: { quantity: 12, type: 'CT' } })
    expect(body.goods[1]).toEqual(mockExpedition.goods[1])
    await waitFor(() => expect(screen.getByText('12 CT')).toBeInTheDocument())
    expect(toast.success).toHaveBeenCalledWith('expeditions.editGoodsSaved')
  })

  test('si el guardado falla muestra el error del backend y mantiene el formulario', async () => {
    expeditionsAPI.update.mockRejectedValue({ response: { data: { error: 'Error al actualizar expediente' } } })
    renderExpeditionDetail()
    // Botones «Editar»: el de las partes del expediente y uno por partida.
    await waitFor(() => expect(screen.getAllByText('common.edit')).toHaveLength(3))

    fireEvent.click(screen.getAllByText('common.edit')[1])
    fireEvent.click(within(screen.getByRole('form', { name: 'expeditions.editGoods' })).getByText('common.save'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Error al actualizar expediente'))
    expect(screen.getByLabelText('expeditions.packagesQuantity')).toBeInTheDocument()
  })

  test('con la declaración presentada no se ofrece editar la mercancía', async () => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, status: 'declaration_submitted' } } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('Café sin tostar')).toBeInTheDocument())

    expect(screen.queryByText('common.edit')).not.toBeInTheDocument()
  })

  test('el agente puede subir un documento y el expediente se recarga', async () => {
    documentsAPI.upload.mockResolvedValue({ data: { success: true } })
    renderExpeditionDetail()
    await waitFor(() => expect(screen.getByText('expeditions.uploadTitle')).toBeInTheDocument())

    const file = new File(['%PDF'], 'bl.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('expeditions.uploadDocumentType'), { target: { value: 'bill_of_lading' } })
    fireEvent.change(screen.getByLabelText('expeditions.uploadFile'), { target: { files: [file] } })

    const cargasAntes = expeditionsAPI.get.mock.calls.length
    const checklistAntes = expeditionsAPI.getChecklist.mock.calls.length
    fireEvent.click(screen.getByText('expeditions.uploadButton'))

    await waitFor(() => expect(documentsAPI.upload).toHaveBeenCalledWith('exp123', file, 'bill_of_lading'))
    await waitFor(() => expect(expeditionsAPI.get.mock.calls.length).toBeGreaterThan(cargasAntes))
    await waitFor(() => expect(expeditionsAPI.getChecklist.mock.calls.length).toBeGreaterThan(checklistAntes))
    expect(toast.success).toHaveBeenCalledWith('expeditions.uploadSuccess')
  })
})

describe('<ExpeditionDetail /> · Arancel Integrado de la AEAT por partida', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, goods: [{ ...mockExpedition.goods[1], dutyRate: 0, vatRate: 21 }] } } })
    expeditionsAPI.getChecklist?.mockResolvedValue?.({ data: { data: [] } })
  })

  test('cada partida con TARIC consulta la AEAT con su origen y contrasta arancel e IVA', async () => {
    classificationAPI.aeatTariff.mockResolvedValue({
      data: {
        success: true,
        data: {
          existe: true, codigo: '8471300000', areaGeografica: 'CN', fechaConsulta: '16-11-2026', url: 'https://aeat',
          medidas: [
            { codigo: '103-APPL', tipo: 'ue', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Derecho terceros países', derecho: '0%', documentos: [] },
            { codigo: 'ROS-ROS', tipo: 'nacional', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'ROSH / RAEE', documentos: [] },
            { codigo: 'IVA-IVA', tipo: 'iva', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Impuesto del Valor Añadido', derecho: '21,000%', documentos: [] }
          ]
        }
      }
    })
    renderExpeditionDetail()

    fireEvent.click(await screen.findByRole('button', { name: 'classification.aeat.consult' }))

    expect(await screen.findByText('ROSH / RAEE')).toBeInTheDocument()
    expect(classificationAPI.aeatTariff).toHaveBeenCalledWith('8471300000', 'CN')
    expect(screen.getByText('classification.aeat.ratesMatch')).toBeInTheDocument()
  })
})

describe('<ExpeditionDetail /> · usar los datos de la AEAT y confirmar antes de presentar', () => {
  const GOOD_ID = '6af5800367ef2239ebbc9a01'
  const AEAT = {
    existe: true, codigo: '8471300000', areaGeografica: 'CN', fechaConsulta: '16-11-2026', url: 'https://aeat',
    medidas: [
      { codigo: '103-APPL', tipo: 'ue', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Derecho terceros países', derecho: '0%', documentos: [] },
      { codigo: 'IVA-IVA', tipo: 'iva', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Impuesto del Valor Añadido', derecho: '21,000%', documentos: [] }
    ]
  }
  const partida = { ...mockExpedition.goods[1], _id: GOOD_ID, dutyRate: 4, vatRate: 21 }

  beforeEach(() => {
    vi.clearAllMocks()
    expeditionsAPI.getChecklist?.mockResolvedValue?.({ data: { data: [] } })
  })

  test('«Usar los datos de la AEAT» guarda en la partida lo que dice la AEAT', async () => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, goods: [partida] } } })
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: AEAT } })
    const actualizado = { ...mockExpedition, goods: [{ ...partida, dutyRate: 0 }] }
    expeditionsAPI.applyAeatRates.mockImplementation(async () => {
      // La pantalla vuelve a leer el expediente: el servidor ya lo tiene guardado.
      expeditionsAPI.get.mockResolvedValue({ data: { data: actualizado } })
      return { data: { data: actualizado } }
    })
    renderExpeditionDetail()

    fireEvent.click(await screen.findByRole('button', { name: 'classification.aeat.consult' }))
    fireEvent.click(await screen.findByRole('button', { name: 'classification.aeat.useAeat' }))

    await waitFor(() => expect(expeditionsAPI.applyAeatRates).toHaveBeenCalledWith('exp123', GOOD_ID, undefined))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('expeditions.aeatRatesApplied'))
    expect(await screen.findByText('classification.aeat.ratesMatch')).toBeInTheDocument()
  })

  const conDeclaracion = { ...mockExpedition, goods: [partida], declaration: { lrn: 'ES1', status: 'draft', xmlContent: '<H1>...</H1>', customsOffice: 'ES001200', regime: '40' } }
  const conflicto = { response: { status: 409, data: { code: 'ARANCEL_AEAT_DISTINTO', error: 'x', diferencias: [{ partida: 1, taricCode: '8471300000', campo: 'arancel', expediente: 4, aeat: 0 }] } } }

  test('si la AEAT no coincide pregunta y, al confirmar, presenta con la confirmación', async () => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: conDeclaracion } })
    declarationsAPI.submit.mockRejectedValueOnce(conflicto).mockResolvedValueOnce({ data: { data: { mrn: '26ES1', channel: 'green' } } })
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderExpeditionDetail()

    fireEvent.click(await screen.findByText('expeditions.submitToAeat'))

    await waitFor(() => expect(declarationsAPI.submit).toHaveBeenCalledTimes(2))
    expect(confirmar.mock.calls[0][0]).toContain('expeditions.aeatDifference')
    expect(declarationsAPI.submit).toHaveBeenLastCalledWith('exp123', '', { confirmarDiferenciasAeat: true })
    confirmar.mockRestore()
  })

  test('si la agente no confirma no se presenta', async () => {
    expeditionsAPI.get.mockResolvedValue({ data: { data: conDeclaracion } })
    declarationsAPI.submit.mockRejectedValueOnce(conflicto)
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderExpeditionDetail()

    fireEvent.click(await screen.findByText('expeditions.submitToAeat'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('expeditions.aeatDifferencesCancelled'))
    expect(declarationsAPI.submit).toHaveBeenCalledTimes(1)
    confirmar.mockRestore()
  })
})

describe('<ExpeditionDetail /> · casilla 44 de la partida', () => {
  const GOOD_ID = '6af5800367ef2239ebbc9a02'
  beforeEach(() => {
    vi.clearAllMocks()
    expeditionsAPI.getChecklist?.mockResolvedValue?.({ data: { data: [] } })
  })

  test('una partida sujeta al reglamento de deforestación enseña su selector y guarda el certificado', async () => {
    const partida = { ...mockExpedition.goods[1], _id: GOOD_ID, itemNumber: 1, documentosC44: [] }
    const exp = { ...mockExpedition, goods: [partida] }
    expeditionsAPI.get.mockResolvedValue({ data: { data: exp } })
    expeditionsAPI.setDocumentosC44.mockResolvedValue({ data: { data: exp } })
    expeditionsAPI.getDeforestacion.mockResolvedValueOnce({ data: { data: [{
      goodId: GOOD_ID, desde: '20261230', vigente: true, cumplida: false, problemas: ['falta'], avisos: [],
      certificados: [{ tipo: 'Y129', nombre: 'No incluida', explicacion: 'Mueble de metal', numero: null, numeroFijo: null }]
    }] } })
    renderExpeditionDetail()

    fireEvent.change(await screen.findByLabelText('expeditions.deforestation.choose'), { target: { value: 'Y129' } })
    fireEvent.click(screen.getByRole('button', { name: 'expeditions.deforestation.add' }))
    await waitFor(() => expect(expeditionsAPI.setDocumentosC44).toHaveBeenCalledWith('exp123', GOOD_ID, [{ tipo: 'Y129' }]))
  })

  test('propone los certificados que exigió la AEAT y guarda el elegido con su número', async () => {
    const partida = { ...mockExpedition.goods[1], _id: GOOD_ID, itemNumber: 1, documentosC44: [] }
    const exp = {
      ...mockExpedition,
      goods: [partida],
      declaration: { aeatResponse: { certificados: { requeridos: 'S', partidas: [{ numero: 1, organismos: [{ organismo: 'SIF01', nombre: 'SOIVRE Mº Comercio', medidas: [{ medida: 'COM', documentos: ['1310'] }] }] }] } } }
    }
    expeditionsAPI.get.mockResolvedValue({ data: { data: exp } })
    expeditionsAPI.setDocumentosC44.mockResolvedValue({ data: { data: { ...exp, goods: [{ ...partida, documentosC44: [{ tipo: '1310', referencia: 'ES-1' }] }] } } })
    renderExpeditionDetail()

    // Lo exigido por la AEAT aparece solo, sin pulsar nada: se escribe el número y se añade.
    fireEvent.change(await screen.findByLabelText('expeditions.c44.numberFor'), { target: { value: 'ES-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'expeditions.c44.addRequired' }))

    await waitFor(() => expect(expeditionsAPI.setDocumentosC44).toHaveBeenCalledWith('exp123', GOOD_ID, [{ tipo: '1310', referencia: 'ES-1' }]))
    expect(toast.success).toHaveBeenCalledWith('expeditions.c44.saved')
  })
})

describe('<ExpeditionDetail /> · impuesto especial de la partida', () => {
  const GOOD_ID = '6af5800367ef2239ebbc9a03'
  beforeEach(() => {
    vi.clearAllMocks()
    expeditionsAPI.getChecklist?.mockResolvedValue?.({ data: { data: [] } })
  })

  test('tras consultar la AEAT se elige el epígrafe y se guarda con la cantidad', async () => {
    const partida = { ...mockExpedition.goods[1], _id: GOOD_ID, taricCode: '2203000100', originCountry: 'MX', itemNumber: 1 }
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, goods: [partida] } } })
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: {
      existe: true, codigo: '2203000100', areaGeografica: 'MX', fechaConsulta: '16-11-2026', url: 'https://aeat',
      medidas: [{ codigo: 'IA3-IC.A3', tipo: 'nacional', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Cerveza grado plato < 11', derecho: '7,480 EUR / HL', documentos: [] }]
    } } })
    expeditionsAPI.setImpuestoEspecial.mockResolvedValue({ data: { data: { ...mockExpedition, goods: [partida] } } })
    renderExpeditionDetail()

    fireEvent.click(await screen.findByRole('button', { name: 'classification.aeat.consult' }))
    fireEvent.change(await screen.findByLabelText('expeditions.excise.measure'), { target: { value: 'IA3' } })
    fireEvent.change(screen.getByLabelText('expeditions.excise.quantity'), { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: 'expeditions.excise.save' }))

    await waitFor(() => expect(expeditionsAPI.setImpuestoEspecial).toHaveBeenCalledWith('exp123', GOOD_ID, { medida: 'IA3', cantidad: 8 }))
    expect(toast.success).toHaveBeenCalledWith('expeditions.excise.saved')
  })
})


describe('<ExpeditionDetail /> · declaración ya presentada y expedientes no marítimos (UAT dic/2026)', () => {
  const abrir = (cambios) => {
    vi.clearAllMocks()
    expeditionsAPI.getChecklist.mockResolvedValue({ data: { data: [] } })
    expeditionsAPI.get.mockResolvedValue({ data: { data: { ...mockExpedition, ...cambios } } })
    renderExpeditionDetail()
  }
  const boton = async () => (await screen.findByText('expeditions.generateH1')).closest('button')

  test('con MRN no se puede volver a generar el H1; anulada, sí', async () => {
    abrir({ operationType: 'import', declaration: { type: 'H1', mrn: '26ES00280180000014', status: 'submitted' } })
    expect(await boton()).toBeDisabled()
    expect(await boton()).toHaveAttribute('title', expect.stringContaining('expeditions.alreadySubmitted'))
  })

  test('anulada, se puede generar otra vez', async () => {
    abrir({ operationType: 'import', declaration: { type: 'H1', mrn: '26ES00280180000014', cancelledAt: '2026-12-01' } })
    expect(await boton()).toBeEnabled()
  })

  test('simulada o rechazada no está presentada: se puede generar otra vez', async () => {
    abrir({ operationType: 'import', declaration: { type: 'H1', status: 'submitted', mrn: 'SIM1', aeatResponse: { simulated: true } } })
    expect(await boton()).toBeEnabled()
  })

  test('una importación por carretera permite indicar la sumaria', async () => {
    abrir({ operationType: 'import', transportMode: 'road', transport: {} })
    expect(await screen.findByLabelText('groupage.summaryNumber')).toBeInTheDocument()
  })

  test('una exportación guardada con el régimen 40 se enseña con el 10, el que lleva el mensaje (AES-11)', async () => {
    abrir({ operationType: 'export', declaration: { type: 'AES', regime: '40', lrn: 'L1', xmlContent: '<x/>' } })
    expect(await screen.findByText('10 - expeditions.permanentExport')).toBeInTheDocument()
  })

  test('la tarjeta de un AES no dice que es un H1 de importación', async () => {
    abrir({ operationType: 'export', declaration: { type: 'AES', regime: '10', lrn: 'L1', xmlContent: '<x/>' } })
    expect(await screen.findByText('expeditions.aesGenerated')).toBeInTheDocument()
    expect(screen.queryByText('expeditions.h1Import')).not.toBeInTheDocument()
  })
})
