const MAX_TURNOS = 12

/**
 * Turnos de la conversación que se envían al asistente para que la recuerde.
 * Los avisos de error no son respuestas suyas y no viajan.
 *
 * @param {{ role: string, content: string, isError?: boolean }[]} mensajes
 * @returns {{ role: string, content: string }[]}
 */
export function turnosAnteriores(mensajes = []) {
  return mensajes
    .filter((m) => !m.isError && m.content)
    .slice(-MAX_TURNOS)
    .map(({ role, content }) => ({ role, content }))
}
