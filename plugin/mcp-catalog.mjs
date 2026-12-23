import { isCatalogName, isProfileId } from './profiles.mjs'

export function bindingOf({ source, host, id, name, transport }) {
  return { source, host, id, name, transport }
}

export function sameBinding(a, b) {
  return a && b && a.source === b.source && a.host === b.host && a.id === b.id &&
    a.name === b.name && a.transport === b.transport
}

export const blockedServer = row => /asaas/i.test([row?.name, row?.id, row?.pluginKey].join(' '))

export function eligible(entry, profile) {
  if (entry.status !== 'available' || blockedServer(entry)) return false
  if (entry.source === 'policy') return entry.profiles.includes(profile.id)
  return !entry.agentsOff.includes(profile.agente)
}

function serverEntry(row) {
  if (!isCatalogName(row?.name)) return []
  const valid = isCatalogName(row.id) && isCatalogName(row.transport) &&
    (row.agentsOff === undefined || (Array.isArray(row.agentsOff) && row.agentsOff.every(isCatalogName)))
  if (!valid) return [{ name: row.name, source: 'orca', status: 'unverified' }]
  const entry = { source: 'orca', host: 'local', id: row.id, name: row.name,
    transport: row.transport, agentsOff: row.agentsOff ?? [], status: 'available' }
  if (isCatalogName(row.pluginKey)) entry.pluginKey = row.pluginKey
  if (blockedServer(row)) entry.status = 'unavailable'
  if (typeof row.enabledForNewWorkspaces === 'boolean') entry.enabledForNewWorkspaces = row.enabledForNewWorkspaces
  for (const key of ['enabledWorkspaceCount', 'disabledWorkspaceCount']) {
    if (Number.isSafeInteger(row[key]) && row[key] >= 0) entry[key] = row[key]
  }
  return [entry]
}

// The plugin CLI always targets --environment local. Scope cache to this worker.
export function discovery(read, policies, now = Date.now) {
  let last, pending, expires = 0
  async function load() {
    let integrations, discoveryStatus
    try {
      const result = await read(['mcp', 'list'], AbortSignal.timeout(12000))
      if (!Array.isArray(result?.servers)) throw new Error('unsupported')
      integrations = result.servers.flatMap(serverEntry)
      discoveryStatus = integrations.length === result.servers.length &&
        integrations.every(row => row.status === 'available') ? 'ready' : 'partial'
      last = { integrations, discoveryStatus }
      expires = now() + 30000
    } catch (error) {
      expires = 0
      discoveryStatus = error.name === 'TimeoutError' || error.message === 'timeout' ? 'timeout' :
        error.message === 'unsupported' || error.message === 'cli' ? 'unsupported' : 'unavailable'
      integrations = (last?.integrations ?? []).map(row => ({ ...row, status: 'stale' }))
    }
    return { integrations, discoveryStatus }
  }
  return async (refresh = false, signal) => {
    signal?.throwIfAborted()
    if (!pending && (refresh || !last || now() >= expires)) {
      pending = load().finally(() => { pending = undefined })
    }
    const result = pending ?? last
    const [snapshot, local] = await Promise.all([result, policies().catch(() => [])])
    signal?.throwIfAborted()
    const entries = snapshot.integrations.map(row => ({ ...row }))
    for (const row of local) {
      if (isCatalogName(row.id) && isCatalogName(row.name) && Array.isArray(row.profiles)) {
        entries.push({ source: 'policy', host: 'local', transport: 'stdio', id: row.id,
          name: row.name, profiles: row.profiles.filter(isProfileId), status: 'available' })
      }
    }
    const identities = new Map()
    for (const entry of entries) {
      if (!entry.id) continue
      const key = entry.source + '/' + entry.id
      if (identities.has(key)) {
        entry.status = 'invalid'
        identities.get(key).status = 'invalid'
      }
      identities.set(key, entry)
    }
    return { discoveryStatus: snapshot.discoveryStatus, integrations: entries }
  }
}

// Preserve legacy preferences without inferring identity or permitting a downgrade to a name.
export function changedBindings(before, after) {
  const changes = []
  for (const key of ['profiles', 'draftProfiles']) {
    for (const profile of after[key]) {
      const previous = before[key].find(item => item.id === profile.id) ??
        before.profiles.find(item => item.id === profile.id)
      for (const name of profile.mcp) {
        const binding = profile.mcpBindings?.find(item => item.name === name)
        const old = previous?.mcpBindings?.find(item => item.name === name)
        if (previous?.mcp.includes(name) && !binding && !old) continue
        if (!binding) {
          if (old) throw new Error('profile')
          if (profile.id === 'orchestrator') continue
          changes.push({ profile, name })
          continue
        }
        const same = sameBinding(binding, old)
        const added = (binding.access ?? []).filter(scope => {
          const prior = same && previous.agente === profile.agente &&
            old.access?.find(row => row.repo === scope.repo && row.targetKey === scope.targetKey)
          return !prior || scope.tools.some(tool => !prior.tools.includes(tool))
        })
        if (!same || added.length) changes.push({ profile, binding, added })
      }
    }
  }
  return changes
}

// The quick editor exchanges names. Retain existing profiles verbatim, but
// never turn a newly selected host server into unrestricted legacy access.
export async function identifySelections(before, after, discover, signal) {
  let snapshot
  for (const profile of after.profiles) {
    if (profile.id === 'orchestrator') continue
    const previous = before.profiles.find(item => item.id === profile.id)
    for (const name of profile.mcp) {
      if (previous?.mcp.includes(name) || profile.mcpBindings?.some(row => row.name === name)) continue
      snapshot ??= await discover(true, signal)
      const rows = snapshot.integrations.filter(row => row.source === 'orca' && row.name === name)
      if (rows.some(blockedServer) || blockedServer({ name })) throw new Error('permission')
      if (!['ready', 'partial'].includes(snapshot.discoveryStatus)) throw new Error('unavailable')
      if (!rows.length || (rows.length === 1 && rows[0].status === 'unverified')) continue
      if (rows.length !== 1 || !eligible(rows[0], profile)) throw new Error('changed')
      profile.mcpBindings = [...(profile.mcpBindings ?? []), bindingOf(rows[0])]
    }
  }
  return after
}
