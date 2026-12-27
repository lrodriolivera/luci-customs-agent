import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'fs'
import SpecialRegimeDetail from './SpecialRegimeDetail'
import { specialRegimesAPI } from '../../services/api'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k }) }))
vi.mock('../../services/api', () => ({ specialRegimesAPI: { get: vi.fn() }, guaranteesAPI: {} }))

const abrir = () => render(
  <MemoryRouter initialEntries={['/special-regimes/r1']}>
    <Routes><Route path="/special-regimes/:id" element={<SpecialRegimeDetail />} /></Routes>
  </MemoryRouter>
)

describe('SpecialRegimeDetail', () => {
  beforeEach(() => vi.clearAllMocks())

  test('enseña el arancel con su tipo, el IVA y lo que no se ha podido calcular', async () => {
    specialRegimesAPI.get.mockResolvedValue({ data: { data: {
      reference: 'IP-2026-00001', regimeCode: '51', status: 'draft', deadlineDate: '2027-06-26T12:00:00Z',
      goods: [
        { _id: 'a', description: 'Tejido', taricCode: '5208110000', customsValue: 10000, suspendedDuties: { tariff: 800, vat: 2268, tariffRate: 8, vatRate: 21 } },
        { _id: 'b', description: 'Otro', taricCode: '9999999999', customsValue: 1, suspendedDuties: { pending: true, note: 'No está en el catálogo' } }
      ],
      totals: { customsValue: 10001, suspendedDuties: 800, suspendedVAT: 2268, totalGuaranteed: 3068 }
    } } })
    abrir()
    expect(await screen.findByText('IP-2026-00001')).toBeInTheDocument()
    expect(specialRegimesAPI.get).toHaveBeenCalledWith('r1')
    expect(screen.getByText('26/6/2027')).toBeInTheDocument()
    expect(screen.getByText(/800,00.*\(8 %\)/)).toBeInTheDocument()
    expect(screen.getByText('No está en el catálogo')).toBeInTheDocument()
    expect(screen.getByText('specialRegimes.totalWithVat')).toBeInTheDocument()
  })

  test('si no existe, enseña el motivo', async () => {
    specialRegimesAPI.get.mockRejectedValue({ response: { data: { error: 'Regimen no encontrado' } } })
    abrir()
    expect(await screen.findByRole('alert')).toHaveTextContent('Regimen no encontrado')
  })

  test('la ruta del detalle existe y el asistente llama a /api', () => {
    expect(readFileSync('src/App.jsx', 'utf8')).toMatch(/path="special-regimes\/:id"/)
    const api = readFileSync('src/services/api.js', 'utf8')
    expect(api).toContain("'/api/special-regimes/ai/advise'")
    expect(api).not.toContain("'/ai/special-regimes")
  })
})
