import React, { useState } from 'react'
import toast from 'react-hot-toast'
import { declarationsAPI } from '../../services/api'

// Modos de transporte de la AEAT (CSRDA018) que puede llevar el tramo interior.
const MODOS_INTERIOR = [
  ['3', '3 · Carretera'], ['2', '2 · Ferrocarril'], ['1', '1 · Marítimo'], ['4', '4 · Aéreo'], ['5', '5 · Correo']
]

// Régimen adicional de los impuestos especiales (casilla 37.2, BOE-A-2014-7683 y
// nota de la AEAT de 13/06/2024). Mismos códigos que config/impuestosEspecialesAes.js.
const REGIMENES_IIEE = [
  ['121', 'Se pide la devolución del impuesto; la aduana de salida está en territorio español'],
  ['127', 'Se pide la devolución del impuesto; la aduana de salida está fuera del territorio español'],
  ['122', 'Sale de régimen suspensivo; la aduana de exportación es también la de salida'],
  ['123', 'Sale de régimen suspensivo; aduana de salida española distinta de la de exportación'],
  ['126', 'Sale de régimen suspensivo; aduana de salida en otro país de la UE'],
  ['125', 'Impuesto ya devengado a tipo cero, o no se pide la devolución'],
  ['124', 'Península o Baleares a Canarias; se pide la devolución de la diferencia de tipos'],
  ['128', 'Entre Canarias y Península o Baleares, con documento administrativo electrónico']
]
// Naturaleza de la transacción que admite la AEAT con un exportador particular.
const NATURALEZAS_PARTICULAR = [
  ['99', 'Otra (envío personal, regalo, mudanza…)'],
  ['21', 'Devolución de la mercancía'],
  ['22', 'Sustitución de mercancía devuelta'],
  ['23', 'Sustitución de mercancía no devuelta (p. ej. en garantía)']
]
// Alcohol y bebidas alcohólicas, tabaco e hidrocarburos.
const CON_IIEE = /^(220[3-8]|240[23]|271[01])/

// Incoterms cuyo lugar convenido está en el país de destino (como en aesData.js).
const INCOTERM_EN_DESTINO = /^(CFR|CIF|CPT|CIP|DAP|DPU|DDP)$/
const comparable = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()

/** «DAP Logroño» en un envío a Noruega: el lugar es la ciudad del exportador, no la de destino. */
function lugarEnOrigen(expedition) {
  const { code, place } = expedition?.incoterm || {}
  const ciudad = comparable(expedition?.client?.address?.city)
  return INCOTERM_EN_DESTINO.test(String(code || '').toUpperCase()) && ciudad !== '' && comparable(place) === ciudad
    ? `${String(code).toUpperCase()} ${place}` : null
}

const filaVacia = () => ({ number: '', sealNumber: '', goodsItems: '' })

function formularioDe(expedition) {
  const decl = expedition?.declaration || {}
  const aes = decl.aes || {}
  const t = expedition?.transport || {}
  const destino = expedition?.consignee?.address?.country
  return {
    invoiceNumber: expedition?.invoiceNumber || '',
    customsOffice: decl.customsOffice || '',
    officeOfExit: decl.officeOfExit || '',
    goodsLocation: decl.goodsLocation || '',
    inlandTransportMode: aes.inlandTransportMode || t.inlandTransportMode || '',
    inlandVehicleId: aes.inlandVehicleId || '',
    inlandVehicleNationality: aes.inlandVehicleNationality || '',
    routingCountries: (aes.routingCountries?.length ? aes.routingCountries : ['ES', destino].filter(Boolean)).join(', '),
    carrierEori: aes.carrierEori || '',
    consignorEori: aes.consignorEori || '',
    regimenIiee: aes.regimenIiee || '',
    exportadorParticular: aes.exportadorParticular === true,
    naturalezaTransaccion: aes.naturalezaTransaccion || '99',
    autorizacionDespacho: aes.autorizacionDespacho || '',
    containers: (t.containers || []).map((c) => ({
      number: c.number || '', sealNumber: c.sealNumber || '', goodsItems: (c.goodsItems || []).join(', ')
    }))
  }
}

