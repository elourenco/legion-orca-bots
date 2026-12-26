// Biblioteca de fontes: registro, validação e comparação. O mesmo caminho serve a qualquer adaptador;
// nada aqui, no painel ou no worker conhece a organização de pastas de uma fonte.
import { containsCredential, validateSkillMarkdown } from './profiles.mjs'
import { inferApplicability } from './applicability.mjs'
import { limits, openLocal, openRemote } from './source-git.mjs'
import { digest, requireState } from './store.mjs'
import { ecc } from './source-ecc.mjs'

export const reserved = Object.freeze(['legion', 'domain'])
const pageSize = 500
const operations = ['identify', 'inventory', 'normalize']

/** Só adaptadores revisados que vêm no pacote. Nenhum caminho aceita código de uma URL ou de um projeto. */
export function sourceRegistry(adapters = [ecc]) {
  const byId = new Map()
  for (const adapter of adapters) {
    requireState(/^[a-z][a-z0-9]{1,23}$/.test(adapter?.id ?? '') && !reserved.includes(adapter.id) && !byId.has(adapter.id) &&
      Number.isSafeInteger(adapter.version) && adapter.version > 0 && operations.every(name => typeof adapter[name] === 'function'), 'sourceFormat')
    byId.set(adapter.id, adapter)
  }
  return {
    get(id) {
      requireState(byId.has(id), 'sourceFormat')
      return byId.get(id)
    },
    list: () => [...byId.values()].map(({ id, name, version, format, capabilities, remote }) =>
      ({ id, name, version, format, capabilities, address: remote?.url ?? null, ref: remote?.ref ?? null })),
  }
}

// Permissivas conhecidas. As demais ficam pendentes até uma revisão própria.
const licenses = new Map([['mit', 'MIT'], ['apache-2.0', 'Apache-2.0'], ['bsd-2-clause', 'BSD-2-Clause'], ['bsd-3-clause', 'BSD-3-Clause'], ['isc', 'ISC'], ['cc-by-4.0', 'CC-BY-4.0']])
const rootLicense = text => /^\s*MIT License\b/.test(text) && /Permission is hereby granted, free of charge/.test(text) ? 'MIT'
  : /Apache License\s+Version 2\.0/.test(text) ? 'Apache-2.0' : null

