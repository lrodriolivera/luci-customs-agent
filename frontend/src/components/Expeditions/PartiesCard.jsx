import { useState } from 'react'
import { useTranslation } from 'react-i18next'

const vacio = (v) => (v === null || v === undefined ? '' : String(v))

/** Formulario a partir del expediente: importador (client) y exportador. */
function formularioDe(expedition) {
  const c = expedition.client || {}
  const e = expedition.exporter || {}
  const d = expedition.consignee || {}
  return {
    companyName: vacio(c.companyName),
    nif: vacio(c.nif),
    eori: vacio(c.eori),
    street: vacio(c.address?.street),
    city: vacio(c.address?.city),
    postalCode: vacio(c.address?.postalCode),
    country: vacio(c.address?.country || 'ES'),
    contactName: vacio(c.contact?.name),
    contactEmail: vacio(c.contact?.email),
    esParticular: Boolean(c.esParticular),
    exporterName: vacio(e.companyName),
    exporterAddress: vacio(e.address),
    exporterCity: vacio(e.city),
    exporterPostalCode: vacio(e.postalCode),
    exporterCountry: vacio(e.country),
    consigneeName: vacio(d.companyName),
    consigneeEori: vacio(d.eori),
    consigneeStreet: vacio(d.address?.street),
    consigneeCity: vacio(d.address?.city),
    consigneePostalCode: vacio(d.address?.postalCode),
    consigneeCountry: vacio(d.address?.country)
  }
}

function Campo({ id, etiqueta, valor, onChange, ...resto }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{etiqueta}</label>
      <input id={id} className="input" value={valor} onChange={onChange} {...resto} />
    </div>
  )
}

/** EORI del cliente que nadie ha escrito: el que forma LUCI con «ES» y el NIF. */
const eoriDeducido = (c) => (c.nif && (c.address?.country || 'ES').toUpperCase() === 'ES' ? `ES${c.nif}` : '')
const eoriEsDeducido = (c) => !!eoriDeducido(c) && (!c.eori || (c.eoriDeducido && c.eori === eoriDeducido(c)))

function Dato({ etiqueta, valor, nota }) {
  return (
    <div>
      <p className="text-sm text-gray-500">{etiqueta}</p>
      <p className="font-medium">{valor || 'N/A'}</p>
      {nota && <p className="text-xs text-amber-800">{nota}</p>}
    </div>
  )
}

/**
 * Partes del expediente: importador (cliente) y exportador. Mientras el
 * expediente admita cambios se pueden editar aqui sin rehacerlo (UAT
 * 16/Nov/2026: para cambiar el NIF del importador habia que crear otro).
 *
 * @param {{ expedition: object, onSave?: (cambios: { client: object, exporter: object }) => Promise<void>, isSaving?: boolean }} props
 */
