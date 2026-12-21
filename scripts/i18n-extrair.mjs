// Extrai os textos marcados com t(), tn(), mark() e data-i18n para conferir os catálogos.
// Uso: node scripts/i18n-extrair.mjs [arquivo.json]
//      node scripts/i18n-extrair.mjs --faltando [locales/en.mjs]   (só as chaves sem tradução)
import { writeFile } from 'node:fs/promises'
import { extractKeys } from './i18n-chaves.mjs'

const keys = await extractKeys()
let out = Object.fromEntries(keys)
if (process.argv[2] === '--faltando') {
  const catalog = (await import(new URL('../plugin/locales/' + (process.argv[3] ?? 'en.mjs'), import.meta.url))).default
  out = Object.fromEntries(Object.entries(out).filter(([key]) => !Object.hasOwn(catalog, key)))
  console.log(JSON.stringify(out, null, 2))
} else if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(out, null, 2) + '\n')
else console.log(JSON.stringify(out, null, 2))
console.error(Object.keys(out).length + ' chaves')
