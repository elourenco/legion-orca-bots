// O lado do worker da aba Graph: lista, fila, instalação do CodeGraph e a ferramenta do bot.
import { realpath } from 'node:fs/promises'
import { changeGraph, graphHome, graphList, graphSnapshot, graphState, graphVersion, teamFolder } from './code-index.mjs'
import { projectFacts, projectNotes } from './code-index-facts.mjs'
import { createCodeIndexer } from './code-indexer.mjs'
import { selectionInventory } from './orca.mjs'
import { detectStack } from './project-stack.mjs'
import { requireState } from './store.mjs'
import { selectedRepositoryTargets } from './targets.mjs'

const toolName = 'codegraph'
const patience = { timeout: 45000 }
const graphTools = 'search,callers,callees,impact,files,explore'
const seenKey = 'graphSeen'
const stackAge = 10 * 60 * 1000
const quoted = value => JSON.stringify(value)

/** O comando que o Orca guarda no bot. Só o agendador do Legion grava no índice, por isso --no-watch. */
export const botCommand = ({ program, folder }) =>
  `env CODEGRAPH_MCP_TOOLS=${graphTools} CODEGRAPH_TELEMETRY=0 CODEGRAPH_NO_UPDATE_CHECK=1 ${quoted(program)} serve --mcp --path ${quoted(folder)} --no-watch --no-telemetry`
export const installCommand = base => `npm install --prefix ${quoted(base + '/app')} --ignore-scripts @colbymchenry/codegraph@${graphVersion}`

export function botConnection(read) {
  const own = async (id, signal) => {
    const tools = await read(['bot', 'tools', '--bot', id], signal, patience)
    requireState(Array.isArray(tools?.own), 'unavailable')
    return tools.own.find(row => row?.name?.toLowerCase() === toolName)
  }
  return {
    async connect(domain, { program, folder }, signal) {
      const row = await own(domain.botId, signal)
      // Uma ferramenta com este nome que a pessoa cadastrou continua sendo dela.
      if (row) return { state: 'connected', owned: JSON.stringify(row).includes(folder) }
      await read(['bot', 'tools', 'add', botCommand({ program, folder }), '--name', toolName, '--bot', domain.botId], signal, patience)
      return { state: await own(domain.botId, signal) ? 'connected' : 'failed', owned: true }
    },
    async disconnect(bot, signal) {
      if (await own(bot.id, signal)) await read(['bot', 'tools', 'rm', toolName, '--bot', bot.id], signal, patience)
    },
  }
}

export function registerCodeIndex({ handle, host, store, read, changed = () => {}, post, environment, tool, mirror, settle }) {
  const notify = () => { post?.('graph', { at: Date.now() }); changed() }
  const indexer = createCodeIndexer(store, { onChange: notify, ...botConnection(read), ...(environment ? { environment } : {}), ...(tool ? { tool } : {}),
    ...(mirror ? { mirror } : {}), ...(settle ? { settle } : {}) })
  const facts = new Map()
  const stacks = new Map()
  let installing = null, installError = null
  const team = id => {
    requireState(!store().deletedDomains().has(id), 'conflict')
    return store().domain(id)
  }
  async function tagsOf(root, signal) {
    const known = stacks.get(root)
    if (known && Date.now() - known.at < stackAge) return known.tags
    const { tags } = await detectStack(root, signal).catch(() => ({ tags: [] }))
    if (!signal?.aborted) stacks.set(root, { at: Date.now(), tags })
    return tags
  }
  async function view(domain, signal) {
    const snapshot = graphSnapshot(store(), domain)
    const program = { installed: await indexer.tool().installed(), installing: Boolean(installing), error: installError, version: graphVersion, command: installCommand(graphHome(store())), folder: graphHome(store()) }
    const projects = await Promise.all(snapshot.projects.map(async project => ({ ...project, tags: await tagsOf(project.root, signal) })))
    return { ...snapshot, projects, program }
  }

  handle('graph', async ({ domainId }, signal) => view(team(domainId), signal))
  // O raio-x só é relido quando o índice muda. Uma falha nele não esconde o resto da tela.
  handle('graphProject', ({ domainId, key }) => {
    const domain = team(domainId)
    const project = graphSnapshot(store(), domain).projects.find(row => row.key === key)
    requireState(project, 'changed')
    const { branch = '' } = graphState(store(), domain.id).projects[key] ?? {}
    const notes = projectNotes(store(), domain, project)
    if (!project.on || !project.files) return { key, branch, notes, facts: null }
    const id = domain.id + ' ' + key, stamp = graphSnapshot(store(), domain).index?.at
    if (facts.get(id)?.stamp !== stamp) {
      let read = null
      try { read = projectFacts(teamFolder(graphHome(store()), domain.id), project.folder) } catch {}
      facts.set(id, { stamp, read })
    }
    return { key, branch, notes, facts: facts.get(id).read }
  })
  handle('graphSeen', () => { store().setFlag(seenKey, true); return { ok: true } })
  // Projetos do Orca que ainda não estão na lista, inclusive os que a pessoa removeu dela.
  handle('graphChoices', async ({ domainId }, signal) => {
    const domain = team(domainId)
    const { projects, status } = await selectionInventory(host, signal, read)
    const listed = new Set(graphList(store(), domain).projects.map(row => row.root))
    // A lista guarda o caminho real; o Orca pode informar o mesmo projeto por um link.
    const rows = await Promise.all(projects.map(async ({ id, name, groupId, groupName, path }) => ({ id, name, groupId, groupName, root: await realpath(path).catch(() => path) })))
    // Vai o inventário todo: o nome de um grupo depende de quem já está na lista.
    return { status, projects: rows.map(row => ({ ...row, listed: listed.has(row.root) })) }
  })
  handle('graphSet', async ({ domainId, action, key, value, on, projectIds }, signal) => {
    let domain = team(domainId), targets
    if (action === 'add') {
      requireState(Array.isArray(projectIds) && projectIds.length > 0 && projectIds.length <= 130, 'setup')
      const { projects } = await selectionInventory(host, signal, read)
      const selected = projectIds.map(id => projects.find(row => row.id === id))
      requireState(selected.every(Boolean), 'changed')
      targets = await selectedRepositoryTargets(selected, { signal })
      domain = team(domainId)
    }
    changeGraph(store(), domain, { action, key, value, on, targets })
    void indexer.tick()
    notify()
    return view(domain, signal)
  })
  handle('graphSync', ({ domainId }, signal) => {
    const domain = team(domainId)
    void indexer.force(domain.id)
    return view(domain, signal)
  })
  // Baixar e instalar leva mais do que um pedido do painel pode esperar: roda aqui, e a aba acompanha.
  handle('graphInstall', async ({ domainId }, signal) => {
    const domain = team(domainId)
    if (!installing && !await indexer.tool().installed()) {
      installError = null
      store().audit(domain.id, 'graph:install', { version: graphVersion })
      installing = indexer.tool().install().catch(error => { installError = error.detail ?? 'failed' })
        .finally(() => { installing = null; notify(); void indexer.tick() })
      notify()
    }
    return view(domain, signal)
  })
  return {
    indexer,
    // Um ponto na aba, até a primeira visita, para quem já tinha equipe quando a aba surgiu.
    fresh: () => store().list().length > 0 && !store().flag(seenKey, false),
    dispose: () => indexer.dispose(),
  }
}