function Campo({ id, etiqueta, ayuda, ...resto }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{etiqueta}</label>
      <input id={id} className="input" {...resto} />
      {ayuda && <p className="text-xs text-gray-500 mt-1">{ayuda}</p>}
    </div>
  )
}

function Contenedores({ filas, onCambio, pidePartidas }) {
  const cambiar = (i, campo, valor) => onCambio(filas.map((f, j) => (j === i ? { ...f, [campo]: valor } : f)))
  return (
    <fieldset className="md:col-span-2 space-y-2">
      <legend className="label">Contenedores y precintos</legend>
      {filas.length === 0 && <p className="text-sm text-gray-500">Sin contenedores: se declara mercancía no contenerizada.</p>}
      {filas.map((f, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <input className="input flex-1 min-w-[9rem]" aria-label={`Número del contenedor ${i + 1}`} placeholder="MSCU1234565"
            value={f.number} onChange={(e) => cambiar(i, 'number', e.target.value)} />
          <input className="input flex-1 min-w-[9rem]" aria-label={`Precintos del contenedor ${i + 1}`} placeholder="Precintos, separados por comas"
            value={f.sealNumber} onChange={(e) => cambiar(i, 'sealNumber', e.target.value)} />
          {pidePartidas && (
            <input className="input w-32" aria-label={`Partidas del contenedor ${i + 1}`} placeholder="Partidas: 1, 2"
              value={f.goodsItems} onChange={(e) => cambiar(i, 'goodsItems', e.target.value)} />
          )}
          <button type="button" className="text-sm text-red-700" aria-label={`Quitar el contenedor ${i + 1}`}
            onClick={() => onCambio(filas.filter((_, j) => j !== i))}>Quitar</button>
        </div>
      ))}
      <button type="button" className="btn-secondary text-sm" onClick={() => onCambio([...filas, filaVacia()])}>Añadir contenedor</button>
      <p className="text-xs text-gray-500">Un camión precintado sin contenedor se declara dejando vacío el número y escribiendo sus precintos.</p>
    </fieldset>
  )
}

/**
 * Datos de la declaración AES que no se piden en el alta: aduanas, ubicación
 * de las mercancías, contenedores y precintos, transporte hasta la aduana de
 * salida, itinerario, transportista y expedidor. Lo que falte lo enumera la
 * vista previa y el aviso al presentar.
 *
 * @param {{ expedition: object, onGuardado: () => void }} props
 */
