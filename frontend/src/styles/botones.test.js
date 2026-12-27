import { readFileSync } from 'fs'
import { resolve } from 'path'
import { expect, test } from 'vitest'

// H1-06 y H1-11: «Generar H1» bloqueado parecía activo. El aspecto va en .btn,
// la base de todos los botones.
test('un botón desactivado se ve desactivado', () => {
  const css = readFileSync(resolve(__dirname, 'index.css'), 'utf8')
  const base = css.match(/\.btn \{([^}]*)\}/)[1]
  expect(base).toContain('disabled:opacity-50')
  expect(base).toContain('disabled:cursor-not-allowed')
})
