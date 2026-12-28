import React from 'react'
import { useTranslation } from 'react-i18next'

const K = 'expeditions.specialRegime'
const MODOS = ['simplificada', 'simplificadaFiscal', 'numero']
const DESTINO_FINAL = ['N990', 'C990', 'D019']
const CLASES = ['DUA', 'DVD', 'IDA', 'RUN', 'TRS']
// El destino final (44) y la importación temporal (53) no llevan referencia de la mercancía.
const SIN_REFERENCIA = ['TEA', 'EUS']
const LOS_PONE_LUCI = ['7016', '7017']
const conReferencia = (sigla) => Boolean(sigla) && !SIN_REFERENCIA.some((s) => sigla.startsWith(s))

/** Si la combinación del catálogo pide algo más que el régimen: autorización, declaración anterior o documentos. */
export const conDatosPropios = (c) => Boolean(c && (c.vincula || c.desvincula || c.previo || c.supervision || documentosDe(c).length > 0 || c.unoDeDocumentos?.length > 0))

const documentosDe = (c) => (c.documentos || []).filter((d) => !LOS_PONE_LUCI.includes(d))

function Texto({ id, etiqueta, valor, onChange, ayuda, ...resto }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{etiqueta}</label>
      <input id={id} className="input" autoComplete="off" value={valor || ''} onChange={(e) => onChange(e.target.value)} {...resto} />
      {ayuda && <p className="mt-1 text-xs text-gray-500">{ayuda}</p>}
    </div>
  )
}

function Lista({ id, etiqueta, valor, onChange, opciones, vacio, ayuda }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{etiqueta}</label>
      <select id={id} className="input" value={valor || ''} onChange={(e) => onChange(e.target.value)}>
        {vacio && <option value="">{vacio}</option>}
        {opciones.map(([codigo, texto]) => <option key={codigo} value={codigo}>{texto}</option>)}
      </select>
      {ayuda && <p className="mt-1 text-xs text-gray-500">{ayuda}</p>}
    </div>
  )
}

/** Tipo de autorización y, si es concedida, su número. `prefijo`: autorizacion (se vincula) o ultimacion (se ultima). */
function Autorizacion({ prefijo, sigla, datos, onDato }) {
  const { t } = useTranslation()
  const modo = datos[`${prefijo}Modo`]
  return (
    <>
      <Lista
        id={`h1-${prefijo}Modo`} etiqueta={t(`${K}.${prefijo}Modo`)} valor={modo} vacio={t(`${K}.choose`)}
        onChange={(v) => onDato(`${prefijo}Modo`, v)} opciones={MODOS.map((m) => [m, t(`${K}.modos.${m}`)])}
      />
      {modo === 'numero' && (
        <Texto
          id={`h1-${prefijo}Numero`} etiqueta={t(`${K}.${prefijo}Numero`)} valor={datos[`${prefijo}Numero`]} maxLength={50}
          placeholder={`ES${sigla}02026000001`} onChange={(v) => onDato(`${prefijo}Numero`, v)}
        />
      )}
    </>
  )
}

function DestinoFinal({ datos, onDato }) {
  const { t } = useTranslation()
  return (
    <>
      <Texto
        id="h1-autorizacionNumero" etiqueta={t(`${K}.autorizacionNumero`)} valor={datos.autorizacionNumero} maxLength={50} placeholder="ESEUS02026000001"
        ayuda={t(`${K}.destinoFinalAyuda`)} onChange={(v) => onDato('autorizacionNumero', v)}
      />
      <Lista
        id="h1-tipoDestinoFinal" etiqueta={t(`${K}.tipoDestinoFinal`)} valor={datos.tipoDestinoFinal} vacio={t(`${K}.choose`)}
        onChange={(v) => onDato('tipoDestinoFinal', v)} opciones={DESTINO_FINAL.map((c) => [c, `${c} – ${t(`${K}.destinos.${c}`)}`])}
      />
    </>
  )
}

function DeclaracionAnterior({ combinacion, datos, onDato }) {
  const { t } = useTranslation()
  const esExportacion = combinacion.previo === 'exportacion'
  return (
    <>
      {!esExportacion && (
        <Lista
          id="h1-previoClase" etiqueta={t(`${K}.previoClase`)} valor={datos.previoClase || (combinacion.precedente === '71' ? 'DVD' : 'DUA')}
          onChange={(v) => onDato('previoClase', v)} opciones={CLASES.map((c) => [c, `${c} – ${t(`${K}.clases.${c}`)}`])}
        />
      )}
      <Texto
        id="h1-previoMrn" etiqueta={t(`${K}.${esExportacion ? 'previoMrnExportacion' : 'previoMrn'}`)} valor={datos.previoMrn} maxLength={18}
        placeholder="26ES002801I0000017" onChange={(v) => onDato('previoMrn', v)}
      />
      {combinacion.previo === 'fecha' && (
        <Texto
          id="h1-previoFechaFin" type="date" etiqueta={t(`${K}.previoFechaFin`)} valor={datos.previoFechaFin}
          ayuda={t(`${K}.previoFechaFinAyuda`)} onChange={(v) => onDato('previoFechaFin', v)}
        />
      )}
    </>
  )
}

