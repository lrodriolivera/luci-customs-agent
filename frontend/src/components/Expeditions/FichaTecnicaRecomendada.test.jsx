import { describe, test, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import FichaTecnicaRecomendada from './FichaTecnicaRecomendada'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k }) }))

const documentChecklist = [{ documentType: 'technical_sheet', required: false, received: false }]

describe('FichaTecnicaRecomendada (ce18d3)', () => {
  test('la recomienda mientras no esté subida', () => {
    const { rerender } = render(<FichaTecnicaRecomendada expedition={{ documentChecklist, documents: [] }} />)
    expect(screen.getByRole('note')).toHaveTextContent('technicalSheetRecommended')
    rerender(<FichaTecnicaRecomendada expedition={{ documentChecklist, documents: [{ type: 'technical_sheet' }] }} />)
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  test('no dice nada si el producto no la aconseja', () => {
    render(<FichaTecnicaRecomendada expedition={{ documentChecklist: [] }} />)
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })
})
