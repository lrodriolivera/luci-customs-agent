import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BuildingLibraryIcon, ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline'
import { classificationAPI } from '../../services/api'

// Codigo de la AEAT para "todos los terceros paises" (erga omnes).
const AREA_ERGA_OMNES = '1011'
// IVA que aplica el H1 a una partida sin tipo guardado.
const IVA_GENERAL = 21

// Orden en que se presentan: lo que mas pesa en la liquidacion y en el
// despacho (IVA, controles nacionales) antes que el detalle de la UE.
const GRUPOS = [
  { clave: 'groupTax', tipos: ['iva', 'igic'] },
  { clave: 'groupNational', tipos: ['nacional'] },
  { clave: 'groupUe', tipos: ['ue'] }
]

/** "12,000%" -> 12; sin porcentaje (EUR, unidades...) -> null. */
const porcentaje = (derecho) => {
  const m = String(derecho || '').match(/^\s*([\d.,]+)\s*%\s*$/)
  return m ? Number(m[1].replace(/\./g, '').replace(',', '.')) : null
}

/**
 * Derechos que se suman al arancel general: antidumping y compensatorios
 * (551-554) y adicionales con importe (695, 696). El contraste solo mira el
 * arancel general, asi que con ellos no se puede decir «coinciden».
 */
const derechosAdicionales = (datos) => (datos?.medidas || [])
  .filter((m) => /^55[1-4]/.test(m.codigo) || (/^69[56]/.test(m.codigo) && m.derecho))

/**
 * Tipo de un derecho adicional sin porcentaje propio: los que dependen de un
 * documento, o el aviso de que hay que consultarlo (H1-54). Null si no hace falta.
 */
const tipoCondicionado = (medida, t) => {
  if (medida.derecho || !/^55[1-4]/.test(medida.codigo)) return null
  if (!medida.condiciones?.length) return t('classification.aeat.dutyNotPublished')
  return medida.condiciones.map(({ documento, derecho }) => (documento
    ? t('classification.aeat.dutyWithDocument', { documento, derecho })
    : t('classification.aeat.dutyWithoutDocument', { derecho }))).join('; ')
}

/** Derechos adicionales del aviso; los que no tienen tipo propio, en una sola entrada por medida. */
const resumenAdicionales = (adicionales, t) => {
  const conTipo = adicionales.filter((m) => m.derecho).map((m) => `${m.codigo} (${m.derecho})`)
  const codigos = [...new Set(adicionales.filter((m) => !m.derecho).map((m) => m.codigo))]
  const sinTipo = codigos.map((codigo) => {
    const detalles = adicionales.filter((m) => m.codigo === codigo && !m.derecho && m.detalle)
      .map((m) => m.detalle.replace(/^[^:]*:\s*/, ''))
    return `${codigo} (${detalles.length > 0
      ? t('classification.aeat.conditionalCodes', { codigos: [...new Set(detalles)].join(', ') })
      : t('classification.aeat.conditional')})`
  })
  return [...new Set([...conTipo, ...sinTipo])].join(', ')
}

/** Arancel general (103), preferencias del origen e IVA segun la AEAT. */
function tiposAeat(datos) {
  const medidas = datos?.medidas || []
  const derechoGeneral = medidas.find((m) => m.codigo.startsWith('103'))?.derecho
  const general = porcentaje(derechoGeneral)
  return {
    general,
    // Derecho por peso o compuesto («124,500 EUR/100 KG»): no cabe en un porcentaje.
    generalNoPorcentual: derechoGeneral && general === null ? derechoGeneral : null,
    // El servidor las da ya resueltas, tambien las de grupos de paises (SPG…).
    preferencias: datos?.preferencias || medidas
      .filter((m) => /^1\d\d/.test(m.codigo) && !m.codigo.startsWith('103') && datos.areaGeografica && m.areaGeografica?.startsWith(datos.areaGeografica))
      .map((m) => ({ codigo: m.codigo, tipo: porcentaje(m.derecho) }))
      .filter((p) => p.tipo !== null),
    iva: porcentaje(medidas.find((m) => m.tipo === 'iva')?.derecho)
  }
}

