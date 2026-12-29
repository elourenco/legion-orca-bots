// Índice do código da equipe (CodeGraph): o que entra nele, em que ordem e em que pé está.
// Este módulo só lê e grava o estado. Quem copia arquivos e roda o CodeGraph é o code-indexer.mjs.
import { join } from 'node:path'
import { home, requireState } from './store.mjs'
import { repositoryTargets } from './targets.mjs'

export const graphVersion = '1.6.7'
export const intervals = { min: 5, max: 1440, default: 15 }
const minute = 60 * 1000
const preferenceKey = domainId => 'codeIndex:' + domainId
const stateKey = domainId => 'codeIndexState:' + domainId
const fold = value => value.normalize('NFC').toLowerCase()
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// Tudo fica na pasta do Legion: a do plugin instalado é conferida pelo Orca e trocada a cada versão.
export const graphHome = store => join(store.folder ?? home, 'codegraph')
export const programPath = base => join(base, 'app', 'node_modules', '@colbymchenry', `codegraph-${process.platform}-${process.arch}`, 'bin', 'codegraph')
export const teamFolder = (base, domainId) => {
  requireState(uuid.test(domainId), 'context')
  return join(base, 'teams', domainId)
}

// O comando que os agentes recebem: um por equipe, só de consulta, preso ao índice dela.
export const consultPath = (base, domainId) => { requireState(uuid.test(domainId), 'context'); return join(base, 'bin', domainId) }

// A versão anterior do índice, para religar um projeto sem indexar tudo outra vez.
export const previousPath = (base, domainId) => { requireState(uuid.test(domainId), 'context'); return join(base, 'previous', domainId + '.db') }

const preference = (store, domainId) => store.flag(preferenceKey(domainId), null)
export const graphState = (store, domainId) => ({ projects: {}, ...store.flag(stateKey(domainId), {}) })
export const saveGraphState = (store, domainId, change) => {
  const next = { ...graphState(store, domainId), ...change }
  store.setFlag(stateKey(domainId), next)
  return next
}
export const clearGraphState = (store, domainId) => store.clearFlag(stateKey(domainId))
export const graphStates = store => store.db.prepare("SELECT key FROM flags WHERE key LIKE 'codeIndexState:%'").all().map(row => row.key.slice('codeIndexState:'.length))

/**
 * A lista da aba: os projetos da equipe e os que a pessoa trouxe só para consulta.
 * Sem preferência gravada, todos aparecem desligados e nada é escrito. Numa equipe que já usa o Graph,
 * um projeto que acabou de entrar nela vem ligado, no fim da fila.
 */
export function graphList(store, domain) {
  const saved = preference(store, domain.id)
  const rows = new Map((saved?.projects ?? []).map(row => [row.key, row]))
  const active = (saved?.projects ?? []).some(row => row.state === 'on')
  const members = repositoryTargets(domain)
  const keys = new Set(members.map(target => target.key))
  const list = members.map(target => ({ target, member: true, state: rows.get(target.key)?.state ?? (active ? 'on' : 'off'), order: rows.get(target.key)?.order ?? Infinity }))
  for (const row of rows.values()) if (!keys.has(row.key) && row.target) list.push({ target: row.target, member: false, state: row.state, order: row.order })
  // O nome vira pasta e primeira parte do caminho nos resultados: precisa ser único.
  const taken = new Set()
  return {
    decided: Boolean(saved),
    interval: saved?.interval ?? intervals.default,
    projects: list.filter(row => row.state !== 'removed').map(({ target, member, state, order }) => {
      let folder = target.alias
      for (let n = 2; taken.has(fold(folder)); n++) folder = target.alias + '-' + n
      taken.add(fold(folder))
      return { key: target.key, name: target.name, folder, root: target.root, target, member, on: state === 'on', order }
    }),
  }
}
export const enabledProjects = (store, domain) => graphList(store, domain).projects.filter(row => row.on)
  .sort((a, b) => a.order - b.order || a.folder.localeCompare(b.folder))

