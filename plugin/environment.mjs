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
  async function load(wanted, signal, inventory) {
    const [installed, mcp] = await Promise.all([
      read(['agent', 'installed'], signal).catch(() => null),
      inventory ? (['ready', 'partial'].includes(inventory.discoveryStatus)
        ? { servers: inventory.integrations.filter(row => row.source === 'orca') } : null)
        : read(['mcp', 'list'], signal).catch(() => null),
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
    // Agentes que sempre listam modelos e desta vez não responderam: nada foi conferido neles.
    const unread = wanted.filter(id => ids.includes(id) && requiresModel(id) && !models[id]?.length)
    return { agents: agents && ids, servers, fallback, models, unread }
  }
  return async (profiles, signal, { fresh = false, inventory } = {}) => {
    const wanted = [...new Set(profiles.map(profile => profile.agente))]
    if (fresh || !cached || Date.now() - cached.at > age || wanted.some(id => !cached.wanted.includes(id))) {
      cached = { at: Date.now(), wanted, value: await load(wanted, signal, inventory) }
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

// Família do modelo sem a versão: 'claude-opus-5-5' e 'claude-opus-5-6' são 'claude-opus'.
const family = id => id.toLowerCase().split(/[-_.]/).filter(part => !/^\d/.test(part)).join('-')
// Família mais leve de cada agente, usada por quem implementa quando o agente do pacote falta.
const lighter = { claude: 'claude-sonnet', codex: 'gpt-sol', antigravity: 'gemini-carbon' }
const verifiers = new Set(['qa-engineer', 'reviewer', 'product-designer'])

const preferred = rows => rows.find(row => row.isDefault === true) ?? rows[0]
const inFamily = (rows, name) => rows.find(row => family(row.id) === name)

// Sugere só o que o Orca oferece neste computador. O pacote vale enquanto existe aqui.
// Modelo aposentado vira o mais novo da mesma família. Agente ausente vira um instalado,
// de preferência diferente do de quem escreve o código para quem o verifica.
// MCPs do pacote viram os cadastrados no Orca.
export function fitProfiles(profiles, machine, { lead = true } = {}) {
  const gaps = new Map(profiles.map(profile =>
    [profile.id, !lead && profile.id === 'orchestrator' ? null : profileGap(profile, machine)]))
  const rowsOf = agent => machine.models[agent] ?? []
  const author = profiles.find(profile => profile.id === 'developer')
  const authorAgent = author && (gaps.get(author.id) === 'agent' ? machine.fallback : author.agente)

  function agentFor(profile) {
    if (gaps.get(profile.id) !== 'agent') return profile.agente
    const other = verifiers.has(profile.id) && [machine.fallback, ...machine.agents]
      .find(id => id && id !== authorAgent && rowsOf(id).length)
    return other || machine.fallback
  }
  function choose(profile, agente, model) {
    const modelo = model?.id ?? profiles.find(item => item.agente === agente)?.modelo ?? ''
    if (!modelo && requiresModel(agente)) return null
    const efforts = (model?.efforts ?? []).map(row => row?.value ?? row)
    const usable = effort => acceptsEffort(agente, effort) && (!efforts.length || efforts.includes(effort))
    const esforco = [profile.esforco, model?.defaultEffort, 'medium', ...efforts].find(effort => effort && usable(effort)) ?? profile.esforco
    return { agente, modelo, esforco }
  }

  const chosen = new Map()
  for (const profile of profiles) {
    const gap = gaps.get(profile.id)
    const agente = gap && agentFor(profile)
    if (!agente) continue
    const rows = rowsOf(agente)
    const model = (gap === 'model' ? inFamily(rows, family(profile.modelo))
      : profile.id === 'developer' && inFamily(rows, lighter[agente])) || preferred(rows)
    const values = choose(profile, agente, model)
    if (values) chosen.set(profile.id, values)
  }

  // Dois pareceres do mesmo modelo não são independentes: um deles muda, se houver outro.
  const current = id => chosen.get(id) ?? profiles.find(profile => profile.id === id)
  const [qa, reviewer] = [current('qa-engineer'), current('reviewer')]
  if (qa && reviewer && qa.modelo && qa.agente === reviewer.agente && qa.modelo === reviewer.modelo) {
    const id = ['qa-engineer', 'reviewer'].find(key => chosen.has(key))
    const writer = current('developer')
    const rows = rowsOf(qa.agente).filter(row => row.id !== qa.modelo && row.efforts?.length)
    const other = inFamily(rows, family(qa.modelo)) ?? rows.find(row => writer?.agente !== qa.agente || family(row.id) !== family(writer.modelo))
    if (id && other) chosen.set(id, choose(profiles.find(profile => profile.id === id), qa.agente, other))
  }

  const adjusted = []
  const next = profiles.map(profile => {
    const mcp = matchServers(profile.mcp, machine.servers ?? [])
    const fitted = { ...profile, mcp, github_toolsets: mcp.includes('GitHub') ? profile.github_toolsets : '' }
    const values = chosen.get(profile.id)
    if (!values) return fitted
    adjusted.push({ id: profile.id, name: profile.nome, reason: gaps.get(profile.id), from: profile.agente, to: values.agente,
      model: modelLabel(values, machine) })
    return { ...fitted, ...values }
  })
  return { profiles: next, adjusted }
}

export function modelLabel({ agente, modelo }, { models }) {
  return offered(models[agente] ?? [], modelo)?.label || modelo
}

// Modelos em uso por agente, na ordem da equipe, para o Resumo do setup.
export function modelSummary(profiles, machine) {
  const groups = new Map()
  for (const profile of profiles) {
    const label = modelLabel(profile, machine)
    const key = profile.agente + ' ' + label
    if (!groups.has(key)) groups.set(key, { agent: profile.agente, model: label, ids: [], names: [] })
    groups.get(key).ids.push(profile.id)
    groups.get(key).names.push(profile.nome || profile.id)
  }
  return [...groups.values()]
}
