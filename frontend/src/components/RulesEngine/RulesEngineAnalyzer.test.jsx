import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import RulesEngineAnalyzer from './RulesEngineAnalyzer'

// Mock de react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn()
  })
}))

// Mock de react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key) => key
  })
}))

// Mock de api con export default
vi.mock('../../services/api', () => ({
  default: {
    post: vi.fn()
  }
}))

import toast from 'react-hot-toast'
import api from '../../services/api'

describe('RulesEngineAnalyzer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Resetear el mock para que no mantenga resolvedValues previos
    api.post.mockReset()
  })

  it('renderiza el título y subtítulo traducidos', () => {
    render(<RulesEngineAnalyzer />)
    expect(screen.getByText('rulesEngine.title')).toBeInTheDocument()
    expect(screen.getByText('rulesEngine.subtitle')).toBeInTheDocument()
  })

  it('renderiza el formulario con valores iniciales', () => {
    render(<RulesEngineAnalyzer />)
    expect(screen.getByText('Datos de la Operación')).toBeInTheDocument()
    expect(screen.getByText('Tipo de Operación')).toBeInTheDocument()
    expect(screen.getByText('País de Origen')).toBeInTheDocument()
    expect(screen.getByText('País de Destino')).toBeInTheDocument()
    expect(screen.getByText('Productos')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Analizar Operación/i })).toBeInTheDocument()
  })

  it('renderiza el mensaje inicial cuando no hay análisis', () => {
    render(<RulesEngineAnalyzer />)
    expect(screen.getByText(/Complete el formulario y haga clic en "Analizar Operación" para ver los resultados/i)).toBeInTheDocument()
  })

  it('una exportación (impuestos vacíos) muestra el análisis en vez de tirar la página', async () => {
    // Forma real que devuelve el motor al exportar: el total llega a null.
    api.post.mockResolvedValue({ data: { success: true, data: {
      summary: { eligible: true, alerts: [], warnings: [], requirements: [] },
      controls: { customs: [], paracustoms: [], sanctions: null, dual_use: null },
      taxes: { tariff: null, vat: null, excise: null, total: null },
      quotas: [],
      documentation: [{ code: 'N380', name: 'Factura Comercial', mandatory: true }]
    } } })
    const { container } = render(<RulesEngineAnalyzer />)
    fireEvent.change(container.querySelectorAll('select')[0], { target: { value: 'export' } })
    fireEvent.change(screen.getByPlaceholderText('Código TARIC'), { target: { value: '8712003000' } })
    fireEvent.click(screen.getByRole('button', { name: /Analizar Operación/i }))
    expect(await screen.findByText('Factura Comercial')).toBeInTheDocument()
    expect(screen.getByText(/No se calculan impuestos de importación/)).toBeInTheDocument()
    expect(screen.queryByText('TOTAL:')).not.toBeInTheDocument()
  })

  it('cambia el tipo de operación', () => {
    const { container } = render(<RulesEngineAnalyzer />)
    const selects = container.querySelectorAll('select')
    const typeSelect = selects[0]
    fireEvent.change(typeSelect, { target: { value: 'export' } })
    expect(typeSelect.value).toBe('export')
  })

  it('cambia el país de origen', () => {
    const { container } = render(<RulesEngineAnalyzer />)
    const selects = container.querySelectorAll('select')
    const originSelect = selects[1]
    fireEvent.change(originSelect, { target: { value: 'US' } })
    expect(originSelect.value).toBe('US')
  })

  it('cambia el país de destino', () => {
    const { container } = render(<RulesEngineAnalyzer />)
    const selects = container.querySelectorAll('select')
    const destSelect = selects[2]
    fireEvent.change(destSelect, { target: { value: 'FR' } })
    expect(destSelect.value).toBe('FR')
  })

  it('actualiza los campos del primer producto', () => {
    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    const descriptionInput = container.querySelector('input[placeholder="Descripción"]')
    const quantityInput = container.querySelector('input[placeholder="Cantidad"]')
    const valueInput = container.querySelector('input[placeholder="Valor aduanero (EUR)"]')

    fireEvent.change(taricInput, { target: { value: '1234567890' } })
    fireEvent.change(descriptionInput, { target: { value: 'Producto de prueba' } })
    fireEvent.change(quantityInput, { target: { value: '100' } })
    fireEvent.change(valueInput, { target: { value: '5000' } })

    expect(taricInput.value).toBe('1234567890')
    expect(descriptionInput.value).toBe('Producto de prueba')
    expect(quantityInput.value).toBe('100')
    expect(valueInput.value).toBe('5000')
  })

  it('agrega un nuevo producto', () => {
    render(<RulesEngineAnalyzer />)
    const addButton = screen.getByRole('button', { name: /\+ Agregar Producto/i })

    expect(screen.getByText('Producto 1')).toBeInTheDocument()
    expect(screen.queryByText('Producto 2')).not.toBeInTheDocument()

    fireEvent.click(addButton)

    expect(screen.getByText('Producto 1')).toBeInTheDocument()
    expect(screen.getByText('Producto 2')).toBeInTheDocument()
  })

  it('elimina un producto cuando hay más de uno', () => {
    render(<RulesEngineAnalyzer />)
    const addButton = screen.getByRole('button', { name: /\+ Agregar Producto/i })

    fireEvent.click(addButton)
    expect(screen.getByText('Producto 2')).toBeInTheDocument()

    const deleteButtons = screen.getAllByRole('button', { name: /Eliminar/i })
    fireEvent.click(deleteButtons[1])

    expect(screen.queryByText('Producto 2')).not.toBeInTheDocument()
    expect(screen.getByText('Producto 1')).toBeInTheDocument()
  })

  it('no muestra el botón eliminar cuando hay un solo producto', () => {
    render(<RulesEngineAnalyzer />)
    expect(screen.queryByRole('button', { name: /Eliminar/i })).not.toBeInTheDocument()
  })

  it('muestra error cuando no hay productos', async () => {
    const { container } = render(<RulesEngineAnalyzer />)
    const form = container.querySelector('form')

    fireEvent.submit(form)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Agregue al menos un producto')
    })
    expect(api.post).not.toHaveBeenCalled()
  })

  it('muestra error cuando el primer producto no tiene código TARIC', async () => {
    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')

    // Dejar el taricCode vacío (valor por defecto)
    expect(taricInput.value).toBe('')

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Agregue al menos un producto')
    })
    expect(api.post).not.toHaveBeenCalled()
  })

  // Jenifer (UAT 17/11/2026): cerezas de Chile con arancel 12 % e IVA 21 % fijos.
  it('muestra el IVA de la AEAT, la opción con preferencia y la fuente de los tipos', async () => {
    api.post.mockResolvedValue({ data: { success: true, data: {
      summary: { eligible: true, alerts: [], warnings: [], recommendations: [] },
      taxes: { tariff: 120, vat: { rate: 0.04, amount: 44.8 }, total: 164.8, fuente: 'AEAT',
        conPreferencia: { tariff: 0, vat: 40, total: 40, medidas: ['142-PREF'] } },
      quotas: [], documentation: []
    } } })
    const { container } = render(<RulesEngineAnalyzer />)
    fireEvent.change(container.querySelector('input[placeholder="Código TARIC"]'), { target: { value: '0809290000' } })
    fireEvent.submit(container.querySelector('form'))

    expect(await screen.findByText('IVA (4%):')).toBeInTheDocument()
    expect(screen.getByTestId('con-preferencia')).toHaveTextContent('Total 40.00 EUR')
    expect(screen.getByTestId('con-preferencia')).toHaveTextContent('142-PREF')
    expect(screen.getByTestId('fuente-tipos')).toHaveTextContent('Arancel Integrado de la AEAT')
  })

  it('un código que no está en la AEAT da un total estimado y dice el motivo', async () => {
    api.post.mockResolvedValue({ data: { success: true, data: {
      summary: { eligible: true, alerts: [], warnings: [], recommendations: [] },
      taxes: { tariff: 120, vat: { rate: 0.21, amount: 235.2 }, total: 355.2, fuente: 'estimado', estimados: [{ taricCode: '08092900', motivo: 'codigo' }] },
      quotas: [], documentation: []
    } } })
    const { container } = render(<RulesEngineAnalyzer />)
    fireEvent.change(container.querySelector('input[placeholder="Código TARIC"]'), { target: { value: '08092900' } })
    fireEvent.submit(container.querySelector('form'))
    expect(await screen.findByText('TOTAL estimado:')).toBeInTheDocument()
    expect(screen.getByTestId('fuente-tipos')).toHaveTextContent('08092900: no figura en el Arancel Integrado')
  })

  it('un arancel que no es un porcentaje se enseña como pendiente y el total como provisional', async () => {
    api.post.mockResolvedValue({ data: { success: true, data: {
      summary: { eligible: true, alerts: [], warnings: [], recommendations: [] },
      taxes: { tariff: 0, vat: { rate: 0.1, amount: 100 }, total: 100, fuente: 'AEAT', pendientes: [{ taricCode: '1701991000', derecho: '41,900 EUR / QN' }] },
      quotas: [], documentation: []
    } } })
    const { container } = render(<RulesEngineAnalyzer />)
    fireEvent.change(container.querySelector('input[placeholder="Código TARIC"]'), { target: { value: '1701991000' } })
    fireEvent.submit(container.querySelector('form'))

    expect(await screen.findByText('TOTAL provisional:')).toBeInTheDocument()
    expect(screen.getByTestId('arancel-pendiente')).toHaveTextContent('1701991000: 41,900 EUR / QN')
  })

  it('realiza el análisis exitosamente con respuesta success:true', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: [],
            recommendations: []
          },
          taxes: {
            tariff: 100,
            vat: { rate: 0.21, amount: 21 },
            total: 121
          },
          quotas: [],
          documentation: []
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/rules/analyze', expect.objectContaining({
        type: 'import',
        originCountry: 'CN',
        destinationCountry: 'ES',
        goods: expect.arrayContaining([
          expect.objectContaining({
            taricCode: '1234567890',
            quantity: 0,
            customsValue: 0
          })
        ])
      }), { timeout: 90000 })
    })

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Análisis completado')
    })

    expect(screen.getByText('Resumen del Análisis')).toBeInTheDocument()
    expect(screen.getByText('Operación Elegible')).toBeInTheDocument()
  })

  it('muestra error cuando la respuesta tiene success:false', async () => {
    const mockResponse = {
      data: {
        success: false,
        error: 'Error de validación'
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Error de validación')
    })
  })

  it('muestra error genérico cuando la respuesta tiene success:false sin mensaje', async () => {
    const mockResponse = {
      data: {
        success: false
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Error en el análisis')
    })
  })

  it('maneja errores de red con catch', async () => {
    api.post.mockRejectedValue(new Error('Network error'))

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Error al analizar operación')
    })
  })

  it('deshabilita el botón mientras está analizando', async () => {
    // Promesa que no resuelve durante la aserción: el estado analyzing se mantiene estable
    let resolvePost
    api.post.mockImplementation(() => new Promise(resolve => { resolvePost = resolve }))

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const submitButton = screen.getByRole('button', { name: /Analizar Operación/i })
    expect(submitButton).not.toBeDisabled()

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Analizando...')).toBeInTheDocument()
    })

    const disabledButton = screen.getByRole('button', { name: /Analizando.../i })
    expect(disabledButton).toBeDisabled()

    // Resolver para no dejar la promesa colgada tras la aserción
    resolvePost({ data: { success: true, data: { summary: { eligible: true, alerts: [], warnings: [], recommendations: [] }, taxes: { total: 0 } } } })
    await waitFor(() => expect(screen.queryByText('Analizando...')).not.toBeInTheDocument())
  })

  it('renderiza operación con restricciones (eligible:false)', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: false,
            alerts: [],
            warnings: [],
            recommendations: []
          },
          taxes: {
            tariff: 100,
            total: 100
          }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(api.post).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(screen.getByText('Operación con Restricciones')).toBeInTheDocument()
    })
  })

  it('renderiza alertas con severidad critical', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [
              { severity: 'critical', code: 'CRIT-001', message: 'Error crítico' }
            ],
            warnings: [],
            recommendations: []
          },
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Error crítico')).toBeInTheDocument()
    })

    const alertContainer = screen.getByText('Error crítico').parentElement.parentElement
    expect(alertContainer.className).toContain('text-red-600')
    expect(alertContainer.className).toContain('bg-red-50')
  })

  it('renderiza alertas con severidad high', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [
              { severity: 'high', code: 'HIGH-001', message: 'Alerta alta' }
            ],
            warnings: [],
            recommendations: []
          },
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Alerta alta')).toBeInTheDocument()
    })

    const alertContainer = screen.getByText('Alerta alta').parentElement.parentElement
    expect(alertContainer.className).toContain('text-orange-600')
    expect(alertContainer.className).toContain('bg-orange-50')
  })

  it('renderiza alertas con severidad medium', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [
              { severity: 'medium', code: 'MED-001', message: 'Alerta media' }
            ],
            warnings: [],
            recommendations: []
          },
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Alerta media')).toBeInTheDocument()
    })

    const alertContainer = screen.getByText('Alerta media').parentElement.parentElement
    expect(alertContainer.className).toContain('text-yellow-600')
    expect(alertContainer.className).toContain('bg-yellow-50')
  })

  it('renderiza alertas con severidad default (low/unknown)', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [
              { severity: 'low', code: 'LOW-001', message: 'Alerta baja' }
            ],
            warnings: [],
            recommendations: []
          },
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Alerta baja')).toBeInTheDocument()
    })

    const alertContainer = screen.getByText('Alerta baja').parentElement.parentElement
    expect(alertContainer.className).toContain('text-gray-600')
    expect(alertContainer.className).toContain('bg-gray-50')
  })

  it('renderiza warnings', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: [
              { code: 'WARN-001', message: 'Advertencia importante' }
            ],
            recommendations: []
          },
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Advertencia importante')).toBeInTheDocument()
    })

    // El `code` es un identificador interno en ingles (NO_AGREEMENTS, SANCTIONS...):
    // la agente no tiene que verlo.
    expect(screen.getByText('Advertencia importante')).toHaveClass('font-medium')
    expect(screen.queryByText('WARN-001')).not.toBeInTheDocument()
  })

  it('renderiza impuestos con tarifa', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: [],
            recommendations: []
          },
          taxes: {
            tariff: 250.50,
            total: 250.50
          }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Impuestos y Aranceles')).toBeInTheDocument()
      expect(screen.getByText('Arancel:')).toBeInTheDocument()
    })

    const allElements = screen.getAllByText('250.50 EUR')
    expect(allElements.length).toBeGreaterThan(0)
  })

  it('renderiza IVA con tasa y cantidad', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: [],
            recommendations: []
          },
          taxes: {
            vat: {
              rate: 0.21,
              amount: 210
            },
            total: 210
          }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText(/IVA \(21%\)/i)).toBeInTheDocument()
    })

    const allVatElements = screen.getAllByText('210.00 EUR')
    expect(allVatElements.length).toBeGreaterThan(0)
  })

  it('renderiza impuestos especiales cuando son aplicables', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: [],
            recommendations: []
          },
          taxes: {
            excise: {
              applicable: true,
              amount: 50
            },
            total: 50
          }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Impuestos Especiales:')).toBeInTheDocument()
    })

    const allExciseElements = screen.getAllByText('50.00 EUR')
    expect(allExciseElements.length).toBeGreaterThan(0)
  })

  it('no renderiza impuestos especiales cuando no son aplicables', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: [],
            recommendations: []
          },
          taxes: {
            excise: {
              applicable: false,
              amount: 0
            },
            total: 0
          }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Impuestos y Aranceles')).toBeInTheDocument()
    })

    expect(screen.queryByText('Impuestos Especiales:')).not.toBeInTheDocument()
  })

  it('renderiza recomendaciones con acción', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: []
          },
          recommendations: [
            {
              message: 'Considere usar el régimen simplificado',
              action: 'Consulte con su agente aduanal'
            }
          ],
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Recomendaciones')).toBeInTheDocument()
      expect(screen.getByText('Considere usar el régimen simplificado')).toBeInTheDocument()
      expect(screen.getByText(/→ Consulte con su agente aduanal/i)).toBeInTheDocument()
    })
  })

  it('renderiza recomendaciones sin acción', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: []
          },
          recommendations: [
            {
              message: 'Verificar documentación'
            }
          ],
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Verificar documentación')).toBeInTheDocument()
    })
  })

  /**
   * Los tres tests de contingentes fijaban el contrato anterior: `Q001` con
   * `duty.savings: 0.5` pintado como "Ahorro: 50.00% del arancel" y un
   * `available` booleano cuyo `false` se rotulaba "Agotado". Ni el numero de
   * orden existia ni el motor tiene el tipo dentro del contingente (esta en la
   * medida de TARIC del codigo y el origen concretos), asi que ese 50% era una
   * cifra inventada que el test daba por buena.
   */
  const analisisConContingente = (quota) => ({
    data: {
      success: true,
      data: {
        summary: { eligible: true, alerts: [], warnings: [], recommendations: [] },
        taxes: { total: 0 },
        quotas: [quota]
      }
    }
  })

  const analizar = () => {
    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '0302410000' } })
    fireEvent.submit(container.querySelector('form'))
  }

  it('presenta el contingente con el saldo fechado y sin cifrar ahorro', async () => {
    api.post.mockResolvedValue(analisisConContingente({
      orderNumber: '090006',
      origins: 'ERGA OMNES',
      product: '0302410000',
      available: true,
      volume: { syncedAt: '2026-08-10T06:00:00.000Z', utilizationPercent: 17.53 }
    }))

    analizar()

    await waitFor(() => {
      expect(screen.getByText('Contingentes Disponibles')).toBeInTheDocument()
    })
    expect(screen.getByText('ERGA OMNES')).toBeInTheDocument()
    expect(screen.getByText(/Orden: 090006/i)).toBeInTheDocument()
    expect(screen.getByText('Saldo suficiente')).toBeInTheDocument()
    expect(screen.getByText(/Saldo consultado el/i)).toBeInTheDocument()
    expect(screen.queryByText(/Ahorro/i)).not.toBeInTheDocument()
  })

  it('el saldo insuficiente no se confunde con el que no se pudo comparar', async () => {
    api.post.mockResolvedValue(analisisConContingente({
      orderNumber: '090006',
      product: '0302410000',
      available: false,
      volume: { syncedAt: '2026-08-10T06:00:00.000Z' }
    }))

    analizar()

    await waitFor(() => {
      expect(screen.getByText('Saldo insuficiente')).toBeInTheDocument()
    })
    expect(screen.queryByText('Saldo sin comprobar')).not.toBeInTheDocument()
  })

  it('un saldo que no se puede comparar no se pinta como agotado', async () => {
    // 090101 publica el saldo en EURO: comparar kg con EURO no se puede, y eso
    // es `available: null`. Antes ese caso se rotulaba "Agotado", un veredicto
    // que nadie habia emitido.
    api.post.mockResolvedValue(analisisConContingente({
      orderNumber: '090101',
      product: '0302410000',
      available: null,
      volume: { syncedAt: null }
    }))

    analizar()

    await waitFor(() => {
      expect(screen.getByText('Saldo sin comprobar')).toBeInTheDocument()
    })
    expect(screen.queryByText('Agotado')).not.toBeInTheDocument()
    expect(screen.queryByText('Saldo insuficiente')).not.toBeInTheDocument()
    // Sin fecha de sincronizacion se dice que no la hay, no se omite el aviso.
    expect(screen.getByText(/Saldo sin fecha de consulta registrada/i)).toBeInTheDocument()
  })

  it('avisa en la tarjeta cuando el contingente coincide solo por prefijo', async () => {
    // 090101 esta definido en `5007201110`, `5007201910`... y se localiza por
    // prefijo desde `5007200000`. En la tarjeta se veia igual que una coincidencia
    // exacta: "Contingentes Disponibles" con el numero de orden, sin decir que
    // puede no cubrir la subdivision concreta que se declara.
    api.post.mockResolvedValue(analisisConContingente({
      orderNumber: '090101',
      product: '5007200000',
      available: null,
      codeMatch: 'prefijo',
      taricCodes: ['5007201110', '5007201910'],
      volume: { syncedAt: '2026-08-10T06:00:00.000Z' }
    }))

    analizar()

    await waitFor(() => {
      expect(screen.getByText(/Orden: 090101/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/no esta definido para el codigo consultado/i)).toBeInTheDocument()
    expect(screen.getByText(/5007201110/)).toBeInTheDocument()
  })

  it('no pone el aviso de prefijo cuando la coincidencia es exacta', async () => {
    api.post.mockResolvedValue(analisisConContingente({
      orderNumber: '090006',
      product: '0302410000',
      available: true,
      codeMatch: 'exacta',
      taricCodes: ['0302410000'],
      volume: { syncedAt: '2026-08-10T06:00:00.000Z' }
    }))

    analizar()

    await waitFor(() => {
      expect(screen.getByText(/Orden: 090006/i)).toBeInTheDocument()
    })
    expect(screen.queryByText(/no esta definido para el codigo consultado/i)).not.toBeInTheDocument()
  })

  it('renderiza documentación requerida como strings', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: [],
            recommendations: []
          },
          taxes: { total: 0 },
          documentation: [
            'Certificado de origen',
            'Factura comercial',
            'Documento de transporte'
          ]
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Documentación Requerida')).toBeInTheDocument()
      expect(screen.getByText('Certificado de origen')).toBeInTheDocument()
      expect(screen.getByText('Factura comercial')).toBeInTheDocument()
      expect(screen.getByText('Documento de transporte')).toBeInTheDocument()
    })
  })

  it('renderiza documentación como objetos con type', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: {
            eligible: true,
            alerts: [],
            warnings: [],
            recommendations: []
          },
          taxes: { total: 0 },
          documentation: [
            { type: 'Certificado sanitario' },
            { name: 'Permiso de importación' }
          ]
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Certificado sanitario')).toBeInTheDocument()
      expect(screen.getByText('Permiso de importación')).toBeInTheDocument()
    })
  })

  it('convierte cantidad y valor a números en el payload', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: { eligible: true, alerts: [], warnings: [], recommendations: [] },
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    const quantityInput = container.querySelector('input[placeholder="Cantidad"]')
    const valueInput = container.querySelector('input[placeholder="Valor aduanero (EUR)"]')

    fireEvent.change(taricInput, { target: { value: '1234567890' } })
    fireEvent.change(quantityInput, { target: { value: '50' } })
    fireEvent.change(valueInput, { target: { value: '2500.75' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/rules/analyze', expect.objectContaining({
        goods: expect.arrayContaining([
          expect.objectContaining({
            taricCode: '1234567890',
            quantity: 50,
            customsValue: 2500.75
          })
        ])
      }), { timeout: 90000 })
    })
  })

  it('convierte valores no numéricos a 0', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: { eligible: true, alerts: [], warnings: [], recommendations: [] },
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    const quantityInput = container.querySelector('input[placeholder="Cantidad"]')
    const valueInput = container.querySelector('input[placeholder="Valor aduanero (EUR)"]')

    fireEvent.change(taricInput, { target: { value: '1234567890' } })
    fireEvent.change(quantityInput, { target: { value: '' } })
    fireEvent.change(valueInput, { target: { value: 'abc' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/rules/analyze', expect.objectContaining({
        goods: expect.arrayContaining([
          expect.objectContaining({
            quantity: 0,
            customsValue: 0
          })
        ])
      }), { timeout: 90000 })
    })
  })

  it('maneja múltiples productos con valores mixtos', async () => {
    const mockResponse = {
      data: {
        success: true,
        data: {
          summary: { eligible: true, alerts: [], warnings: [], recommendations: [] },
          taxes: { total: 0 }
        }
      }
    }
    api.post.mockResolvedValue(mockResponse)

    const { container } = render(<RulesEngineAnalyzer />)

    // Agregar segundo producto
    const addButton = screen.getByRole('button', { name: /\+ Agregar Producto/i })
    fireEvent.click(addButton)

    const allTaricInputs = container.querySelectorAll('input[placeholder="Código TARIC"]')
    const allQuantityInputs = container.querySelectorAll('input[placeholder="Cantidad"]')

    fireEvent.change(allTaricInputs[0], { target: { value: '1111111111' } })
    fireEvent.change(allQuantityInputs[0], { target: { value: '10' } })

    fireEvent.change(allTaricInputs[1], { target: { value: '2222222222' } })
    fireEvent.change(allQuantityInputs[1], { target: { value: '20' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/rules/analyze', expect.objectContaining({
        goods: [
          expect.objectContaining({
            taricCode: '1111111111',
            quantity: 10
          }),
          expect.objectContaining({
            taricCode: '2222222222',
            quantity: 20
          })
        ]
      }), { timeout: 90000 })
    })
  })

  it('limpia el análisis previo al enviar nuevo formulario', async () => {
    const mockResponse1 = {
      data: {
        success: true,
        data: {
          summary: { eligible: true, alerts: [], warnings: [], recommendations: [] },
          taxes: { total: 100 }
        }
      }
    }

    const mockResponse2 = {
      data: {
        success: true,
        data: {
          summary: { eligible: false, alerts: [], warnings: [], recommendations: [] },
          taxes: { total: 200 }
        }
      }
    }

    api.post.mockResolvedValueOnce(mockResponse1)

    const { container } = render(<RulesEngineAnalyzer />)
    const taricInput = container.querySelector('input[placeholder="Código TARIC"]')
    fireEvent.change(taricInput, { target: { value: '1234567890' } })

    const form = container.querySelector('form')
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Operación Elegible')).toBeInTheDocument()
    })

    // Segundo análisis
    api.post.mockResolvedValueOnce(mockResponse2)
    fireEvent.submit(form)

    // Durante el análisis, el panel de resultados desaparece
    await waitFor(() => {
      expect(screen.queryByText('Operación Elegible')).not.toBeInTheDocument()
    })

    // Al completar, muestra el nuevo resultado
    await waitFor(() => {
      expect(screen.getByText('Operación con Restricciones')).toBeInTheDocument()
    })
  })
})
