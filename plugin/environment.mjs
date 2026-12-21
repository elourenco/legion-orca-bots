import { acceptsEffort, isAgentId, requiresModel } from './agents.mjs'
import { isCatalogName } from './profiles.mjs'

// O que este computador tem: agentes instalados, modelos de cada um e MCPs do Orca.
// null quer dizer que a leitura falhou, diferente de uma lista vazia.
const preference = ['claude', 'codex', 'antigravity']
const age = 5 * 60 * 1000

// 'Sentry (leitura sob demanda)', 'legion-context7' e 'XcodeBuildMCP' são nomes do
// pacote ou variações do servidor que a pessoa cadastrou.
const serverKey = name => name.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '')
  .replace(/^legion(?=.)/, '').replace(/^mcp(?=.)|(?<=.)mcp$/g, '')

export function matchServers(wanted, servers) {
  const found = wanted.map(name => servers.find(server => server === name) ??
    servers.find(server => serverKey(server) === serverKey(name))).filter(Boolean)
  return [...new Set(found)]
}

export function computer(read) {
  let cached = null
  async function load(wanted, signal) {
    const [installed, mcp] = await Promise.all([
      read(['agent', 'installed'], signal).catch(() => null),
      read(['mcp', 'list'], signal).catch(() => null),
    ])
    signal?.throwIfAborted()
    const agents = Array.isArray(installed?.agents) ? installed.agents.filter(row => isAgentId(row?.id)) : null
    const servers = Array.isArray(mcp?.servers) ? mcp.servers.map(row => row?.name).filter(isCatalogName) : null
    const ids = agents?.map(row => row.id) ?? []
    const fallback = agents?.find(row => row.default === true)?.id ?? preference.find(id => ids.includes(id)) ?? ids[0] ?? null
    const models = {}
    await Promise.all([...new Set([...wanted, fallback])].filter(id => ids.includes(id)).map(async id => {
      const reply = await read(['agent', 'models', '--agent', id], signal).catch(() => null)
      const rows = (Array.isArray(reply) ? reply.find(row => row.agent === id) : reply)?.models
      if (Array.isArray(rows)) models[id] = rows.filter(row => typeof row?.id === 'string')
    }))
    signal?.throwIfAborted()
    return { agents: agents && ids, servers, fallback, models }
  }
  return async (profiles, signal, { fresh = false } = {}) => {
    const wanted = [...new Set(profiles.map(profile => profile.agente))]
    if (fresh || !cached || Date.now() - cached.at > age || wanted.some(id => !cached.wanted.includes(id))) {
      cached = { at: Date.now(), wanted, value: await load(wanted, signal) }
    }
    return cached.value
  }
}

const offered = (rows, model) => rows.find(row => row.id === model || row.resolvedModel === model)

export function profileGap(profile, { agents, models }) {
  if (!agents) return null
  if (!agents.includes(profile.agente)) return 'agent'
  const rows = models[profile.agente]
  return profile.modelo && rows?.length && !offered(rows, profile.modelo) ? 'model' : null
}

// Troca só o que não existe aqui: agente ausente pelo agente padrão, modelo que o
// agente não oferece pelo padrão dele e MCPs do pacote pelos cadastrados no Orca.
export function fitProfiles(profiles, machine, { lead = true } = {}) {
  const adjusted = []
  const next = profiles.map(profile => {
    const mcp = matchServers(profile.mcp, machine.servers ?? [])
    const fitted = { ...profile, mcp, github_toolsets: mcp.includes('GitHub') ? profile.github_toolsets : '' }
    const gap = !lead && profile.id === 'orchestrator' ? null : profileGap(profile, machine)
    const agente = gap === 'agent' ? machine.fallback : profile.agente
    if (!gap || !agente) return fitted
    const rows = machine.models[agente] ?? []
    const model = rows.find(row => row.isDefault === true) ?? rows[0]
    const modelo = model?.id ?? profiles.find(item => item.agente === agente)?.modelo ?? ''
    if (!modelo && requiresModel(agente)) return fitted
    const efforts = (model?.efforts ?? []).map(row => row?.value ?? row)
    const usable = effort => acceptsEffort(agente, effort) && (!efforts.length || efforts.includes(effort))
    const esforco = [profile.esforco, model?.defaultEffort, 'medium', ...efforts].find(effort => effort && usable(effort)) ?? profile.esforco
    adjusted.push({ id: profile.id, name: profile.nome, reason: gap, from: profile.agente, to: agente })
    return { ...fitted, agente, modelo, esforco }
  })
  return { profiles: next, adjusted }
}
