import React from 'react'
import { useTranslation } from 'react-i18next'

/** «2026-09-21» -> «21/09/2026». */
const fechaLegible = (iso) => String(iso || '').split('-').reverse().join('/')

/**
 * Medidas de control de importación que el TARIC de la UE aplica a cada
 * partida según su código y su país de origen, con los certificados de la
 * casilla 44 que admite cada una; marca las que son sanciones de la UE y avisa
 * de la posible correspondencia con productos de doble uso. Los datos vienen de
 * los ficheros oficiales de la Comisión Europea; los controles nacionales
 * (SOIVRE, etc.) no están ahí.
 *
 * En una exportacion LUCI no tiene cargadas las medidas de salida del TARIC: se
 * dice, en vez de afirmar que no hay ninguna.
 *
 * @param {{ exportacion?: boolean, partidas?: Array<{ itemNumber?: number, taricCode: string, originCountry: string, source?: { mes?: string }, measures: object[] }> }} props
 */
export default function MedidasOficialesTaric({ partidas = [], exportacion = false }) {
  const { t } = useTranslation()
  const conMedidas = partidas.filter((p) => p.measures?.length > 0 || p.upcoming?.length > 0 || p.dualUse?.length > 0)
  const conSanciones = partidas.some((p) => p.measures?.some((m) => m.sancion))
  if (partidas.length === 0) return null
  const mes = partidas.find((p) => p.source?.mes)?.source.mes

  return (
    <section className="p-4 bg-blue-50 border border-blue-200 rounded-lg" aria-label="Medidas de control de la UE">
      <p className="font-medium text-blue-900">Medidas de control de la UE (TARIC oficial)</p>
      <p className="mt-1 text-xs text-blue-800">
        Según el código y el país de origen de cada partida{mes ? `. Datos de la Comisión Europea, ${mes}` : ''}.
        No incluye los controles nacionales.
      </p>

      {conSanciones && (
        <p role="alert" className="mt-3 rounded border border-red-300 bg-red-50 p-2 text-sm font-medium text-red-800">
          Hay partidas afectadas por sanciones de la UE. Revísalas antes de presentar.
        </p>
      )}

      {exportacion && (
        <p className="mt-3 text-sm text-blue-900">
          LUCI no tiene las medidas de exportación del TARIC (licencias, prohibiciones y sanciones de salida): compruébalas en el Arancel Integrado de la AEAT.
        </p>
      )}

      {!exportacion && conMedidas.length === 0 && (
        <p className="mt-3 text-sm text-blue-900">El TARIC no aplica medidas de control a estas partidas.</p>
      )}

      {conMedidas.map((partida, i) => (
        <div key={`${partida.taricCode}-${partida.originCountry}-${i}`} className="mt-3">
          <p className="text-sm font-medium text-blue-900">
            {partida.itemNumber ? `Partida ${partida.itemNumber} · ` : ''}{partida.taricCode} · origen {partida.originCountry}
          </p>
          <ul className="mt-2 space-y-3 text-sm text-blue-900">
            {partida.measures.map((medida, j) => (
              <li key={`${medida.tipo}-${j}`} className="rounded bg-white/70 p-2">
                <p className={`font-medium ${medida.prohibicion ? 'text-red-700' : ''}`}>{medida.nombre}</p>
                {medida.sancion && (
                  <p className="mt-1 inline-block rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">
                    Sanciones de la UE · {medida.sancion.pais} · {medida.sancion.norma}
                  </p>
                )}
                <p className="text-xs text-gray-600">
                  {medida.baseLegal}
                  {medida.ambito?.origenNombre ? ` · ${medida.ambito.origenNombre}` : ''}
                </p>
                {medida.prohibicion && (
                  <p className="mt-1 text-xs font-medium text-red-700">La importación está prohibida para este origen.</p>
                )}
                {medida.condiciones?.map((grupo) => (
                  <div key={grupo.grupo} className="mt-2">
                    <p className="text-xs font-medium text-gray-700">
                      {grupo.certificados.length > 1 ? 'Declarar uno de estos documentos en la casilla 44:' : 'Declarar en la casilla 44:'}
                    </p>
                    <ul className="mt-1 space-y-1 text-xs text-gray-700">
                      {grupo.certificados.map((cert) => (
                        <li key={cert.codigo}>
                          <span className="font-mono font-semibold">{cert.codigo}</span>
                          {cert.descripcion ? ` — ${cert.descripcion}` : ''}
                        </li>
                      ))}
                    </ul>
                    {grupo.exenciones?.length > 0 && (
                      <p className="mt-1 text-xs text-gray-600">
                        Exento hasta {grupo.exenciones.map((e) => `${e.cantidad} ${e.unidad}`).join(' / ')}.
                      </p>
                    )}
                  </div>
                ))}
              </li>
            ))}
          </ul>
          {partida.upcoming?.length > 0 && (
            <div className="mt-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
              <p className="font-medium">{t('taricControls.upcoming')}</p>
              <ul className="mt-1 space-y-1">
                {partida.upcoming.map((m, j) => (
                  <li key={`${m.tipo}-${j}`}>
                    {t('taricControls.upcomingFrom', { fecha: String(m.desde).replace(/^(\d{4})(\d{2})(\d{2})$/, '$3/$2/$1') })} {m.nombre} ({m.baseLegal})
                  </li>
                ))}
              </ul>
            </div>
          )}
          {partida.dualUse?.length > 0 && (
            <div className="mt-2 rounded bg-white/70 p-2 text-xs text-gray-700">
              <p className="font-medium text-gray-800">Posible producto de doble uso (Reglamento (UE) 2021/821)</p>
              <p className="mt-1">Categorías con las que se corresponde este código:</p>
              <ul className="mt-1 space-y-1">
                {partida.dualUse.map((d) => (
                  <li key={d.categoria}>
                    <span className="font-mono font-semibold">{d.categoria}</span>
                    {d.descripcion ? ` — ${d.descripcion}` : ''}
                  </li>
                ))}
              </ul>
              {partida.dualUseSource?.enlace && (
                <p className="mt-1 text-gray-500">
                  {t('taricControls.dualUseSource', 'Encabezados del anexo I, versión consolidada en español:')}{' '}
                  <a href={partida.dualUseSource.enlace} target="_blank" rel="noopener noreferrer" className="underline">
                    {fechaLegible(partida.dualUseSource.fecha)}
                  </a>
                </p>
              )}
              <p className="mt-1">Es orientativo: depende de las características técnicas. Si se exporta, puede necesitar licencia.</p>
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
