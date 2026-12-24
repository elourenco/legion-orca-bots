import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { test } from 'node:test'

const root = new URL('../plugin/', import.meta.url)
// Cada valor solto volta a abrir a escala. Uma peça nova usa as variáveis de legion.css.
test('as folhas de estilo usam uma só escala de texto, peso, raio e duração', async () => {
  const problems = []
  for (const name of (await readdir(root)).filter(file => file.endsWith('.css'))) {
    const css = (await readFile(new URL(name, root), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, property, value] of css.matchAll(/(?<![\w-])(font-size|font-weight|font|border-radius|transition):\s*([^;}]+)/g)) {
      const bad = property === 'font-size' ? /\d(?:\.\d+)?px/.test(value) && !/clamp|calc/.test(value)
        : property === 'font-weight' ? /^\d{3}/.test(value)
        : property === 'font' ? /\d(?:\.\d+)?px/.test(value) && !(name === 'legion.css' && value.startsWith('13px/1.5'))
        : property === 'border-radius' ? /(?<![\d.])(?:[4-9]|\d{2,})px/.test(value) && !/clamp|calc/.test(value)
        : value.split(',').some(part => /^\s*[\w-]+\s+\.?\d+(?:\.\d+)?m?s/.test(part) && !/\s0s/.test(part))
      if (bad) problems.push(`${name}: ${property}: ${value.trim()}`)
    }
  }
  assert.deepEqual(problems, [])
})
