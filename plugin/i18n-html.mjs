// Idioma dos cartões do chat (chat.html, document-card.html).
//
// Eles rodam num iframe do chat do Orca, fora do painel, e não recebem o idioma
// do Orca. O processo do chat lê o idioma que o painel guardou no banco do
// Legion e embute no HTML só as traduções que aquele arquivo usa, junto com um
// t()/tn() mínimo e a tradução dos nós marcados com data-i18n.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { home } from './store.mjs'
import { entry, locale, localeTag, setLocale } from './i18n.mjs'

let checked = 0

// Lê a flag 'locale' sem criar nem migrar o banco: só leitura, e só se ele existir.
export function savedLocale(folder = home) {
  const file = join(folder, 'state.sqlite')
  if (!existsSync(file)) return null
  let db
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const row = db.prepare("SELECT value FROM flags WHERE key='locale'").get()
    const value = row ? JSON.parse(row.value) : null
    return typeof value === 'string' ? value : null
  } catch {
    return null
  } finally {
    try { db?.close() } catch {}
  }
}

// Relê o idioma guardado a cada 15 s no máximo: a pessoa pode trocar o idioma do Orca.
export async function syncLocale(read = savedLocale) {
  if (Date.now() - checked < 15000) return locale()
  checked = Date.now()
  const tag = read()
  return tag ? setLocale(tag) : locale()
}

const unquote = value => value.replace(/\\'/g, "'")

// Nos cartões, data-i18n só vale para elementos de texto puro: a tradução entra
// como textContent, sem marcação.
// Chaves usadas por um HTML: t('…'), tn(n, '…', '…'), data-i18n e atributos marcados.
export function htmlKeys(html) {
  const keys = new Set()
  for (const match of html.matchAll(/\btn\(\s*[^,]+,\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(unquote(match[1]))
  for (const match of html.matchAll(/(?<![\w.])t\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(unquote(match[1]))
  for (const match of html.matchAll(/<(\w+)[^>]*\sdata-i18n>([\s\S]*?)<\/\1>/g)) keys.add(match[2].trim())
  for (const match of html.matchAll(/<[^>]*data-i18n-(?:label|title|placeholder)[^>]*>/g)) {
    for (const attr of match[0].matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)) keys.add(attr[1])
  }
  return keys
}

const runtime = `(()=>{const L=window.legionI18n;document.documentElement.lang=L.lang
const fill=(s,p)=>p?s.replace(/\\{(\\w+)\\}/g,(m,k)=>Object.hasOwn(p,k)?String(p[k]):m):s
let rules;try{rules=new Intl.PluralRules(L.lang)}catch{rules=new Intl.PluralRules('en')}
window.t=(s,p)=>{const v=L.messages[s];return fill(typeof v==='string'&&v?v:s,p)}
window.tn=(n,a,b,p={})=>{const v=L.messages[a],q={n,...p};if(v&&typeof v==='object'){const f=v[rules.select(n)]??v.other??v.one;if(typeof f==='string'&&f)return fill(f,q)}return fill(n===1?a:b,q)}
for(const n of document.querySelectorAll('[data-i18n]')){n.dataset.i18nSource??=n.textContent.trim();n.textContent=t(n.dataset.i18nSource)}
for(const[a,k]of[['aria-label','i18nLabel'],['title','i18nTitle'],['placeholder','i18nPlaceholder']])for(const n of document.querySelectorAll('[data-'+k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())+']')){const s=n.dataset[k]||n.getAttribute(a)||'';n.dataset[k]=s;n.setAttribute(a,t(s))}})()`

// Devolve o HTML com as traduções do idioma ativo antes do primeiro <script>,
// que vem depois da marcação: os textos fixos já saem traduzidos para o script.
export function localizeHtml(html) {
  const messages = {}
  for (const key of htmlKeys(html)) {
    const value = entry(key)
    if (value !== null) messages[key] = value
  }
  const data = JSON.stringify({ lang: localeTag(), messages }).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, c => '\\u' + c.charCodeAt(0).toString(16))
  const block = `<script>window.legionI18n=${data};${runtime}</script>\n`
  const at = html.indexOf('<script>')
  const tagged = html.replace(/<html lang="[^"]*"/, `<html lang="${localeTag()}"`)
  return at === -1 ? tagged : tagged.replace('<script>', block + '<script>')
}