/**
 * La agente ha elegido una preferencia para la partida: aplico la medida
 * preferencial de la AEAT o declara una preferencia (2xx, 3xx o 4xx). Un 0 %
 * que solo coincide con el tipo preferencial no lo es (H1-17).
 */
export const preferenciaElegida = (declaration, good) => {
  const { medidaArancel, dutyRate } = good?.aeatTariff || {}
  if (medidaArancel && dutyRate === good.dutyRate) return !medidaArancel.startsWith('103')
  return /^[234]/.test(String(declaration?.preference || ''))
}

/**
 * Compara el arancel y el IVA del expediente con los de la AEAT.
 * Arancel general: medida 103. Una preferencia (1xx distinta de 103) solo
 * cuenta si su area es el origen consultado; si el expediente usa ese tipo,
 * no es un error, pero exige prueba de origen. Con `preferenciaElegida: false`
 * (expediente) el tipo coincide por casualidad: se pide que se elija.
 * @returns {{ clave: string, valores: object, aviso: boolean }[]}
 */
function contrastar(datos, compare) {
  if (!compare || !datos?.existe) return []
  const resultado = []
  const { general, generalNoPorcentual, preferencias: prefs, iva: ivaAeat } = tiposAeat(datos)
  const preferencias = prefs.map((p) => p.tipo)
  const arancel = typeof compare.dutyRate === 'number' ? compare.dutyRate : null
  const sinElegir = compare.preferenciaElegida === false
  if (arancel !== null && general !== null) {
    if (preferencias.includes(arancel) && arancel !== general) {
      resultado.push({ clave: sinElegir ? 'dutyPreferenceNotChosen' : 'dutyPreference', valores: { aeat: arancel, general: sinElegir ? `${general} %` : general }, aviso: sinElegir })
    } else if (arancel !== general) {
      resultado.push({ clave: 'dutyMismatch', valores: { expediente: arancel, aeat: general }, aviso: true })
    }
  } else if (generalNoPorcentual) {
    resultado.push(preferencias.includes(arancel)
      ? { clave: sinElegir ? 'dutyPreferenceNotChosen' : 'dutyPreferenceSpecific', valores: { aeat: arancel, general: generalNoPorcentual }, aviso: sinElegir }
      : { clave: 'dutySpecific', valores: { aeat: generalNoPorcentual }, aviso: true })
  } else if (general !== null) {
    resultado.push({ clave: 'dutyMissing', valores: { aeat: general }, aviso: true })
  } else {
    // Sin derecho general en la respuesta no se puede decir que coincide.
    resultado.push({ clave: 'dutyUnknown', valores: {}, aviso: true })
  }

  const iva = typeof compare.vatRate === 'number' ? compare.vatRate : null
  if (iva !== null && ivaAeat !== null && iva !== ivaAeat) {
    resultado.push({ clave: 'vatMismatch', valores: { expediente: iva, aeat: ivaAeat }, aviso: true })
  } else if ('vatRate' in compare && iva === null && ivaAeat !== null && ivaAeat !== IVA_GENERAL) {
    // Sin IVA en la partida el H1 usa el general.
    resultado.push({ clave: 'vatMissing', valores: { aeat: ivaAeat }, aviso: true })
  }
  return resultado
}

/**
 * Una medida del Arancel Integrado: codigo, descripcion, derecho, exclusiones
 * y documentos que exige.
 * @param {{ medida: object, t: Function }} props
 */
