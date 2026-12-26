import { useTranslation } from 'react-i18next'

/**
 * Tipo y número del documento de transporte para el H1. Si no se leyó de un
 * documento, LUCI propone el tipo habitual del modo de transporte; no se
 * declara hasta que la agente lo confirma (o elige otro) y guarda.
 *
 * @param {{ tipos: Object<string, string>, tipo: string, numero: string, propuesto?: string|null,
 *   onTipo: (tipo: string) => void, onNumero: (numero: string) => void }} props
 */
export default function DocumentoTransporteCampos({ tipos, tipo, numero, propuesto, onTipo, onNumero }) {
  const { t } = useTranslation()
  const nombre = (codigo) => `${tipos[codigo]} · ${t(`expeditions.h1TransportDoc.${codigo}`)}`
  return (
    <>
      <div>
        <label className="label" htmlFor="h1-transport-document-type">{t('expeditions.h1TransportDoc.type')}</label>
        <select id="h1-transport-document-type" className="input" value={tipo || ''} onChange={(e) => onTipo(e.target.value)}>
          <option value="">{t('expeditions.h1TransportDoc.choose')}</option>
          {Object.keys(tipos).map((codigo) => <option key={codigo} value={codigo}>{nombre(codigo)}</option>)}
        </select>
        {propuesto && !tipo && (
          <p className="mt-1 text-xs text-amber-800">
            {t('expeditions.h1TransportDoc.proposal', { type: nombre(propuesto) })}{' '}
            <button type="button" className="font-medium underline" onClick={() => onTipo(propuesto)}>
              {t('expeditions.h1TransportDoc.accept')}
            </button>
          </p>
        )}
      </div>
      <div>
        <label className="label" htmlFor="h1-transport-document-number">{t('expeditions.h1TransportDoc.number')}</label>
        <input id="h1-transport-document-number" className="input" maxLength={70} value={numero || ''} onChange={(e) => onNumero(e.target.value)} />
      </div>
    </>
  )
}
