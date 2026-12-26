/** Guarda en el equipo un fichero recibido como blob. */
export function descargarBlob(contenido, nombre) {
  const url = URL.createObjectURL(contenido)
  const enlace = document.createElement('a')
  enlace.href = url
  enlace.download = nombre
  document.body.appendChild(enlace)
  enlace.click()
  enlace.remove()
  URL.revokeObjectURL(url)
}

/** Nombre que manda el servidor en Content-Disposition, o el de reserva. */
export function nombreDeDescarga(respuesta, reserva) {
  const cabecera = respuesta?.headers?.['content-disposition'] || ''
  return /filename="?([^";]+)"?/.exec(cabecera)?.[1] || reserva
}