/** Cabeçalho YAML simples: chaves de primeiro nível e blocos dobrados. O restante só é listado. */
export function frontMatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) return { meta: {}, body: text }
  const meta = Object.create(null)
  const lines = match[1].split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    const row = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[index])
    if (!row) continue
    let value = row[2].trim()
    const nested = []
    while (index + 1 < lines.length && /^(?:[ \t]+\S|[ \t]*$)/.test(lines[index + 1])) nested.push(lines[++index].trim())
    if (/^[>|][+-]?$/.test(value) || (!value && nested.length)) value = nested.join(' ').trim()
    else if (nested.length && !/^["'[{]/.test(value)) value = [value, ...nested].join(' ').trim()
    meta[row[1]] = value.replace(/^(["'])([\s\S]*)\1$/, '$2').replaceAll('\\"', '"')
  }
  return { meta: { ...meta }, body: text.slice(match[0].length) }
}

// Conteúdo dinâmico, instalação automática e concessões embutidas não entram, nem como prévia ativável.
const contentRules = [
  ['dynamic', /(?:^|\s)!`[^`\n]+`|\$ARGUMENTS\b|\$\{?CLAUDE_[A-Z_]+|\$\{?\w*PLUGIN_ROOT\b/m],
  ['install', /\b(?:curl|wget)\b[^\n|]{0,400}\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\bnpm\s+(?:i|install)\s+(?:-g|--global)\b|\bnpx\s+(?:-y|--yes)\b|\/plugin\s+(?:install|marketplace)\b|\b(?:claude|codex)\s+(?:mcp\s+add|plugin)\b|\bnpx\s+skills\s+add\b/],
  // O mesmo script baixado sem pipe: bash <(curl …), sh -c "$(curl …)" e curl -o x && sh x.
  ['install', /(?:\b(?:ba|z)?sh|\bsource|(?<=^|\s)\.)\s+(?:-\w+\s+)*<\(\s*(?:curl|wget)\b|\b(?:eval|(?:ba|z)?sh\s+-c)\s+["']?\$\(\s*(?:curl|wget)\b|\b(?:curl|wget)\b[^\n]{0,400}(?:&&|;)\s*(?:chmod\b[^\n;&]{0,200}(?:&&|;)\s*)?(?:sudo\s+)?(?:(?:ba|z)?sh\s+\S|\.\/\S)/m],
  ['grant', /\b(?:dangerously-skip-permissions|bypassPermissions|dangerously-bypass-approvals)\b|(?<![\w-])--yolo(?![\w-])/],
]
export function contentReasons(text) {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > limits.text) return ['size']
  const reasons = containsCredential(text) ? ['credential'] : validateSkillMarkdown(text) ? ['format'] : []
  return [...new Set([...reasons, ...contentRules.filter(([, pattern]) => pattern.test(text)).map(([code]) => code)])]
}

// Referências relativas que o worker não receberia. Endereços e âncoras não contam.
export const relativeLinks = text => [...text.matchAll(/\]\((?!https?:|mailto:|#|<)([^)\s]+)/g)].map(match => match[1].split('#')[0]).filter(Boolean)

/** A adaptação mantém o corpo e refaz o cabeçalho só com nome e descrição. */
export const adapted = (id, description, body) =>
  `---\nname: ${id.replaceAll('/', '-')}\ndescription: ${JSON.stringify(description.replace(/\s+/g, ' ').trim().slice(0, 1000))}\n---\n\n${body.trim()}\n`

const portable = path => path.normalize('NFC').toLowerCase()
function checkPaths(entries) {
  const seen = new Set()
  for (const { path } of entries) {
    requireState(path.length <= 400 && !/[\\\0-\x1f\x7f]/.test(path) && !path.startsWith('/') &&
      path.split('/').every(part => part && part !== '.' && part !== '..'), 'sourceFormat')
    // Dois nomes iguais em um disco sem diferenciação de caixa trocariam de conteúdo.
    requireState(!seen.has(portable(path)), 'sourceFormat')
    seen.add(portable(path))
  }
}

const decode = bytes => {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return null }
}

/** Traduz uma árvore fixada em um índice completo. Um item ruim fica bloqueado; uma listagem parcial falha inteira. */
export async function buildIndex(adapter, tree, { signal, trusted = false } = {}) {
  checkPaths(tree.entries)
  const identity = await adapter.identify(tree)
  requireState(identity.supported === true, 'sourceFormat')
  const items = []
  for (let after = '', next; next !== null; after = next) {
    signal?.throwIfAborted()
    const page = adapter.inventory(tree, { after, limit: pageSize })
    items.push(...page.items)
    next = page.next
    requireState(next === null || next > after, 'partial')
  }
  requireState(items.length && new Set(items.map(item => item.key)).size === items.length, 'sourceFormat')
  const license = tree.entries.find(row => row.path === adapter.licenseFile && row.type === 'blob')
  const texts = await tree.read([...items.map(item => item.entry), ...(license ? [license] : [])].filter(row => row.type === 'blob' && row.mode !== '120000').map(row => row.blob))
  signal?.throwIfAborted()
  const repository = license ? rootLicense(decode(texts.get(license.blob) ?? Buffer.alloc(0)) ?? '') : null
  const folders = new Map(items.filter(item => item.folder).map(item => [item.folder, []]))
  for (const entry of tree.entries) {
    for (let cut = entry.path.lastIndexOf('/'); cut > 0; cut = entry.path.lastIndexOf('/', cut - 1)) {
      const list = folders.get(entry.path.slice(0, cut + 1))
      if (list) { list.push(entry); break }
    }
  }
  const sizes = await tree.sizes([...folders.values()].flat().filter(row => row.type === 'blob').map(row => row.blob))
  const bodies = new Map()
  const rows = items.map(item => {
    const owned = item.folder ? folders.get(item.folder) : [item.entry]
    const extra = owned.filter(row => row !== item.entry)
    const resources = extra.map(row => ({ path: item.folder ? row.path.slice(item.folder.length) : row.path, bytes: sizes.get(row.blob) ?? null, blob: row.blob }))
    const reasons = new Set()
    if (owned.some(row => row.type !== 'blob' || !['100644', '100755'].includes(row.mode))) reasons.add('link')
    const bytes = texts.get(item.entry.blob)
    const original = bytes ? decode(bytes) : null
    if (!bytes) reasons.add(reasons.has('link') ? 'link' : 'size')
    else if (original === null) reasons.add('format')
    const { meta, body } = frontMatter(original ?? '')
    const { description, license: declared, dropped } = adapter.normalize({ ...item, meta })
    const text = original === null ? null : adapted(item.id, description, body)
    if (text) for (const code of contentReasons(text)) reasons.add(code)
    const known = declared ? licenses.get(declared.toLowerCase()) : repository
    if (!known) reasons.add('license')
    if (!trusted) reasons.add('origin')
    const included = new Set(resources.map(row => row.path))
    if (relativeLinks(body).some(path => !included.has(path.replace(/^\.\//, '')))) reasons.add('reference')
    if (item.kind !== 'skill') reasons.add('kind')
    if (resources.length) reasons.add('resources')
    // Prévia: íntegro, mas de um tipo que o worker ainda não recebe. Bloqueado: tem um impedimento próprio.
    const blocked = [...reasons].some(code => !['kind', 'resources'].includes(code))
    const originalHash = original === null ? null : digest(original)
    const hash = text === null ? null : digest(text)
    if (text !== null) bodies.set(hash, text)
    const safe = value => typeof value === 'string' && !containsCredential(value) ? value.replace(/[\x00-\x1f\x7f]+/g, ' ') : ''
    return { key: item.key, kind: item.kind, id: item.id, name: safe(meta.name).slice(0, 128) || item.id, description: safe(description).slice(0, 400),
      path: item.entry.path, blob: item.entry.blob, originalHash, hash, bytes: text === null ? null : Buffer.byteLength(text), resources,
      license: { id: known ?? (safe(declared).slice(0, 60) || null), basis: declared ? 'item' : repository ? 'repository' : 'none' }, dropped,
      applies: inferApplicability(item.id.replaceAll('/', '-')), state: blocked ? 'blocked' : reasons.size ? 'preview' : 'reviewable', reasons: [...reasons].sort(),
      // Um arquivo auxiliar também muda a versão do item, mesmo com o Markdown igual. A procedência é da revisão, não do conteúdo.
      fingerprint: digest([adapter.version, originalHash, hash, resources.map(row => [row.path, row.blob]), [...reasons].filter(code => code !== 'origin').sort()]) }
  })
  return { source: adapter.id, adapter: adapter.version, format: adapter.format, release: identity.version, revision: tree.revision, trusted, items: rows, bodies }
}

/** Situação de cada item entre duas gerações. Remoção na origem é informação, nunca exclusão local. */
export function compareItems(previous, next) {
  const before = new Map(previous.map(item => [item.key, item.fingerprint]))
  const changes = new Map(next.map(item => [item.key, !before.has(item.key) ? 'new' : before.get(item.key) === item.fingerprint ? 'same' : 'changed']))
  for (const key of before.keys()) if (!changes.has(key)) changes.set(key, 'removed')
  return changes
}

/** Aprovado contra candidato. Edição dos dois lados pede resolução manual. */
export function approvalStatus(approval, item) {
  if (!item) return 'removed'
  if (approval.originalHash === item.originalHash && approval.resourcesHash === digest(item.resources)) return 'current'
  return approval.edited ? 'conflict' : 'update'
}

/** Abre a fonte pelo transporte pedido e devolve o índice. Rede só com `mode: 'remote'`. */
export async function readSource(adapter, { mode, path, ref, verified = [], signal, transport = { openLocal, openRemote } }) {
  requireState(['local', 'remote'].includes(mode) && adapter.capabilities?.[mode], 'sourceFormat')
  const opened = mode === 'local' ? await transport.openLocal(path, { ref, signal })
    : await transport.openRemote({ url: adapter.remote.url, ref: adapter.remote.ref }, { signal })
  try {
    // Um clone local prova integridade, não origem. Só um commit já visto no endereço oficial vale como procedência.
    const trusted = mode === 'remote' || [...(adapter.references ?? []), ...verified].includes(opened.tree.revision)
    return await buildIndex(adapter, opened.tree, { signal, trusted })
  } finally {
    await opened.dispose()
  }
}
