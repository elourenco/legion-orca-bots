import { readFile } from 'node:fs/promises'
import { activeRepository, includesRepository, matchingDraft, projectCoverage } from './workspace.mjs'
import { registerDrafts } from './drafts.mjs'
import { platform } from './platform.mjs'
import { randomUUID } from 'node:crypto'
import { root, readLocal, registry, listItems, detail, pack } from './orca.mjs'
import { computer, fitProfiles } from './environment.mjs'
import { refreshLauncher } from './launcher.mjs'

const json = file => readFile(root + file, 'utf8').then(JSON.parse)
const partSize = 384 * 1024 // base64 and JSON envelope must fit a 1 MiB reply
const exposed = new Set(['branch','provider','publication-commit-hooks','publication-uncertain','publication-pr-failed','publication-conflict','publication-remote','pull-ahead','pull-closed','review-link','migrationBusy', 'target', 'partial', 'python', 'cli', 'timeout', 'context', 'history', 'changed', 'expired', 'busy', 'busySessions', 'setup',
  'conflict', 'capacity', 'permission', 'integrity', 'unknown', 'binding', 'profile', 'skill', 'route', 'secret',
  'reviews', 'questions', 'budget', 'limit', 'revoked', 'storage', 'bootstrap', 'confirmation'])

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
  // Cada atualização do plugin muda a pasta da instalação. O launcher fixo segue a atual.
  refreshLauncher().catch(() => {})
  const app = registerHandlers(orca)
  return () => app.dispose()
}

export function registerHandlers(orca, { base, read, folder, local } = {}) {
  const reference = json('config.json')
  const manifest = json('orca-plugin.json')
  let snapshot
  let preparing = false
  let download
  let cleanup
  const transfers = new Map()
  function reserve(transfer) {
    if (transfers.size >= 8) throw new Error('busy')
    const token = randomUUID()
    transfers.set(token, transfer)
    setTimeout(() => transfers.delete(token),60000).unref()
    return token
  }

  function handle(name, fn) {
    orca.panels.handle(name, async (input, { signal }) => {
      try {
        if (input?.transferId && name !== 'writeChunk') {
          const row = transfers.get(input.transferId)
          if (!row || row.method !== name || !row.complete) throw new Error('expired')
          transfers.delete(input.transferId)
          input = JSON.parse(row.text)
        }
        // The native bridge refuses undefined, null-prototype SQLite rows and
        // messages over 1 MiB. Normalize once before choosing the transfer mode.
        const text = JSON.stringify((await fn(input, signal)) ?? null)
        if (name !== 'readChunk' && name !== 'part' && Buffer.byteLength(text)>240*1024) {
          if (Buffer.byteLength(text)>16*1024*1024) throw new Error('capacity')
          return {ok:true,transfer:reserve({output:text}),count:Math.ceil(text.length/65536)}
        }
        return { ok: true, data: JSON.parse(text) }
      } catch (error) {
        // No paths, item bodies, CLI stderr or inherited environment in plugin logs.
        return { ok: false, error: exposed.has(error.message) ? error.message : 'unavailable' }
      }
    })
  }

  handle('cancelTransfer', ({token}) => transfers.delete(token))
  handle('readChunk',({token,index})=>{
    const row = transfers.get(token)
    if (!row?.output || !Number.isSafeInteger(index) || index<0 || index*65536>=row.output.length) throw new Error('expired')
    const text=row.output.slice(index*65536,(index+1)*65536)
    if ((index+1)*65536>=row.output.length) transfers.delete(token)
    return text
  })
  handle('writeChunk',({token,method,index,text,complete})=>{
    if (!Number.isSafeInteger(index) || index<0 || typeof text!=='string' || text.length>65536 ||
        !['saveDomain','createDomain','importLegacy','start','plan','profileDiagnosis','publication'].includes(method)) throw new Error('capacity')
    const id = index===0 ? reserve({method,index:0,text:''}) : token
    const row = transfers.get(id)
    if (row?.method!==method || row.complete || row.index!==index) throw new Error('expired')
    if (Buffer.byteLength(row.text)+Buffer.byteLength(text)>16*1024*1024) throw new Error('capacity')
    row.text+=text
    row.index++
    row.complete=complete===true
    return id
  })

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

  // O pedido de criação do bot usa um agente e um modelo que existem neste computador.
  const machine = computer(local ?? readLocal)
  handle('leadSuggestion', async (_, signal) => {
    const role = (await reference).bots.find(row => row.chave === 'orchestrator')
    const { agente, modelo, esforco } = fitProfiles([{ ...role, id: role.chave }], await machine([role], signal)).profiles[0]
    return { agente, modelo, esforco }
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

  function offer(bytes) {
    const token = randomUUID()
    download = { bytes, token }
    clearTimeout(cleanup)
    cleanup = setTimeout(() => { download = null }, 60000)
    cleanup.unref()
    return { token, size: bytes.length, count: Math.ceil(bytes.length / partSize) }
  }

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
      return offer(bytes)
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
  return platform(orca, {handle,localBot,base,folder, draftSelection: drafts.selection,download:offer,read:local,
    inventory:async signal => registry((await reference).bots,{base,read,signal})})
}
