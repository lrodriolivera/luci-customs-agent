/**
 * Mercancia peligrosa que consta en un documento (ficha de seguridad,
 * declaracion de mercancias peligrosas…) y no en el CMR ni en el BL.
 *
 * UAT H1-56 y H1-58: el CMR de la acetona y el BL de los aerosoles no llevaban
 * el numero ONU y LUCI no lo decia. El AWB no se mira: remite a la declaracion
 * del expedidor y no tiene que repetir el numero.
 */
const DOCUMENTOS_DE_TRANSPORTE = ['cmr', 'bill_of_lading']

/**
 * @param {Array<{ id: string, type: string, name: string, extraction: object|null }>} documentos
 * @returns {Record<string, { clave: string, numeros: string, documento: string }>} aviso por documento de transporte
 */
export function avisosMercanciaPeligrosa(documentos) {
  // Sin `numerosOnu`, el documento se leyo antes de que LUCI los buscara: no se sabe.
  const leidos = documentos.filter((d) => d.extraction?.legible !== false && Array.isArray(d.extraction?.numerosOnu))
  const conNumero = leidos.filter((d) => !DOCUMENTOS_DE_TRANSPORTE.includes(d.type) && d.extraction.numerosOnu.length > 0)
  if (conNumero.length === 0) return {}

  return Object.fromEntries(leidos
    .filter((d) => DOCUMENTOS_DE_TRANSPORTE.includes(d.type))
    .map((transporte) => {
      const faltan = conNumero
        .map((d) => ({ nombre: d.name, numeros: d.extraction.numerosOnu.filter((n) => !transporte.extraction.numerosOnu.includes(n)) }))
        .filter((d) => d.numeros.length > 0)
      return [transporte.id, faltan.length === 0 ? null : {
        clave: transporte.type,
        numeros: [...new Set(faltan.flatMap((d) => d.numeros))].map((n) => `UN ${n}`).join(', '),
        documento: faltan.map((d) => d.nombre).join(', ')
      }]
    })
    .filter(([, aviso]) => aviso))
}
