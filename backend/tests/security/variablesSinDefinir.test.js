/**
 * Una variable sin definir solo falla al ejecutar esa línea: al fusionar ramas
 * se coló una en h1CauData.js y la ficha del H1 respondía 500 (26/12/2026).
 */
const path = require('path');
const { ESLint } = require('eslint');

test('ningún fichero de src usa variables sin definir', async () => {
  const raiz = path.join(__dirname, '../..');
  const eslint = new ESLint({
    cwd: raiz,
    useEslintrc: false,
    allowInlineConfig: false,
    overrideConfig: { root: true, env: { node: true, es2022: true }, parserOptions: { ecmaVersion: 2022 }, rules: { 'no-undef': 'error' } }
  });
  const resultados = await eslint.lintFiles(['src/**/*.js']);
  const fallos = resultados.flatMap((r) => r.messages.map((m) => `${path.relative(raiz, r.filePath)}:${m.line} ${m.message}`));
  expect(resultados.length).toBeGreaterThan(100);
  expect(fallos).toEqual([]);
}, 60000);
