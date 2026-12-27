import React, { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import { expeditionsAPI, declarationsAPI } from '../../services/api'

export const REPRESENTATION_TYPES = ['indirect', 'direct']

// Casilla 14 del DUA (forma de representacion) -> clave i18n de la nota sobre
// quien firma con el certificado digital asociado en LUCI. En forma directa
// ('2') el declarante es el importador, pero quien presenta con el
// certificado de LUCI es la agencia representante, no el importador: la nota
// no puede ser la misma en los tres casos (correccion UAT 13/Nov/2026).
const NOTA_DECLARANTE_POR_FORMA = {
  1: 'representation.declarantNoteSelf',
  2: 'representation.declarantNoteDirect',
  3: 'representation.declarantNoteIndirect'
}

/**
 * Forma de representacion con la que se presenta la declaracion (casilla 14
 * del DUA). El agente elige directa o indirecta; el autodespacho no se elige:
 * el backend lo declara cuando el declarante es el propio importador
 * (services/forms/identificadorAduanero.js -> formaRepresentacionDe).
 *
 * UAT 10/Nov/2026 (tarjeta H1-01): no habia donde indicarlo y el H1 salia
 * siempre con el mismo codigo.
 *
 * UAT 13/Nov/2026 (Patricia): pedia ademas ver QUIEN es el declarante (dato
 * obligatorio del DUA). Se pide a GET /api/declarations/:id/declarante
 * (declarationController.getDeclarante), que usa las mismas funciones puras
 * que el generador del H1 (declarantePara, formaRepresentacionDe). Antes
 * esto se recalculaba en el frontend con el EORI del tenant leido
 * directamente de la API, y ese campo puede llegar cifrado si el hook de
 * descifrado no se aplica (correccion del coordinador, 13/Nov/2026): una
 * sola fuente de la verdad, en el backend, evita que la pantalla y el H1
 * puedan divergir.
 *
 * @param {{ expedition: object, onSaved: (expedition: object) => void }} props
 */
export default function RepresentationCard({ expedition, onSaved }) {
  const { t } = useTranslation()
  const saved = expedition.representative?.representationType || 'indirect'
  const [type, setType] = useState(saved)
  const [isSaving, setIsSaving] = useState(false)
  const [declarante, setDeclarante] = useState(null)
  const [representante, setRepresentante] = useState(null)
  const [declaranteError, setDeclaranteError] = useState(null)
  const [forma, setForma] = useState(null)

  useEffect(() => {
    let vivo = true
    declarationsAPI.getDeclarante(expedition._id)
      .then((response) => {
        if (!vivo) return
        const datos = response.data?.data || {}
        setDeclarante(datos.declarante || null)
        setRepresentante(datos.representante || null)
        setDeclaranteError(null)
        setForma(datos.forma || null)
      })
      .catch((error) => {
        if (!vivo) return
        setDeclarante(null)
        setRepresentante(null)
        // Con un 422 (falta el EORI), el backend ya dice donde completarlo;
        // ese mensaje es mas util que el generico declarantUnknown.
        setDeclaranteError(error.response?.data?.error || null)
        // Sin forma fiable del backend no se puede decir quien firma con el
        // certificado de LUCI: mejor no mostrar nota que mostrar una falsa.
        setForma(null)
      })
    return () => { vivo = false }
  }, [expedition._id, expedition.representative?.representationType,
    // Cambiar la parte puede convertir la declaración en autodespacho (o al revés).
    expedition.importer?.eori, expedition.importer?.nif, expedition.exporter?.eori, expedition.exporter?.nif])

  // En exportacion la parte es el exportador y la declaracion es el AES.
  const sufijo = expedition.operationType === 'export' ? 'Export' : ''
  const notaBase = NOTA_DECLARANTE_POR_FORMA[forma] || null
  // La nota de la forma indirecta solo habla de la agencia: vale para las dos.
  const notaDeclaranteKey = notaBase && String(forma) !== '3' ? `${notaBase}${sufijo}` : notaBase

  // En el autodespacho no hay representante que elegir: el desplegable decía
  // «Representación indirecta» y contradecía a la declaración (tarjeta H1-01).
  const esAutodespacho = String(forma) === '1'

  const handleSubmit = async (e) => {
    e.preventDefault()
    setIsSaving(true)
    try {
      // El backend sustituye `representative` entero: se envia completo.
      const representative = { ...(expedition.representative || {}), representationType: type }
      const response = await expeditionsAPI.update(expedition._id, { representative })
      onSaved(response.data?.data || response.data)
      toast.success(t('representation.saved'))
    } catch (error) {
      toast.error(error.response?.data?.error || t('representation.saveError'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="card">
      <h2 className="text-lg font-semibold mb-1">{t('representation.title')}</h2>
      <p className="text-sm text-gray-600 mb-4">{t('representation.intro')}</p>
      {esAutodespacho
        ? <p className="text-sm font-medium text-gray-900">{t(`representation.self${sufijo}`)}</p>
        : (
          <>
            <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[16rem]">
                <label className="label" htmlFor="representation-type">{t('representation.type')}</label>
                <select
                  id="representation-type"
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                  className="input"
                >
                  {REPRESENTATION_TYPES.map((option) => (
                    <option key={option} value={option}>{t(`representation.${option}`)}</option>
                  ))}
                </select>
              </div>
              <button type="submit" disabled={isSaving || type === saved} className="btn-primary">
                {isSaving ? t('common.saving') : t('common.save')}
              </button>
            </form>
            <p className="mt-2 text-sm text-gray-700">{t(`representation.${type}Hint${sufijo}`)}</p>
          </>
        )}

      <div className="mt-4 rounded border border-gray-200 bg-gray-50 p-3">
        <p className="text-xs font-semibold uppercase text-gray-600">{t('representation.declarant')}</p>
        {declarante?.companyName
          ? (
            <>
              <p className="text-sm font-medium text-gray-900">{declarante.companyName}</p>
              {declarante.eori && <p className="text-xs text-gray-500">{declarante.eori}</p>}
            </>
          )
          : <p className="text-sm text-gray-500">{declaranteError || t('representation.declarantUnknown')}</p>}
        {representante?.companyName && (
          <>
            <p className="mt-2 text-xs font-semibold uppercase text-gray-600">{t('representation.representative')}</p>
            <p className="text-sm font-medium text-gray-900">{representante.companyName}</p>
            {representante.eori && <p className="text-xs text-gray-500">{representante.eori}</p>}
          </>
        )}
        {notaDeclaranteKey && <p className="mt-1 text-xs text-gray-500">{t(notaDeclaranteKey)}</p>}
      </div>

      <p className="mt-3 text-xs text-gray-500">{t(`representation.selfNote${sufijo}`)}</p>
    </div>
  )
}