/** `action`: on, off, remove, add (com `targets`), interval (com `value`) ou setup (com `on`). */
export function changeGraph(store, domain, { action, key, targets, value, on }) {
  return store.atomic(() => {
    const { interval } = graphList(store, domain)
    const members = new Set(repositoryTargets(domain).map(target => target.key))
    const saved = preference(store, domain.id)
    // A primeira escolha grava a lista inteira: ligar um projeto não pode ligar os outros por tabela.
    const listed = new Set((saved?.projects ?? []).map(row => row.key))
    const rows = [...(saved?.projects ?? []), ...graphList(store, domain).projects.filter(row => !listed.has(row.key))
      .map(row => ({ key: row.key, state: row.on ? 'on' : 'off', order: 0 }))]
    let order = rows.reduce((max, row) => Math.max(max, row.order || 0), 0)
    const turn = (row, state) => { if (state === 'on' && row.state !== 'on') row.order = ++order; row.state = state }
    let next = interval
    if (action === 'interval') {
      requireState(Number.isSafeInteger(value) && value >= intervals.min && value <= intervals.max, 'setup')
      next = value
    } else if (action === 'setup') {
      // O setup só decide pela equipe que ainda não decidiu.
      if (saved) return false
      for (const row of rows) turn(row, on === true ? 'on' : 'off')
    } else if (action === 'add') {
      requireState(Array.isArray(targets) && targets.length > 0 && targets.length <= 130, 'setup')
      for (const target of targets) {
        let row = rows.find(item => item.key === target.key)
        if (!row) rows.push(row = { key: target.key, state: 'off', order: 0 })
        if (!members.has(target.key)) row.target = { ...target, primary: false }
        turn(row, 'on')
      }
    } else {
      const row = rows.find(item => item.key === key)
      requireState(row && ['on', 'off', 'remove'].includes(action), 'changed')
      if (action === 'remove' && !members.has(key)) rows.splice(rows.indexOf(row), 1)
      else turn(row, action === 'remove' ? 'removed' : action)
    }
    // Um projeto que saiu da equipe não fica guardado, a menos que tenha vindo só para consulta.
    store.setFlag(preferenceKey(domain.id), { interval: next, projects: rows.filter(row => members.has(row.key) || row.target) })
    store.audit(domain.id, 'graph:' + action, { ...(key ? { key } : {}), ...(targets ? { keys: targets.map(row => row.key) } : {}),
      ...(action === 'interval' ? { value } : {}), ...(action === 'setup' ? { on: on === true } : {}) })
    return true
  })
}

export const alive = pid => { try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } }
// O que está rodando agora. Um registro deixado por um Orca que fechou no meio não vale.
export const runningNow = state => state.running && alive(state.running.pid) && Date.now() - state.running.at < 30 * minute ? state.running : null
// Falha repetida espera cada vez mais, até uma hora.
export const retryAt = row => row?.failures ? row.failedAt + Math.min(60, 2 ** (row.failures - 1)) * minute : 0
const indexed = (row, project) => Boolean(row?.at) && row.folder === project.folder && row.root === project.root

/** A fila, na ordem em que as chaves foram ligadas. */
export const graphQueue = (store, domain) => {
  const state = graphState(store, domain.id)
  return enabledProjects(store, domain).filter(project => !indexed(state.projects[project.key], project))
}

export function graphSnapshot(store, domain) {
  const state = graphState(store, domain.id)
  const running = runningNow(state)
  const { interval, decided, projects } = graphList(store, domain)
  const waiting = graphQueue(store, domain).filter(project => project.key !== running?.key).map(project => project.key)
  return {
    decided, interval, running: running ? { key: running.key, step: running.step } : null,
    index: state.at ? { at: state.at, bytes: state.bytes ?? 0, files: state.files ?? 0 } : null,
    error: state.error ?? null, bot: state.bot?.id === domain.botId ? state.bot.state : null,
    projects: projects.map(project => {
      const row = state.projects[project.key]
      const ready = project.on && indexed(row, project)
      const busy = running && (running.key === project.key || (running.key === '*' && ready))
      return { key: project.key, name: project.name, folder: project.folder, member: project.member, on: project.on, root: project.root,
        state: !project.on ? 'off' : busy ? 'running' : row?.failures ? 'error' : ready ? 'ready' : 'queued',
        position: waiting.indexOf(project.key) + 1, error: project.on ? row?.error ?? null : null,
        at: ready ? state.at : null, files: ready ? row.files ?? 0 : 0, branch: row?.branch ?? '' }
    }),
  }
}

/** O que o briefing e o bot recebem. null quando não há índice pronto: tudo segue como sem o Graph. */
export function codeIndexFor(store, domain) {
  const state = graphState(store, domain.id)
  if (!state.at || state.broken) return null
  const projects = enabledProjects(store, domain).filter(project => indexed(state.projects[project.key], project))
    .map(project => ({ folder: project.folder, root: project.root, branch: state.projects[project.key].branch ?? '', commit: state.projects[project.key].commit ?? '' }))
  const base = graphHome(store)
  return projects.length ? { command: consultPath(base, domain.id), path: teamFolder(base, domain.id), at: state.at, projects } : null
}