export default function PartiesCard({ expedition, onSave, isSaving = false }) {
  const { t } = useTranslation()
  const [editando, setEditando] = useState(false)
  const [form, setForm] = useState(() => formularioDe(expedition))
  const [error, setError] = useState(null)
  const cambiar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }))
  const c = expedition.client || {}
  const e = expedition.exporter || {}
  const d = expedition.consignee || {}
  const esImportacion = expedition.operationType !== 'export'

  const abrir = () => { setForm(formularioDe(expedition)); setError(null); setEditando(true) }

  const guardar = async (ev) => {
    ev.preventDefault()
    if (!form.companyName.trim() || !form.nif.trim()) {
      setError(t(esImportacion ? 'expeditions.parties.required' : 'expeditions.parties.requiredExporter'))
      return
    }
    if (form.country.trim() && !/^[A-Za-z]{2}$/.test(form.country.trim())) {
      setError(t('expeditions.parties.clientCountryInvalid'))
      return
    }
    if (form.exporterCountry && !/^[A-Za-z]{2}$/.test(form.exporterCountry.trim())) {
      setError(t('expeditions.parties.countryInvalid'))
      return
    }
    if (!esImportacion && form.consigneeCountry && !/^[A-Za-z]{2}$/.test(form.consigneeCountry.trim())) {
      setError(t('expeditions.parties.destinationInvalid'))
      return
    }
    setError(null)
    try {
      await onSave({
      client: {
        ...c,
        companyName: form.companyName.trim(),
        nif: form.nif.trim().toUpperCase(),
        eori: form.eori.trim().toUpperCase(),
        address: { ...(c.address || {}), street: form.street.trim(), city: form.city.trim(), postalCode: form.postalCode.trim(), country: (form.country.trim() || 'ES').toUpperCase() },
        contact: { ...(c.contact || {}), name: form.contactName.trim(), email: form.contactEmail.trim() },
        ...(esImportacion ? { esParticular: form.esParticular } : {})
      },
      exporter: {
        ...e,
        companyName: form.exporterName.trim(),
        address: form.exporterAddress.trim(),
        city: form.exporterCity.trim(),
        postalCode: form.exporterPostalCode.trim(),
        country: form.exporterCountry.trim().toUpperCase()
      },
      ...(esImportacion ? {} : {
        consignee: {
          ...d,
          companyName: form.consigneeName.trim(),
          eori: form.consigneeEori.trim().toUpperCase(),
          address: { ...(d.address || {}), street: form.consigneeStreet.trim(), city: form.consigneeCity.trim(), postalCode: form.consigneePostalCode.trim(), country: form.consigneeCountry.trim().toUpperCase() }
        }
      })
      })
      setEditando(false)
    } catch (_) {
      // El detalle ya avisa del error; el formulario sigue abierto para corregir.
    }
  }

  return (
    <div className="card">
      <div className="flex items-start justify-between mb-4">
        <h2 className="text-lg font-semibold">{t('expeditions.parties.title')}</h2>
        {onSave && !editando && (
          <button type="button" onClick={abrir} className="text-sm text-primary-600 hover:text-primary-800 font-medium">
            {t('common.edit')}
          </button>
        )}
      </div>

      {!editando ? (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-gray-700 mb-2">{esImportacion ? t('expeditions.importer') : t('expeditions.exporter')}</h3>
            <div className="grid grid-cols-2 gap-4">
              <Dato etiqueta={t('expeditions.companyName')} valor={c.companyName} />
              <Dato etiqueta={t('expeditions.nifCif')} valor={c.nif} nota={esImportacion && c.esParticular && t('expeditions.parties.individual')} />
              <Dato etiqueta={t('expeditions.eori')} valor={c.eori || eoriDeducido(c)} nota={eoriEsDeducido(c) && t('expeditions.eoriDeduced')} />
              <Dato etiqueta={t('expeditions.parties.address')} valor={[c.address?.street, c.address?.postalCode, c.address?.city, c.address?.country].filter(Boolean).join(', ')} />
              <div>
                <p className="text-sm text-gray-500">{t('expeditions.contact')}</p>
                <p className="font-medium">{c.contact?.name || 'N/A'}</p>
                <p className="text-xs text-gray-500">{c.contact?.email || ''}</p>
              </div>
            </div>
          </div>
          {esImportacion && (
            <div>
              <h3 className="text-sm font-semibold text-gray-700 mb-2">{t('expeditions.parties.supplier')}</h3>
              <div className="grid grid-cols-2 gap-4">
                <Dato etiqueta={t('expeditions.companyName')} valor={e.companyName} />
                <Dato etiqueta={t('expeditions.parties.address')} valor={[e.address, e.postalCode, e.city, e.country].filter(Boolean).join(', ')} />
              </div>
            </div>
          )}
          {!esImportacion && (
            <div>
              <h3 className="text-sm font-semibold text-gray-700 mb-2">{t('expeditions.parties.consignee')}</h3>
              <div className="grid grid-cols-2 gap-4">
                <Dato etiqueta={t('expeditions.companyName')} valor={d.companyName} />
                <Dato etiqueta={t('expeditions.eori')} valor={d.eori} />
                <Dato etiqueta={t('expeditions.parties.address')} valor={[d.address?.street, d.address?.postalCode, d.address?.city].filter(Boolean).join(', ')} />
                <Dato etiqueta={t('expeditions.parties.destinationCountry')} valor={d.address?.country} />
              </div>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={guardar} className="space-y-4">
          <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <legend className="text-sm font-semibold text-gray-700 mb-2">{esImportacion ? t('expeditions.importer') : t('expeditions.exporter')}</legend>
            <Campo id="parte-razon" etiqueta={t('expeditions.companyName')} valor={form.companyName} onChange={cambiar('companyName')} maxLength={200} />
            <Campo id="parte-nif" etiqueta={t('expeditions.nifCif')} valor={form.nif} onChange={cambiar('nif')} maxLength={20} />
            <Campo id="parte-eori" etiqueta={t('expeditions.eori')} valor={form.eori} onChange={cambiar('eori')} maxLength={17} placeholder={t('expeditions.parties.eoriAuto')} />
            <Campo id="parte-calle" etiqueta={t('expeditions.parties.address')} valor={form.street} onChange={cambiar('street')} maxLength={200} />
            <Campo id="parte-ciudad" etiqueta={t('expeditions.parties.city')} valor={form.city} onChange={cambiar('city')} maxLength={100} />
            <Campo id="parte-cp" etiqueta={t('expeditions.parties.postalCode')} valor={form.postalCode} onChange={cambiar('postalCode')} maxLength={17} />
            <Campo id="parte-pais" etiqueta={t('expeditions.parties.country')} valor={form.country} onChange={cambiar('country')} maxLength={2} />
            <Campo id="parte-contacto" etiqueta={t('expeditions.contact')} valor={form.contactName} onChange={cambiar('contactName')} maxLength={100} />
            <Campo id="parte-email" etiqueta={t('expeditions.parties.email')} valor={form.contactEmail} onChange={cambiar('contactEmail')} type="email" maxLength={200} />
            {esImportacion && (
              <label className="flex items-center gap-2 text-sm sm:col-span-2" htmlFor="parte-particular">
                <input id="parte-particular" type="checkbox" checked={form.esParticular} onChange={(ev) => setForm((f) => ({ ...f, esParticular: ev.target.checked }))} />
                {t('expeditions.parties.individual')}
              </label>
            )}
          </fieldset>
          {esImportacion && (
            <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <legend className="text-sm font-semibold text-gray-700 mb-2">{t('expeditions.parties.supplier')}</legend>
              <Campo id="exp-razon" etiqueta={t('expeditions.companyName')} valor={form.exporterName} onChange={cambiar('exporterName')} maxLength={200} />
              <Campo id="exp-direccion" etiqueta={t('expeditions.parties.address')} valor={form.exporterAddress} onChange={cambiar('exporterAddress')} maxLength={200} />
              <Campo id="exp-ciudad" etiqueta={t('expeditions.parties.city')} valor={form.exporterCity} onChange={cambiar('exporterCity')} maxLength={100} />
              <Campo id="exp-cp" etiqueta={t('expeditions.parties.postalCode')} valor={form.exporterPostalCode} onChange={cambiar('exporterPostalCode')} maxLength={17} />
              <Campo id="exp-pais" etiqueta={t('expeditions.parties.country')} valor={form.exporterCountry} onChange={cambiar('exporterCountry')} maxLength={2} />
            </fieldset>
          )}
          {!esImportacion && (
            <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <legend className="text-sm font-semibold text-gray-700 mb-2">{t('expeditions.parties.consignee')}</legend>
              <Campo id="dest-razon" etiqueta={t('expeditions.companyName')} valor={form.consigneeName} onChange={cambiar('consigneeName')} maxLength={200} />
              <Campo id="dest-eori" etiqueta={t('expeditions.eori')} valor={form.consigneeEori} onChange={cambiar('consigneeEori')} maxLength={17} />
              <Campo id="dest-direccion" etiqueta={t('expeditions.parties.address')} valor={form.consigneeStreet} onChange={cambiar('consigneeStreet')} maxLength={200} />
              <Campo id="dest-ciudad" etiqueta={t('expeditions.parties.city')} valor={form.consigneeCity} onChange={cambiar('consigneeCity')} maxLength={100} />
              <Campo id="dest-cp" etiqueta={t('expeditions.parties.postalCode')} valor={form.consigneePostalCode} onChange={cambiar('consigneePostalCode')} maxLength={17} />
              <Campo id="dest-pais" etiqueta={t('expeditions.parties.destinationCountry')} valor={form.consigneeCountry} onChange={cambiar('consigneeCountry')} maxLength={2} />
            </fieldset>
          )}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <p className="text-xs text-gray-500">{t(esImportacion ? 'expeditions.parties.regenerateHint' : 'expeditions.parties.regenerateHintAes')}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditando(false)} className="btn-secondary" disabled={isSaving}>{t('common.cancel')}</button>
            <button type="submit" className="btn-primary" disabled={isSaving}>{isSaving ? t('common.saving') : t('common.save')}</button>
          </div>
        </form>
      )}
    </div>
  )
}