function Medida({ medida, t }) {
  const condicionado = tipoCondicionado(medida, t)
  return (
    <li className="py-2 border-t border-gray-100 first:border-t-0">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-gray-800">
          <span className="font-mono text-xs text-gray-500 mr-2">{medida.codigo}</span>
          {medida.descripcion}
        </p>
        {medida.derecho && (
          <span className="shrink-0 font-mono text-sm font-semibold text-gray-900">{medida.derecho}</span>
        )}
      </div>
      {medida.areaGeografica && !/ERGA OMNES/.test(medida.areaGeografica) && (
        <p className="text-xs text-gray-500 mt-0.5">{medida.areaGeografica}</p>
      )}
      {medida.detalle && <p className="text-xs text-gray-500 mt-0.5">{medida.detalle}</p>}
      {condicionado && <p className="text-xs font-medium text-amber-900 mt-0.5">{condicionado}</p>}
      {medida.exclusiones && (
        <p className="text-xs text-gray-600 mt-0.5">
          {t('classification.aeat.exclusions')}: <span>{medida.exclusiones}</span>
        </p>
      )}
      {medida.documentos?.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {medida.documentos.map((doc) => (
            <li key={doc.codigo} className="text-xs text-gray-600">
              <span className="font-mono font-semibold">{doc.codigo}</span> — {doc.descripcion}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * Consulta bajo demanda del Arancel Integrado de la AEAT para un codigo TARIC:
 * la capa nacional espanola (IVA, impuestos especiales, controles e
 * inspecciones) que el catalogo TARIC de la UE no trae. UAT 16/Nov/2026.
 *
 * Con `compare` ({ dutyRate, vatRate } del expediente) avisa si el arancel o
 * el IVA que usa LUCI no coinciden con los de la AEAT.
 *
 * Con `onApply(medida?, grupo?)` ofrece guardar en la partida el arancel y el IVA de
 * la AEAT (sin medida, el general; con ella, esa preferencia del origen).
 *
 * En una exportacion (`operation="export"`) se consulta el pais de destino y no
 * se compara ni se ofrece ningun arancel: son derechos de entrada.
 *
 * @param {{ code: string, origin?: string, operation?: string, destination?: string, compare?: { dutyRate?: number, vatRate?: number }, onApply?: Function, applying?: boolean, className?: string }} props
 */
export default function MedidasAeat({ code, origin, operation, destination, compare: tiposExpediente, onApply, onLoaded, autoLoad = false, applying = false, className = 'mt-3 pl-9' }) {
  const { t } = useTranslation()
  const [estado, setEstado] = useState({ cargando: false, datos: null, error: null, automatica: false })

  const esExportacion = String(operation || '').toLowerCase() === 'export'
  const compare = esExportacion ? undefined : tiposExpediente

  const consultar = async (automatica = false) => {
    setEstado({ cargando: true, datos: null, error: null, automatica })
    try {
      // El origen del expediente se escribe a mano: solo se envia si es un
      // codigo ISO de dos letras; si no, se consulta para todos los paises.
      const iso = (pais) => (/^[A-Za-z]{2}$/.test(String(pais || '').trim()) ? pais.trim().toUpperCase() : undefined)
      const respuesta = esExportacion
        ? await classificationAPI.aeatTariff(code, undefined, { operation: 'export', destination: iso(destination) })
        : await classificationAPI.aeatTariff(code, iso(origin))
      setEstado({ cargando: false, datos: respuesta.data?.data, error: null, automatica })
      onLoaded?.(respuesta.data?.data)
    } catch (error) {
      setEstado({
        cargando: false,
        datos: null,
        error: error.response?.data?.error || t('classification.aeat.error'),
        automatica
      })
    }
  }

  // En el expediente se consulta sola al abrirlo (pocas partidas; la sede
  // tiene cache de 24 h), para proponer documentos sin que haya que pulsar.
  useEffect(() => {
    if (autoLoad) consultar(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoad, code, origin, operation, destination])

  const { cargando, datos, error } = estado
  const contraste = contrastar(datos, compare)
  // Botones para guardar en la partida lo que dice la AEAT (solo en el
  // expediente, que pasa onApply). El general si hay diferencias; cada
  // preferencia del origen aparte, porque exige prueba de origen.
  const tipos = datos?.existe ? tiposAeat(datos) : null
  const adicionales = datos?.existe && !esExportacion ? derechosAdicionales(datos) : []
  const sinMedidas = datos?.existe && !(datos.medidas?.length > 0)
  const hayDiferencias = contraste.some((c) => c.aviso)
  const opciones = onApply && tipos && !esExportacion ? [
    // Tambien con una preferencia aplicada, para poder volver al arancel general.
    ...((hayDiferencias || compare?.dutyRate !== tipos.general) && tipos.general !== null
      ? [{ medida: undefined, etiqueta: t('classification.aeat.useAeat', { arancel: tipos.general, iva: tipos.iva ?? compare?.vatRate ?? '—' }) }]
      : []),
    ...tipos.preferencias
      .filter((p) => p.tipo !== compare?.dutyRate || (compare?.preferenciaElegida === false && p.tipo !== tipos.general))
      .map((p) => ({ medida: p.codigo, grupo: p.grupo, etiqueta: t('classification.aeat.usePreference', { medida: p.grupo ? `${p.codigo} · ${p.grupo}` : p.codigo, arancel: p.tipo }) }))
  ] : []
  const origenTexto = !datos || datos.areaGeografica === AREA_ERGA_OMNES
    ? t('classification.aeat.ergaOmnes')
    : datos.areaGeografica

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => consultar(false)}
        disabled={cargando}
        className="btn-secondary text-sm inline-flex items-center gap-1.5"
      >
        <BuildingLibraryIcon className="w-4 h-4" aria-hidden="true" />
        {cargando ? t('classification.aeat.loading') : t('classification.aeat.consult')}
      </button>

      {/* Un fallo de la consulta automatica no salta como alerta: se informa
          y la agente puede reintentar con el boton. */}
      {error && (
        <p role={estado.automatica ? undefined : 'alert'} className="mt-2 text-sm text-red-700">{error}</p>
      )}

      {datos && (
        <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-semibold text-gray-900">{t('classification.aeat.title')}</p>
            <a
              href={datos.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-blue-700 hover:underline inline-flex items-center gap-1"
            >
              {t('classification.aeat.openAeat')}
              <ArrowTopRightOnSquareIcon className="w-3 h-3" aria-hidden="true" />
            </a>
          </div>
          <p className="text-xs text-gray-600 mt-0.5">
            {esExportacion
              ? t('classification.aeat.metaExport', { fecha: datos.fechaConsulta, destino: origenTexto })
              : t('classification.aeat.meta', { fecha: datos.fechaConsulta, origen: origenTexto })}
          </p>
          {esExportacion && datos.medidasDeImportacion > 0 && (
            <p className="text-xs text-gray-600 mt-0.5">
              {t('classification.aeat.exportOnly', { count: datos.medidasDeImportacion })}
            </p>
          )}

          {adicionales.length > 0 && (
            <p role="status" className="mt-2 text-sm rounded px-2 py-1 bg-amber-100 text-amber-900">
              {t('classification.aeat.tradeDefence', {
                medidas: resumenAdicionales(adicionales, t)
              })}
            </p>
          )}

          {contraste.map(({ clave, valores, aviso }) => (
            <p
              key={clave}
              role="status"
              className={`mt-2 text-sm rounded px-2 py-1 ${aviso ? 'bg-amber-100 text-amber-900' : 'bg-blue-100 text-blue-900'}`}
            >
              {t(`classification.aeat.${clave}`, valores)}
            </p>
          ))}
          {compare && datos.existe && contraste.length === 0 && adicionales.length === 0 && (
            <p className="mt-2 text-sm text-green-700">{t('vatRate' in compare ? 'classification.aeat.ratesMatch' : 'classification.aeat.dutyMatch')}</p>
          )}

          {opciones.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {opciones.map(({ medida, grupo, etiqueta }) => (
                <button
                  key={`${medida || 'general'}-${grupo || ''}`}
                  type="button"
                  onClick={() => onApply(medida, ...(grupo ? [grupo] : []))}
                  disabled={applying}
                  className="btn-primary text-xs"
                >
                  {etiqueta}
                </button>
              ))}
            </div>
          )}

          {!datos.existe && (
            <p className="mt-2 text-sm text-amber-800">{t('classification.aeat.notFound')}</p>
          )}

          {sinMedidas && (
            <p className="mt-2 text-sm text-gray-700">
              {t(esExportacion ? 'classification.aeat.noExportMeasures' : 'classification.aeat.noMeasures')}
            </p>
          )}

          {datos.existe && GRUPOS.map(({ clave, tipos }) => {
            const medidas = (datos.medidas || []).filter((m) => tipos.includes(m.tipo))
            if (medidas.length === 0) return null
            const id = `aeat-${code}-${clave}`
            return (
              <section key={clave} aria-labelledby={id} className="mt-3">
                <h4 id={id} className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  {t(`classification.aeat.${clave}`)}
                </h4>
                <ul className="mt-1">
                  {medidas.map((medida, i) => (
                    <Medida key={`${medida.codigo}-${medida.areaGeografica}-${i}`} medida={medida} t={t} />
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
