// Busca junto: o que a equipe decidiu e aprendeu, ao lado do que o código mostra hoje. Só leitura.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { codeIndexFor } from './code-index.mjs'
import { safeText } from './executions.mjs'
import { proposals } from './learning.mjs'
import { readPreferences } from './source-store.mjs'
import { requireState } from './store.mjs'
import { repositoryTargets } from './targets.mjs'

const exec = promisify(execFile)
const limits = { notes: 8, symbols: 12, terms: 3 }
const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const common = new Set(plain('para pelo pela como qual quais onde quando porque sobre entre esta este isso essa esse nossa nosso temos tem uma uns umas dos das com sem que foi ser são era chama mais menos muito fazer feito ' +
  'quero queremos preciso precisamos devo devemos pode podemos vamos diga mostre mostrar explique explicar liste listar guardar mudar mudam existe existem funciona ' +
  'the and for with from this that what when where which how why does did our are was were has have into about').split(' '))
// "notificações" encontra "notificação": as palavras longas são comparadas pelo começo.
const stem = word => word.length > 6 ? word.slice(0, Math.max(5, word.length - 3)) : word
export const topics = text => [...new Set(plain(text).split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 2 && !common.has(word)).map(stem))]

function ranked(rows, words, text) {
  return rows.map(row => {
    const found = plain(text(row)).split(/[^\p{L}\p{N}]+/u)
    return { row, score: words.filter(word => found.some(item => item.startsWith(word))).length }
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, limits.notes).map(item => item.row)
}

// Primeiro o que tem cara de nome no código (camelCase, ponto, barra, sublinhado, hífen), depois as palavras mais longas.
// Palavra com acento fica por último: quase nunca é nome de símbolo.
export function codeTerms(text) {
  const words = [...new Set(text.split(/[\s,;:"'`()[\]{}?!]+/).map(word => word.replace(/^[-.]+|[.]+$/g, '')).filter(word => word.length > 2 && !common.has(plain(word))))]
  const named = words.filter(word => /[a-z][A-Z]|[_./\\#]|\d|\p{L}-\p{L}/u.test(word))
  return [...named, ...words.filter(word => !named.includes(word)).sort((a, b) => /\P{ASCII}/u.test(a) - /\P{ASCII}/u.test(b) || b.length - a.length)].slice(0, limits.terms)
}

const search = async (index, term) => JSON.parse((await exec(index.command, ['query', '-l', String(limits.symbols), '--json', '--', term],
  { timeout: 20000, maxBuffer: 8 * 1024 * 1024, windowsHide: true })).stdout)

export async function recall(store, domain, input, { find = search } = {}) {
  requireState(input && Object.getPrototypeOf(input) === Object.prototype && Object.keys(input).every(key => ['query', 'repos'].includes(key)), 'setup')
  const query = safeText(input.query ?? '', 500)
  requireState(query && (input.repos === undefined || (Array.isArray(input.repos) && input.repos.every(repo => typeof repo === 'string'))), 'setup')
  const words = topics(query), missing = []
  const targets = repositoryTargets(domain)
  const alias = key => targets.find(target => target.key === key)?.alias
  const wanted = repo => !input.repos?.length || input.repos.includes(repo)

  const memories = ranked(store.memories(domain.id).filter(row => row.approved && (!row.profile || row.profile === 'orchestrator')), words, row => row.content + ' ' + row.origin)
    .map(row => ({ content: row.content, origin: row.origin, at: new Date(row.created).toISOString().slice(0, 10) }))
  const active = store.sourcesReady() && readPreferences(store, domain.id).learning
  const learned = !active ? [] : ranked(proposals(store, domain.id).filter(row => row.state === 'approved' && alias(row.targetKey) && wanted(alias(row.targetKey))), words, row => row.summary)
    .map(row => ({ summary: row.summary, repo: alias(row.targetKey), profile: row.profileId, ...(row.module ? { module: row.module } : {}) }))

  const index = codeIndexFor(store, domain)
  let code = null
  if (!index) missing.push('Sem índice do código: ligue os projetos na aba Graph ou busque nos arquivos.')
  else {
    const answers = await Promise.allSettled(codeTerms(query).map(term => find(index, term)))
    if (answers.length && answers.every(row => row.status === 'rejected')) missing.push('O índice do código não respondeu. Busque nos arquivos.')
    const symbols = new Map()
    // Alterna entre os termos: o primeiro não pode ocupar a lista inteira.
    const lists = answers.map(row => Array.isArray(row.value) ? row.value : [])
    for (let i = 0; i < limits.symbols; i++) for (const list of lists) {
      const node = list[i]?.node
      if (!node || node.kind === 'import' || symbols.size >= limits.symbols) continue
      const [folder] = node.filePath.split('/')
      const project = index.projects.find(row => row.folder === folder)
      if (project && wanted(folder)) symbols.set(node.id ?? node.filePath + node.startLine, { name: node.name, kind: node.kind, repo: folder, file: node.filePath.slice(folder.length + 1), line: node.startLine, ...(node.signature ? { signature: String(node.signature).slice(0, 200) } : {}) })
    }
    code = { indexedAt: new Date(index.at).toISOString(), symbols: [...symbols.values()] }
  }
  return { query, memories, learned, code, missing,
    note: 'Memórias dizem o que foi decidido, na data indicada. O código mostra como está agora. Se divergirem, diga isso e confirme no arquivo.' }
}

/** O que o bot precisa para dizer de quando é a informação. */
export function codeMap(store, domain) {
  const index = codeIndexFor(store, domain)
  return index ? { ready: true, command: index.command, indexedAt: new Date(index.at).toISOString(),
    projects: index.projects.map(({ folder, root, branch, commit }) => ({ repo: folder, root, branch, commit: commit.slice(0, 9) })) }
    : { ready: false, message: 'A equipe não tem índice do código pronto. A pessoa liga os projetos na aba Graph.' }
}
