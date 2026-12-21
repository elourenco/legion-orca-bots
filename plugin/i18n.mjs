// Tradução da interface do Legion nos idiomas do Orca.
//
// O texto em português (Brasil) é a fonte e também a chave: t('Voltar') devolve
// a tradução do idioma ativo ou o próprio texto. Placeholders usam {nome}.
// Plurais usam tn(n, singular, plural): a chave é o singular, e o catálogo
// guarda as formas de Intl.PluralRules ({ one, few, many, other }).
//
// Os catálogos ficam em ./locales/<idioma>.mjs e são carregados sob demanda,
// antes da primeira renderização (setLocale no início do painel).

// Os mesmos idiomas do seletor do Orca (Configurações → Idioma).
export const LOCALES = Object.freeze([
  { id: 'en', tag: 'en', name: 'English' },
  { id: 'zh', tag: 'zh-CN', name: '中文（简体）' },
  { id: 'zh-Hant', tag: 'zh-TW', name: '繁體中文（台灣）' },
  { id: 'ko', tag: 'ko', name: '한국어' },
  { id: 'ja', tag: 'ja', name: '日本語' },
  { id: 'es', tag: 'es', name: 'Español' },
  { id: 'fr', tag: 'fr', name: 'Français' },
  { id: 'pt', tag: 'pt-BR', name: 'Português (Brasil)' },
  { id: 'ru', tag: 'ru', name: 'Русский' },
  { id: 'tr', tag: 'tr', name: 'Türkçe' },
  { id: 'de', tag: 'de', name: 'Deutsch' },
])
export const SOURCE = 'pt'
const FALLBACK = 'en'

// Carregadores estáticos: o validador de plugins do Orca só aceita imports literais.
const loaders = {
  en: () => import('./locales/en.mjs'),
  zh: () => import('./locales/zh.mjs'),
  'zh-Hant': () => import('./locales/zh-Hant.mjs'),
  ko: () => import('./locales/ko.mjs'),
  ja: () => import('./locales/ja.mjs'),
  es: () => import('./locales/es.mjs'),
  fr: () => import('./locales/fr.mjs'),
  ru: () => import('./locales/ru.mjs'),
  tr: () => import('./locales/tr.mjs'),
  de: () => import('./locales/de.mjs'),
}

let active = SOURCE
let messages = null
let rules = new Intl.PluralRules('pt-BR')
const listeners = new Set()

// BCP-47 do Orca → um dos idiomas acima. Chinês tradicional cobre TW/HK/MO.
// Fora da lista, o painel usa inglês, como o próprio Orca.
export function resolveLocale(tag) {
  if (typeof tag !== 'string' || !tag.trim()) return FALLBACK
  const value = tag.trim().replace(/_/g, '-')
  const lower = value.toLowerCase()
  if (lower.startsWith('plugin:')) return resolveLocale(value.slice(value.lastIndexOf('/') + 1))
  const [language, ...rest] = lower.split('-')
  if (language === 'zh') {
    return rest.some(part => ['hant', 'tw', 'hk', 'mo'].includes(part)) ? 'zh-Hant' : 'zh'
  }
  return LOCALES.some(item => item.id === language) ? language : FALLBACK
}

export const locale = () => active
// Tag para Intl (datas, números, ordenação) e para o atributo lang.
export const localeTag = () => LOCALES.find(item => item.id === active)?.tag ?? 'pt-BR'

export async function setLocale(tag) {
  const id = resolveLocale(tag)
  let next = null
  if (id !== SOURCE) {
    try {
      next = (await loaders[id]()).default
    } catch {
      next = null
    }
  }
  active = next || id === SOURCE ? id : SOURCE
  messages = next
  rules = new Intl.PluralRules(localeTag())
  if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = localeTag()
  for (const listener of listeners) listener(active)
  return active
}

// Para testes e para o worker, que recebe o idioma do painel.
export function useCatalog(id, catalog) {
  active = id
  messages = id === SOURCE ? null : catalog
  rules = new Intl.PluralRules(localeTag())
}

export function onLocale(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function fill(text, params) {
  if (!params) return text
  return text.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(params, key) ? String(params[key]) : match)
}

// Valor cru do catálogo ativo (texto ou formas de plural), para embutir nos cartões do chat.
export const entry = source => messages && Object.hasOwn(messages, source) ? messages[source] : null

export function t(source, params) {
  const value = messages && Object.hasOwn(messages, source) ? messages[source] : null
  return fill(typeof value === 'string' && value ? value : source, params)
}

// tn(2, '{n} bot', '{n} bots') → "2 bots". O catálogo traduz pela chave singular.
export function tn(n, singular, plural, params = {}) {
  const values = { n, ...params }
  const entry = messages && Object.hasOwn(messages, singular) ? messages[singular] : null
  if (entry && typeof entry === 'object') {
    const form = entry[rules.select(n)] ?? entry.other ?? entry.one
    if (typeof form === 'string' && form) return fill(form, values)
  }
  return fill(n === 1 ? singular : plural, values)
}

// Junta itens com a conjunção do idioma: "a, b e c", "a, b and c".
export function list(items) {
  const values = items.filter(item => item !== undefined && item !== null && item !== '').map(String)
  if (values.length < 2) return values[0] ?? ''
  try {
    return new Intl.ListFormat(localeTag(), { style: 'long', type: 'conjunction' }).format(values)
  } catch {
    return values.slice(0, -1).join(', ') + ' ' + t('e') + ' ' + values.at(-1)
  }
}

// Ordenação estável no idioma ativo.
export const compare = (a, b) => String(a).localeCompare(String(b), localeTag())

// Marca um texto para extração sem traduzir agora (constantes de módulo).
export const mark = source => source

// Traduz os nós estáticos do HTML marcados com data-i18n, data-i18n-label,
// data-i18n-title e data-i18n-placeholder. O texto original vira a chave.
export function translateDocument(root = typeof document !== 'undefined' ? document : null) {
  if (!root) return
  for (const node of root.querySelectorAll('[data-i18n]')) {
    node.dataset.i18nSource ??= node.innerHTML.trim()
    node.innerHTML = t(node.dataset.i18nSource)
  }
  for (const [attribute, key] of [['aria-label', 'i18nLabel'], ['title', 'i18nTitle'], ['placeholder', 'i18nPlaceholder']]) {
    for (const node of root.querySelectorAll(`[data-${key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}]`)) {
      const source = node.dataset[key] || node.getAttribute(attribute) || ''
      node.dataset[key] = source
      node.setAttribute(attribute, t(source))
    }
  }
}
