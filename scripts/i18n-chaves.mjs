// Textos marcados para tradução no plugin: t(), tn(), mark() e data-i18n.
// Usado pelo extrator (scripts/i18n-extrair.mjs) e pelo teste dos catálogos.
import { readFile, readdir } from 'node:fs/promises'
import { htmlKeys } from '../plugin/i18n-html.mjs'

const root = new URL('../plugin/', import.meta.url)
const unquote = value => value.replace(/\\'/g, "'")

// Constantes antigas traduzidas na hora do uso (antes de existir mark()).
const legacyBlocks = {
  files: ['ui.mjs', 'domain-editor.mjs', 'onboarding.mjs', 'project-picker.mjs'],
  patterns: [/const statuses = new Map\(\[([\s\S]*?)\]\)\n/, /const messages = \{([\s\S]*?)\n\}/,
    /const domainErrors = new Map\(\[([\s\S]*?)\]\)\n/, /const panes = \[([\s\S]*?)\]\n/,
    /const stepNames = \[(.*)\]/, /export const messages = \{([\s\S]*?)\n\}/],
  extra: ['Mesmo nome', 'Já tem a skill Legion', 'Outro estado'],
}

export async function extractKeys() {
  const keys = new Map()
  const add = (key, entry) => { if (!keys.has(key)) keys.set(key, entry) }
  const files = (await readdir(root)).sort()
  for (const name of files.filter(file => file.endsWith('.mjs') && !file.startsWith('i18n'))) {
    const text = await readFile(new URL(name, root), 'utf8')
    for (const match of text.matchAll(/\btn\(\s*[^,]+,\s*'((?:[^'\\]|\\.)*)',\s*'((?:[^'\\]|\\.)*)'/g)) {
      add(unquote(match[1]), { plural: unquote(match[2]), file: name })
    }
    for (const match of text.matchAll(/(?<![\w.])(?:t|mark)\(\s*'((?:[^'\\]|\\.)*)'/g)) add(unquote(match[1]), { file: name })
    if (legacyBlocks.files.includes(name)) {
      for (const pattern of legacyBlocks.patterns) {
        const block = text.match(pattern)?.[1] ?? ''
        for (const match of block.matchAll(/'([^']*[A-Za-zÀ-ú]{3}[^']*)'/g)) {
          if (/^[a-z-]+$/.test(match[1]) || /^[a-z]+(?:[A-Z_][A-Za-z_]*)+$/.test(match[1]) ||
            /^(attention|running|waiting|quiet|complete)$/.test(match[1])) continue
          add(match[1], { file: name })
        }
      }
    }
  }
  for (const why of legacyBlocks.extra) add(why, { file: 'domain-editor.mjs' })
  for (const name of files.filter(file => file.endsWith('.html'))) {
    const text = await readFile(new URL(name, root), 'utf8')
    for (const match of text.matchAll(/\btn\(\s*[^,]+,\s*'((?:[^'\\]|\\.)*)',\s*'((?:[^'\\]|\\.)*)'/g)) {
      add(unquote(match[1]), { plural: unquote(match[2]), file: name })
    }
    for (const key of htmlKeys(text)) add(key, { file: name })
  }
  return new Map([...keys].sort(([a], [b]) => a.localeCompare(b)))
}