function PorPartida({ partidas, valores, pideReferencia, pidePrevio, onPartida }) {
  const { t } = useTranslation()
  return (
    <div className="sm:col-span-2 grid gap-3">
      {partidas.map((p) => {
        const campo = (nombre, resto) => (
          <Texto
            key={nombre} id={`h1-${nombre}-${p.id}`} etiqueta={t(`${K}.partida.${nombre}`)} valor={valores[p.id]?.[nombre]}
            onChange={(v) => onPartida(p.id, nombre, v)} {...resto}
          />
        )
        return (
          <fieldset key={p.id} className="grid gap-3 border-t border-gray-100 pt-2 sm:grid-cols-3">
            <legend className="text-sm text-gray-700">{t(`${K}.item`, { numero: p.numero, descripcion: p.descripcion })}</legend>
            {pideReferencia && campo('referenciaMercancia', { maxLength: 19, placeholder: 'PEDIDO-1' })}
            {pidePrevio && campo('previoPartida', { inputMode: 'numeric', maxLength: 3, placeholder: String(p.numero) })}
            {pidePrevio && partidas.length > 1 && campo('previoMrn', { maxLength: 18 })}
          </fieldset>
        )
      })}
    </div>
  )
}

/**
 * Datos que piden los regímenes especiales y los que vienen de otro régimen:
 * autorización, aduana de supervisión, declaración anterior y referencia de la
 * mercancía. Qué se pide lo dice el catálogo oficial (config/regimenesH1.js).
 *
 * @param {{ combinacion: object, datos: object, partidas: Array<{ id: string, numero: number, descripcion: string }>, porPartida: object,
 *   onDato: (campo: string, valor: string) => void, onPartida: (id: string, campo: string, valor: string) => void }} props
 */
export default function RegimenEspecialCampos({ combinacion, datos = {}, partidas = [], porPartida = {}, onDato, onPartida }) {
  const { t } = useTranslation()
  const { vincula, desvincula, previo, supervision } = combinacion
  const documentos = documentosDe(combinacion)
  const alternativos = combinacion.unoDeDocumentos || []
  const pideReferencia = conReferencia(vincula) || conReferencia(desvincula)
  return (
    <fieldset className="sm:col-span-2 grid gap-3 sm:grid-cols-2 rounded-lg border border-gray-200 p-3">
      <legend className="px-1 text-sm font-medium">{t(`${K}.title`)}</legend>
      {vincula && (combinacion.solicitado === '44' ? <DestinoFinal datos={datos} onDato={onDato} /> : <Autorizacion prefijo="autorizacion" sigla={vincula} datos={datos} onDato={onDato} />)}
      {desvincula && <Autorizacion prefijo="ultimacion" sigla={desvincula} datos={datos} onDato={onDato} />}
      {(vincula || desvincula) && (
        <Lista
          id="h1-unidadRegimen" etiqueta={t(`${K}.unidadRegimen`)} valor={datos.unidadRegimen || 'KGM'} onChange={(v) => onDato('unidadRegimen', v)}
          opciones={['KGM', 'NAR'].map((u) => [u, t(`${K}.unidades.${u}`)])}
        />
      )}
      {supervision && (
        <Texto
          id="h1-aduanaSupervision" etiqueta={t(`${K}.aduanaSupervision`)} valor={datos.aduanaSupervision} maxLength={8} placeholder="ES002801"
          ayuda={t(`${K}.aduanaSupervisionAyuda`)} onChange={(v) => onDato('aduanaSupervision', v)}
        />
      )}
      {vincula && (
        <Texto
          id="h1-garantiaGRN" etiqueta={t(`${K}.garantiaGRN`)} valor={datos.garantiaGRN} maxLength={24} placeholder="26ESAGL2800000054"
          ayuda={t(`${K}.garantiaGRNAyuda`)} onChange={(v) => onDato('garantiaGRN', v)}
        />
      )}
      {previo && <DeclaracionAnterior combinacion={combinacion} datos={datos} onDato={onDato} />}
      {(pideReferencia || previo) && <PorPartida partidas={partidas} valores={porPartida} pideReferencia={pideReferencia} pidePrevio={Boolean(previo)} onPartida={onPartida} />}
      {documentos.length > 0 && <p role="note" className="sm:col-span-2 text-xs text-amber-800">{t(`${K}.documentos`, { lista: documentos.join(', ') })}</p>}
      {alternativos.length > 0 && <p role="note" className="sm:col-span-2 text-xs text-amber-800">{t(`${K}.unoDeDocumentos`, { lista: alternativos.join(', ') })}</p>}
    </fieldset>
  )
}
