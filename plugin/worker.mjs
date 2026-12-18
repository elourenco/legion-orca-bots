import { readFile } from 'node:fs/promises'
import { activeRepository, includesRepository, matchingDraft, projectCoverage } from './workspace.mjs'
import { registerDrafts } from './drafts.mjs'
import { randomUUID } from 'node:crypto'
import { root, registry, listItems, detail, pack } from './orca.mjs'

const json = file => readFile(root + file, 'utf8').then(JSON.parse)
const partSize = 384 * 1024 // base64 and JSON envelope must fit a 1 MiB reply
const exposed = new Set(['python', 'cli', 'timeout', 'context', 'history', 'changed', 'expired', 'busy', 'setup', 'conflict', 'capacity'])

export function bindingsFor(roles, bots, selection) {
  const bindings = {}
  const used = new Set()
  for (const [key, id] of Object.entries(selection)) {
    const bot = bots.find(row => row.id === id)
    if (!bot || used.has(id) || !roles.some(role => role.chave === key)) throw new Error('context')
    used.add(id)
    bindings[key] = { id, name: bot.name, agent: bot.agent }
  }
  if (!used.size) throw new Error('setup')
  return bindings
}

export default function activate(orca) {
  registerHandlers(orca)
}

export function registerHandlers(orca, { base, read } = {}) {
  const reference = json('config.json')
  const manifest = json('orca-plugin.json')
  let snapshot
  let preparing = false
  let download
  let cleanup

  function handle(name, fn) {
    orca.panels.handle(name, async (input, { signal }) => {
      try {
        return { ok: true, data: await fn(input, signal) }
      } catch (error) {
        // No paths, item bodies, CLI stderr or inherited environment in plugin logs.
        return { ok: false, error: exposed.has(error.message) ? error.message : 'unavailable' }
      }
    })
  }

  const drafts = registerDrafts(orca, handle)
  handle('projectCoverage', projectCoverage)
  handle('resume', async (_, signal) => {
    const active = await activeRepository(orca.host, signal)
    return active ? matchingDraft(await drafts(), active) : null
  })

  handle('checkScope', async (fields, signal) => {
    const active = await activeRepository(orca.host, signal)
    return active ? includesRepository(fields, active) : null
  })

  handle('profiles', async (_, signal) => {
    snapshot = undefined
    const { bots: roles } = await reference
    const inventory = await registry(roles, { base, read, signal })
    const { version } = await manifest
    signal?.throwIfAborted()
    // bot list also waits for paired hosts. Reuse this roster only for the
    // read-only item list and history in the same panel refresh.
    const snapshotId = randomUUID()
    snapshot = { snapshotId, inventory, readAt: Date.now() }
    return { ...inventory, roles, snapshotId, version, setup: process.platform !== 'win32' }
  })

  async function localBot(id, signal, snapshotId) {
    signal?.throwIfAborted()
    if (typeof id !== 'string' || !id) throw new Error('context')
    const canReuse = snapshotId && snapshotId === snapshot?.snapshotId && Date.now() - snapshot.readAt < 12000
    const { bots, unverifiedBotIds } = canReuse
      ? snapshot.inventory
      : await registry((await reference).bots, { base, read, wanted: id, signal })
    const bot = bots.find(row => row.id === id)
    if (!bot) throw new Error(unverifiedBotIds.includes(id) ? 'unavailable' : 'context')
    return bot
  }

  handle('items', async (input, signal) => listItems(await localBot(input.bot, signal, input.snapshotId), input, signal, read))
  handle('detail', async (input, signal) => detail(await localBot(input.bot, signal, input.snapshotId), { ...input, open: false }, signal, read))
  handle('openChat', async (input, signal) => detail(await localBot(input.bot, signal), { ...input, open: true }, signal, read))

  // No disk staging. A second generation supersedes the first token, never interleaves its bytes.
  handle('prepare', async ({ config, selection }, signal) => {
    if (preparing) throw new Error('busy')
    if (process.platform === 'win32') throw new Error('setup')
    preparing = true
    try {
      const { bots: roles } = await reference
      const { bots, unverifiedBotIds } = await registry(roles, { base, read, signal })
      if (Object.values(selection).some(id => unverifiedBotIds.includes(id))) throw new Error('unavailable')
      const bindings = bindingsFor(roles, bots, selection)
      const bytes = await pack({ config, bindings }, signal).catch(error => {
        signal?.throwIfAborted()
        if (error.message === 'unavailable') throw new Error('setup')
        throw error
      })
      signal?.throwIfAborted()
      const token = randomUUID()
      download = { bytes, token }
      clearTimeout(cleanup)
      cleanup = setTimeout(() => { download = null }, 60000)
      cleanup.unref()
      return { token, size: bytes.length, count: Math.ceil(bytes.length / partSize) }
    } finally {
      preparing = false
    }
  })
  handle('part', async ({ token, index }) => {
    if (!download || token !== download.token || !Number.isInteger(index) || index < 0 ||
        index * partSize >= download.bytes.length) throw new Error('expired')
    const start = index * partSize
    const slice = download.bytes.subarray(start, start + partSize)
    if (start + slice.length === download.bytes.length) {
      clearTimeout(cleanup)
      download = null
    }
    return slice.toString('base64')
  })
}
