import { describe, test, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import MedidasAeat, { preferenciaElegida } from './MedidasAeat'
import { classificationAPI } from '../../services/api'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts) => (opts ? `${key}:${JSON.stringify(opts)}` : key) })
}))
vi.mock('../../services/api', () => ({ classificationAPI: { aeatTariff: vi.fn() } }))

// Respuesta real del backend para 6302210089 con origen China (16/11/2026), resumida.
const RESPUESTA = {
  existe: true,
  codigo: '6302210089',
  areaGeografica: 'CN',
  fechaConsulta: '16-11-2026',
  descripcion: 'Las demás',
  url: 'https://www1.agenciatributaria.gob.es/wlpl/inwinvoc/es.aeat.dit.adu.adta.trans.bdm.TtCodNomIntQue',
  medidas: [
    { codigo: '103-APPL', tipo: 'ue', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Derecho terceros países', derecho: '12,000%', documentos: [] },
    {
      codigo: '107-LVC', tipo: 'ue', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Derechos de aduana para envíos de escaso valor', derecho: '3,000 EUR',
      documentos: [{ codigo: 'C127', descripcion: 'Identificador del producto comercial' }]
    },
    {
      codigo: 'COM-COMER', tipo: 'nacional', areaGeografica: 'TODOS ERGA OMNES',
      descripcion: 'DOCUMENTO DE CONTROL COMERCIO SEGURIDAD DE LOS PRODUCTOS. REAL DECRETO 330/2008',
      exclusiones: 'Noruega (NO), Turquía (TR)', documentos: []
    },
    { codigo: 'IVA-IVA', tipo: 'iva', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Impuesto del Valor Añadido', derecho: '21,000%', documentos: [] }
  ]
}

const consultar = () => fireEvent.click(screen.getByRole('button', { name: 'classification.aeat.consult' }))

describe('MedidasAeat', () => {
  beforeEach(() => vi.clearAllMocks())

  test('no consulta la AEAT hasta que se pulsa el botón', () => {
    render(<MedidasAeat code="6302210089" origin="CN" />)
    expect(classificationAPI.aeatTariff).not.toHaveBeenCalled()
  })

  test('muestra las medidas agrupadas: IVA, controles nacionales y medidas de la UE', async () => {
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: RESPUESTA } })
    render(<MedidasAeat code="6302210089" origin="CN" />)
    consultar()

    const iva = await screen.findByRole('region', { name: 'classification.aeat.groupTax' })
    expect(within(iva).getByText('Impuesto del Valor Añadido')).toBeInTheDocument()
    expect(within(iva).getByText('21,000%')).toBeInTheDocument()

    const nacional = screen.getByRole('region', { name: 'classification.aeat.groupNational' })
    expect(within(nacional).getByText(/REAL DECRETO 330\/2008/)).toBeInTheDocument()
    expect(within(nacional).getByText('Noruega (NO), Turquía (TR)')).toBeInTheDocument()

    const ue = screen.getByRole('region', { name: 'classification.aeat.groupUe' })
    expect(within(ue).getByText('12,000%')).toBeInTheDocument()
    expect(within(ue).getByText('C127')).toBeInTheDocument()

    expect(classificationAPI.aeatTariff).toHaveBeenCalledWith('6302210089', 'CN')
    expect(screen.getByRole('link', { name: 'classification.aeat.openAeat' })).toHaveAttribute('href', RESPUESTA.url)
  })

  test('sin origen indica que la consulta es para todos los terceros países', async () => {
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: { ...RESPUESTA, areaGeografica: '1011' } } })
    render(<MedidasAeat code="6302210089" />)
    consultar()
    expect(await screen.findByText(/classification\.aeat\.ergaOmnes/)).toBeInTheDocument()
  })

  test('si la AEAT no tiene el código lo dice', async () => {
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: { ...RESPUESTA, existe: false, medidas: [] } } })
    render(<MedidasAeat code="6302219000" />)
    consultar()
    expect(await screen.findByText('classification.aeat.notFound')).toBeInTheDocument()
  })

  test('muestra el error del servidor si la consulta falla', async () => {
    classificationAPI.aeatTariff.mockRejectedValue({ response: { data: { error: 'No se pudo consultar el Arancel Integrado de la AEAT' } } })
    render(<MedidasAeat code="6302210089" />)
    consultar()
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo consultar el Arancel Integrado de la AEAT')
  })

  describe('contraste con los datos del expediente', () => {
    test('avisa si el arancel y el IVA del expediente no coinciden con la AEAT', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: RESPUESTA } })
      render(<MedidasAeat code="6302210089" origin="CN" compare={{ dutyRate: 8, vatRate: 10 }} />)
      consultar()

      const avisos = await screen.findAllByRole('status')
      expect(avisos.map((a) => a.textContent)).toEqual([
        'classification.aeat.dutyMismatch:{"expediente":8,"aeat":12}',
        'classification.aeat.vatMismatch:{"expediente":10,"aeat":21}'
      ])
    })

    test('si coinciden lo confirma', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: RESPUESTA } })
      render(<MedidasAeat code="6302210089" origin="CN" compare={{ dutyRate: 12, vatRate: 21 }} />)
      consultar()
      expect(await screen.findByText('classification.aeat.ratesMatch')).toBeInTheDocument()
      expect(screen.queryByText(/Mismatch/)).not.toBeInTheDocument()
    })

    test('un arancel preferencial del origen no se marca como error, se explica', async () => {
      const conPreferencia = {
        ...RESPUESTA,
        areaGeografica: 'VN',
        medidas: [
          ...RESPUESTA.medidas,
          { codigo: '142-PREF', tipo: 'ue', areaGeografica: 'VN Vietnam', descripcion: 'Preferencias arancelarias', derecho: '0%', documentos: [] }
        ]
      }
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: conPreferencia } })
      render(<MedidasAeat code="6302210089" origin="VN" compare={{ dutyRate: 0, vatRate: 21 }} />)
      consultar()
      expect(await screen.findByText('classification.aeat.dutyPreference:{"aeat":0,"general":12}')).toBeInTheDocument()
      expect(screen.queryByText(/dutyMismatch/)).not.toBeInTheDocument()
    })

    test('sin datos del expediente no compara', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: RESPUESTA } })
      render(<MedidasAeat code="6302210089" origin="CN" />)
      consultar()
      await screen.findByRole('region', { name: 'classification.aeat.groupTax' })
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(screen.queryByText('classification.aeat.ratesMatch')).not.toBeInTheDocument()
    })
  })

  describe('usar los datos de la AEAT en la partida', () => {
    test('con diferencias ofrece usar el arancel general y el IVA de la AEAT', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: RESPUESTA } })
      const onApply = vi.fn()
      render(<MedidasAeat code="6302210089" origin="CN" compare={{ dutyRate: 8, vatRate: 21 }} onApply={onApply} />)
      consultar()

      fireEvent.click(await screen.findByRole('button', { name: 'classification.aeat.useAeat:{"arancel":12,"iva":21}' }))
      expect(onApply).toHaveBeenCalledWith(undefined)
    })

    test('ofrece la preferencia del origen como opción aparte', async () => {
      const conPreferencia = {
        ...RESPUESTA,
        areaGeografica: 'VN',
        medidas: [...RESPUESTA.medidas, { codigo: '142-PREF', tipo: 'ue', areaGeografica: 'VN Vietnam', descripcion: 'Preferencias', derecho: '0%', documentos: [] }]
      }
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: conPreferencia } })
      const onApply = vi.fn()
      render(<MedidasAeat code="6302210089" origin="VN" compare={{ dutyRate: 12, vatRate: 21 }} onApply={onApply} />)
      consultar()

      fireEvent.click(await screen.findByRole('button', { name: 'classification.aeat.usePreference:{"medida":"142-PREF","arancel":0}' }))
      expect(onApply).toHaveBeenCalledWith('142-PREF')
    })

    test('ofrece la preferencia del grupo de países que da el servidor (SPG; 3ce063)', async () => {
      const grupo = 'SPGL SPG - Régimen general'
      classificationAPI.aeatTariff.mockResolvedValue({ data: { data: {
        ...RESPUESTA, areaGeografica: 'KE', preferencias: [{ codigo: '142-PREF', tipo: 0 }, { codigo: '142-PREF', tipo: 6.9, grupo, spg: true }]
      } } })
      const onApply = vi.fn()
      render(<MedidasAeat code="6302210089" origin="KE" compare={{ dutyRate: 12, vatRate: 21 }} onApply={onApply} />)
      consultar()

      fireEvent.click(await screen.findByRole('button', { name: /usePreference.*SPGL SPG - Régimen general.*6.9/ }))
      expect(onApply).toHaveBeenCalledWith('142-PREF', grupo)
      expect(screen.getAllByRole('button', { name: /usePreference/ })).toHaveLength(2)
    })

    test('si ya coinciden y no hay preferencia no ofrece nada', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: RESPUESTA } })
      render(<MedidasAeat code="6302210089" origin="CN" compare={{ dutyRate: 12, vatRate: 21 }} onApply={vi.fn()} />)
      consultar()
      await screen.findByText('classification.aeat.ratesMatch')
      expect(screen.queryByRole('button', { name: /useAeat|usePreference/ })).not.toBeInTheDocument()
    })

    test('sin onApply (Clasificación TARIC) no hay botones de usar', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: RESPUESTA } })
      render(<MedidasAeat code="6302210089" origin="CN" compare={{ dutyRate: 8, vatRate: 21 }} />)
      consultar()
      await screen.findAllByRole('status')
      expect(screen.queryByRole('button', { name: /useAeat/ })).not.toBeInTheDocument()
    })
  })

  describe('derechos antidumping y adicionales', () => {
    const ANTIDUMPING = {
      ...RESPUESTA,
      medidas: [...RESPUESTA.medidas, { codigo: '552-DUMPD', tipo: 'ue', areaGeografica: 'CN China', descripcion: 'Derecho antidumping definitivo', derecho: '40,800%', detalle: 'Código adicional: C999', documentos: [] }]
    }

    test('con un antidumping no confirma que los tipos coinciden: avisa del derecho adicional', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: ANTIDUMPING } })
      render(<MedidasAeat code="3907300080" origin="CN" compare={{ dutyRate: 12, vatRate: 21 }} />)
      consultar()

      expect(await screen.findByText('classification.aeat.tradeDefence:{"medidas":"552-DUMPD (40,800%)"}')).toHaveAttribute('role', 'status')
      expect(screen.queryByText('classification.aeat.ratesMatch')).not.toBeInTheDocument()
      expect(screen.getByText('Código adicional: C999')).toBeInTheDocument()
    })

    test('un antidumping sin tipo propio dice de qué depende y el aviso no se repite (H1-54)', async () => {
      const base = { ...ANTIDUMPING.medidas.at(-1), derecho: undefined }
      const medidas = [...ANTIDUMPING.medidas,
        { ...base, detalle: 'C.Adic.: 89LO', condiciones: [{ documento: 'D008', derecho: '17,300%' }, { derecho: '33,000%' }] },
        { ...base, detalle: 'C.Adic.: 89LT' }]
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: { ...ANTIDUMPING, medidas } } })
      render(<MedidasAeat code="3907300080" origin="CN" />)
      consultar()

      const aviso = await screen.findByText(/classification.aeat.tradeDefence/)
      expect(aviso.textContent.match(/552-DUMPD/g)).toHaveLength(2)
      expect(aviso).toHaveTextContent('89LO, 89LT')
      expect(screen.getByText('classification.aeat.dutyWithDocument:{"documento":"D008","derecho":"17,300%"}; classification.aeat.dutyWithoutDocument:{"derecho":"33,000%"}')).toBeInTheDocument()
      expect(screen.getByText('classification.aeat.dutyNotPublished')).toBeInTheDocument()
    })

    test('varios tipos del mismo antidumping (por empresa) se enseñan todos', async () => {
      const otro = { ...ANTIDUMPING.medidas.at(-1), derecho: '17,300%', detalle: 'Código adicional: 89AB' }
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: { ...ANTIDUMPING, medidas: [...ANTIDUMPING.medidas, otro] } } })
      render(<MedidasAeat code="3907300080" origin="CN" />)
      consultar()
      const ue = await screen.findByRole('region', { name: 'classification.aeat.groupUe' })
      expect(within(ue).getByText('40,800%')).toBeInTheDocument()
      expect(within(ue).getByText('17,300%')).toBeInTheDocument()
    })
  })

  describe('exportación', () => {
    const EXPORTACION = {
      ...RESPUESTA,
      operacion: 'export',
      areaGeografica: 'CH',
      medidasDeImportacion: 4,
      medidas: [{ codigo: 'SVX-SOVEX', tipo: 'nacional', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'Inspección SOIVRE a la exportación', documentos: [] }]
    }

    test('consulta el país de destino y no compara ni ofrece usar aranceles', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: EXPORTACION } })
      render(<MedidasAeat code="0810100000" origin="ES" operation="export" destination="CH" compare={{ dutyRate: 8, vatRate: 21 }} onApply={vi.fn()} />)
      consultar()

      expect(await screen.findByText('Inspección SOIVRE a la exportación')).toBeInTheDocument()
      expect(classificationAPI.aeatTariff).toHaveBeenCalledWith('0810100000', undefined, { operation: 'export', destination: 'CH' })
      expect(screen.getByText('classification.aeat.metaExport:{"fecha":"16-11-2026","destino":"CH"}')).toBeInTheDocument()
      expect(screen.getByText('classification.aeat.exportOnly:{"count":4}')).toBeInTheDocument()
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(screen.queryByText('classification.aeat.ratesMatch')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /useAeat|usePreference/ })).not.toBeInTheDocument()
    })

    test('sin medidas lo dice y no enseña un error', async () => {
      classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: { ...EXPORTACION, medidas: [], medidasDeImportacion: 0 } } })
      render(<MedidasAeat code="0810100000" operation="export" destination="CH" />)
      consultar()
      expect(await screen.findByText('classification.aeat.noExportMeasures')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  test('en una importación sin medidas para el país lo dice y no confirma los tipos', async () => {
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: { ...RESPUESTA, areaGeografica: 'ES', medidas: [] } } })
    render(<MedidasAeat code="6302210089" origin="ES" compare={{ dutyRate: 12, vatRate: 21 }} />)
    consultar()
    expect(await screen.findByText('classification.aeat.noMeasures')).toBeInTheDocument()
    expect(screen.queryByText('classification.aeat.ratesMatch')).not.toBeInTheDocument()
  })

  test('con autoLoad consulta sola al abrirse y un fallo no salta como alerta', async () => {
    classificationAPI.aeatTariff.mockRejectedValue({ response: { data: { error: 'No se pudo consultar el Arancel Integrado de la AEAT' } } })
    render(<MedidasAeat code="6302210089" origin="CN" autoLoad />)
    expect(await screen.findByText('No se pudo consultar el Arancel Integrado de la AEAT')).toBeInTheDocument()
    expect(classificationAPI.aeatTariff).toHaveBeenCalledWith('6302210089', 'CN')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('sin arancel en la partida no dice que coincide: avisa y ofrece aplicar el general (H1-01)', async () => {
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: RESPUESTA } })
    const onApply = vi.fn()
    render(<MedidasAeat code="6302210089" origin="CN" compare={{ vatRate: 21 }} onApply={onApply} />)
    consultar()

    expect(await screen.findByText('classification.aeat.dutyMissing:{"aeat":12}')).toBeInTheDocument()
    expect(screen.queryByText('classification.aeat.ratesMatch')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /classification.aeat.useAeat/ }))
    expect(onApply).toHaveBeenCalledWith(undefined)
  })

  test('un derecho que no es un porcentaje se dice (H1-17)', async () => {
    const medidas = RESPUESTA.medidas.map((m) => (m.codigo === '103-APPL' ? { ...m, derecho: '75,000 EUR/100 kg' } : m))
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: { ...RESPUESTA, medidas } } })
    render(<MedidasAeat code="0808108010" origin="CN" compare={{ vatRate: 21 }} />)
    consultar()

    expect(await screen.findByText(/classification.aeat.dutySpecific:.*75,000 EUR\/100 kg/)).toBeInTheDocument()
  })

  test('con una preferencia aplicada se puede volver al arancel general (H1-12)', async () => {
    const medidas = [...RESPUESTA.medidas, { codigo: '142-PREF', tipo: 'ue', areaGeografica: 'CN China', descripcion: 'Preferencia', derecho: '0,000%', documentos: [] }]
    classificationAPI.aeatTariff.mockResolvedValue({ data: { success: true, data: { ...RESPUESTA, medidas } } })
    render(<MedidasAeat code="6302210089" origin="CN" compare={{ dutyRate: 0, vatRate: 21 }} onApply={vi.fn()} />)
    consultar()

    expect(await screen.findByRole('button', { name: /classification.aeat.useAeat/ })).toBeInTheDocument()
  })

  describe('no dice que coincide sin comprobarlo (H1-17, H1-01)', () => {
    const con = (medidas) => classificationAPI.aeatTariff.mockResolvedValue({ data: { data: { ...RESPUESTA, medidas } } })
    const general = (derecho) => ({ codigo: '103-APPL', tipo: 'ue', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'x', derecho, documentos: [] })
    const iva = (derecho) => ({ codigo: 'IVA-IVA', tipo: 'iva', areaGeografica: 'TODOS ERGA OMNES', descripcion: 'IVA', derecho, documentos: [] })

    test('derecho por peso: avisa y no ofrece usarlo', async () => {
      con([general('124,500 EUR/100 KG'), iva('4,000%')])
      render(<MedidasAeat code="1509200010" compare={{ dutyRate: 0, vatRate: 4 }} onApply={vi.fn()} />)
      consultar()
      expect(await screen.findByText(/dutySpecific.*124,500 EUR\/100 KG/)).toBeInTheDocument()
      expect(screen.queryByText('classification.aeat.ratesMatch')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /useAeat/ })).not.toBeInTheDocument()
    })

    test.each([['124,500 EUR/100 KG'], ['12,000%']])('un 0 %% que nadie ha elegido no es una preferencia (general %s; H1-17)', async (derecho) => {
      const medidas = [general(derecho), iva('4,000%'), { codigo: '142-PREF', tipo: 'ue', areaGeografica: 'CN China', descripcion: 'Preferencia', derecho: '0%', documentos: [] }]
      con(medidas)
      const { unmount } = render(<MedidasAeat code="1509200010" compare={{ dutyRate: 0, vatRate: 4, preferenciaElegida: false }} onApply={vi.fn()} />)
      consultar()
      expect(await screen.findByText(/dutyPreferenceNotChosen/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /usePreference/ })).toBeInTheDocument()
      unmount()

      render(<MedidasAeat code="1509200010" compare={{ dutyRate: 0, vatRate: 4, preferenciaElegida: true }} onApply={vi.fn()} />)
      consultar()
      expect(await screen.findByText(/classification\.aeat\.dutyPreference/)).toBeInTheDocument()
      expect(screen.queryByText(/dutyPreferenceNotChosen/)).not.toBeInTheDocument()
    })

    test.each([
      [{ preference: '100' }, { dutyRate: 0 }, false],
      [undefined, { dutyRate: 0 }, false],
      [{ preference: '300' }, { dutyRate: 0 }, true],
      [{ preference: '100' }, { dutyRate: 0, aeatTariff: { medidaArancel: '142-PREF', dutyRate: 0 } }, true],
      [{ preference: '300' }, { dutyRate: 12, aeatTariff: { medidaArancel: '103-APPL', dutyRate: 12 } }, false],
      [{ preference: '100' }, { dutyRate: 5, aeatTariff: { medidaArancel: '142-PREF', dutyRate: 0 } }, false]
    ])('preferenciaElegida(%o, %o) -> %s', (declaration, good, esperado) => {
      expect(preferenciaElegida(declaration, good)).toBe(esperado)
    })

    test('partida sin arancel ni IVA: avisa y ofrece los de la AEAT', async () => {
      con([general('12,000%'), iva('10,000%')])
      render(<MedidasAeat code="6302100000" compare={{ dutyRate: undefined, vatRate: undefined }} onApply={vi.fn()} />)
      consultar()
      expect(await screen.findByText(/dutyMissing.*12/)).toBeInTheDocument()
      expect(screen.getByText(/vatMissing.*10/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /useAeat/ })).toBeInTheDocument()
      expect(screen.queryByText('classification.aeat.ratesMatch')).not.toBeInTheDocument()
    })
  })
})