export default function AesDatosSalida({ expedition, onGuardado }) {
  const [form, setForm] = useState(() => formularioDe(expedition))
  const [guardando, setGuardando] = useState(false)
  const poner = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }))
  const mayus = (v) => v.trim().toUpperCase()
  const indirecta = mayus(form.officeOfExit) !== '' && mayus(form.officeOfExit) !== mayus(form.customsOffice)
  const conIiee = (expedition?.goods || []).some((g) => CON_IIEE.test(String(g.taricCode || '').replace(/\D/g, '')))
  const pidePartidas = form.containers.length > 1 && (expedition?.goods?.length || 0) > 1

  const entregaEnOrigen = lugarEnOrigen(expedition)

  const guardar = async (e) => {
    e.preventDefault()
    setGuardando(true)
    try {
      await declarationsAPI.update(expedition._id, {
        invoiceNumber: form.invoiceNumber.trim(),
        customsOffice: mayus(form.customsOffice),
        officeOfExit: mayus(form.officeOfExit),
        goodsLocation: mayus(form.goodsLocation),
        aes: {
          inlandTransportMode: indirecta ? form.inlandTransportMode : '',
          inlandVehicleId: indirecta ? mayus(form.inlandVehicleId) : '',
          inlandVehicleNationality: indirecta ? mayus(form.inlandVehicleNationality) : '',
          routingCountries: mayus(form.routingCountries),
          carrierEori: mayus(form.carrierEori),
          consignorEori: mayus(form.consignorEori),
          regimenIiee: conIiee ? form.regimenIiee : '',
          exportadorParticular: form.exportadorParticular,
          naturalezaTransaccion: form.exportadorParticular ? form.naturalezaTransaccion : '',
          autorizacionDespacho: form.exportadorParticular ? form.autorizacionDespacho : ''
        },
        containers: form.containers.filter((c) => c.number.trim() || c.sealNumber.trim())
      })
      toast.success('Datos del AES guardados')
      await onGuardado()
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudieron guardar los datos del AES')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={guardar} className="mb-4 grid grid-cols-1 md:grid-cols-2 gap-3">
      {entregaEnOrigen && (
        <p role="note" className="md:col-span-2 rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
          Revisa el lugar de entrega: «{entregaEnOrigen}» nombra la ciudad del exportador, y con ese incoterm el lugar
          convenido tiene que estar en el país de destino.
        </p>
      )}
      <div className="md:col-span-2">
        <Campo id="aes-factura" etiqueta="Número de la factura comercial" maxLength={70}
          value={form.invoiceNumber} onChange={poner('invoiceNumber')} />
      </div>
      <fieldset className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-3 rounded border border-gray-200 bg-white p-3">
        <legend className="label">Exportador sin EORI</legend>
        <div className="md:col-span-2">
          <label className="flex items-start gap-2 text-sm" htmlFor="aes-particular">
            <input id="aes-particular" type="checkbox" className="mt-1" checked={form.exportadorParticular}
              onChange={(e) => setForm((f) => ({ ...f, exportadorParticular: e.target.checked }))} />
            El exportador es un particular
          </label>
          <p className="text-xs text-gray-500 mt-1">
            Solo para personas físicas que no exportan como negocio: se declara su NIF o NIE con la clave I1033, sin EORI.
            Una empresa necesita EORI aunque exporte una sola vez. También lo necesitan la reexportación, las entregas
            sucesivas (I5007) y el vendedor no establecido (I5019), que LUCI todavía no declara. Tampoco declara
            particulares con pasaporte.
          </p>
        </div>
        {form.exportadorParticular && (
          <div>
            <label className="label" htmlFor="aes-autorizacion">Autorización de despacho por operación</label>
            <select id="aes-autorizacion" className="input" value={form.autorizacionDespacho} onChange={poner('autorizacionDespacho')}>
              <option value="">Elige una opción</option>
              <option value="OCRE">OCRE · Con registro electrónico</option>
              <option value="OSRE">OSRE · Sin registro electrónico</option>
            </select>
            <p className="text-xs text-gray-500 mt-1">La AEAT la exige si despacha un representante (documento 1005).</p>
          </div>
        )}
        {form.exportadorParticular && (
          <div>
            <label className="label" htmlFor="aes-naturaleza">Naturaleza de la transacción</label>
            <select id="aes-naturaleza" className="input" value={form.naturalezaTransaccion} onChange={poner('naturalezaTransaccion')}>
              {NATURALEZAS_PARTICULAR.map(([codigo, texto]) => <option key={codigo} value={codigo}>{codigo} · {texto}</option>)}
            </select>
          </div>
        )}
      </fieldset>
      <Campo id="aes-aduana-exportacion" etiqueta="Aduana de exportación" placeholder="ES002801"
        value={form.customsOffice} onChange={poner('customsOffice')} />
      <Campo id="aes-aduana-salida" etiqueta="Aduana de salida" placeholder="ES004601"
        ayuda={`Si es la misma que la de exportación (${form.customsOffice || '—'}), la salida es directa.`}
        value={form.officeOfExit} onChange={poner('officeOfExit')} />
      <div className="md:col-span-2">
        <Campo id="aes-ubicacion" etiqueta="Ubicación de las mercancías" placeholder="2801AAAAAC"
          ayuda="Código de 10 caracteres de la AEAT; empieza por las 4 últimas cifras de la aduana de exportación."
          value={form.goodsLocation} onChange={poner('goodsLocation')} />
      </div>

      {indirecta && (
        <fieldset className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-3 rounded border border-gray-200 bg-white p-3">
          <legend className="label">Transporte interior, hasta la aduana de salida</legend>
          <div>
            <label className="label" htmlFor="aes-modo-interior">Modo</label>
            <select id="aes-modo-interior" className="input" value={form.inlandTransportMode} onChange={poner('inlandTransportMode')}>
              <option value="">Sin indicar</option>
              {MODOS_INTERIOR.map(([codigo, texto]) => <option key={codigo} value={codigo}>{texto}</option>)}
            </select>
          </div>
          <Campo id="aes-medio-interior" etiqueta="Matrícula o identificación" placeholder="1234BCD"
            value={form.inlandVehicleId} onChange={poner('inlandVehicleId')} />
          <Campo id="aes-nacionalidad-interior" etiqueta="Nacionalidad" placeholder="ES" maxLength={2}
            value={form.inlandVehicleNationality} onChange={poner('inlandVehicleNationality')} />
          <p role="note" className="md:col-span-3 text-xs text-amber-800">
            Salida indirecta: cuando la mercancía llegue a {mayus(form.officeOfExit)} hay que comunicar su llegada a esa aduana
            (mensaje CC507C), que decide su propio circuito. LUCI no envía esa comunicación: la hace quien presenta la mercancía allí.
          </p>
        </fieldset>
      )}

      {conIiee && (
        <div className="md:col-span-2">
          <label className="label" htmlFor="aes-iiee">Impuestos especiales (régimen adicional)</label>
          <select id="aes-iiee" className="input" value={form.regimenIiee} onChange={poner('regimenIiee')}>
            <option value="">Elige qué ocurre con el impuesto</option>
            {REGIMENES_IIEE.map(([codigo, texto]) => <option key={codigo} value={codigo}>{codigo} · {texto}</option>)}
          </select>
          <p className="text-xs text-gray-500 mt-1">La AEAT lo exige para alcohol, bebidas alcohólicas y tabaco. LUCI no lo elige: depende de si el impuesto ya se pagó.</p>
        </div>
      )}

      <Contenedores filas={form.containers} pidePartidas={pidePartidas}
        onCambio={(containers) => setForm((f) => ({ ...f, containers }))} />

      <fieldset className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-3 rounded border border-gray-200 bg-white p-3">
        <legend className="label">Datos de seguridad</legend>
        <p className="md:col-span-3 text-xs text-gray-600">
          La declaración se presenta con datos de seguridad (Security = 2) y sirve también de declaración sumaria de salida.
        </p>
        <Campo id="aes-ruta" etiqueta="Países de la ruta" placeholder="ES, MA, US"
          ayuda="En orden, desde España hasta el destino. LUCI no lee las escalas: si el documento de transporte indica una, añade su país."
          value={form.routingCountries} onChange={poner('routingCountries')} />
        <Campo id="aes-transportista" etiqueta="EORI del transportista" ayuda="Opcional. Distinto del declarante."
          value={form.carrierEori} onChange={poner('carrierEori')} />
        <Campo id="aes-expedidor" etiqueta="EORI del expedidor" ayuda="Opcional. Quien entrega la mercancía al transportista."
          value={form.consignorEori} onChange={poner('consignorEori')} />
      </fieldset>

      <div className="md:col-span-2">
        <button type="submit" disabled={guardando} className="btn-secondary text-sm">
          {guardando ? 'Guardando…' : 'Guardar datos del AES'}
        </button>
      </div>
    </form>
  )
}
