import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { contextualProfile } from './profiles.mjs'
import { canonicalWorkspacePath } from './workspace.mjs'

const key = 'team-drafts-v1'
const names = new Set(['scope', 'grupo', 'workspace', 'projeto', 'organizacao', 'ui',
  'automacao', 'repos', 'pessoa', 'prefixo'])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const record = value => value != null && Object.getPrototypeOf(value) === Object.prototype

function validate(draft) {
  if (!record(draft) || Object.keys(draft).length !== 4) throw new Error('setup')
  const { id, revision, fields, selection } = draft
  if (typeof id !== 'string' || !Number.isSafeInteger(revision) ||
      (id === '' ? revision !== 0 : !uuid.test(id) || revision < 1) ||
      !record(fields) || !record(selection)) throw new Error('setup')

  for (const [name, value] of Object.entries(fields)) {
    if (!names.has(name) || typeof value !== 'string' || value.length > 256) throw new Error('setup')
  }
  if (!['single', 'group'].includes(fields.scope) || !fields.grupo?.trim() ||
      !fields.workspace?.trim()) throw new Error('setup')

  const used = new Set()
  if (Object.keys(selection).length > 64) throw new Error('setup')
  for (const [role, bot] of Object.entries(selection)) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(role) || role === 'constructor') throw new Error('setup')
    if (bot === null) continue
    if (typeof bot !== 'string' || !bot.trim() || bot.length > 256 || used.has(bot)) throw new Error('setup')
    used.add(bot)
  }
}

function teamKey({ grupo, workspace }) {
  const path = canonicalWorkspacePath(workspace) ?? workspace.trim().replace(/\/+$/, '')
  return JSON.stringify([grupo.trim().toLowerCase(), path])
}

function checkList(list) {
  if (!Array.isArray(list)) throw new Error('setup')
  // Orca limits each storage value to 256 KiB of serialized UTF-8.
  if (list.length > 64 || Buffer.byteLength(JSON.stringify(list)) > 256 * 1024) {
    throw new Error('capacity')
  }
  const ids = new Set()
  for (const draft of list) {
    if (draft?.type === 'contextual-team') {
      if (!/^[a-f0-9]{64}$/.test(draft.id) || !Number.isSafeInteger(draft.revision) ||
          draft.revision < 1 || !record(draft.profiles) || Object.keys(draft.profiles).length > 64) {
        throw new Error('setup')
      }
    } else validate(draft)
    if (!draft.id || ids.has(draft.id)) throw new Error('conflict')
    ids.add(draft.id)
  }
  return list
}

export function registerDrafts(orca, handle) {
  let writes = Promise.resolve()

  async function read() {
    const result = await orca.host.call('storage.get', { key })
    if (!Object.hasOwn(result, 'value')) throw new Error('unavailable')
    return checkList(result.value ?? [])
  }

  async function currentDrafts() {
    await writes
    return (await read()).filter(row => !row.type)
  }
  async function write(value, signal) {
    signal?.throwIfAborted()
    const result = await orca.host.call('storage.set', { key, value })
    if (result?.ok !== true) throw new Error('unavailable')
  }

  function changeDrafts(signal, change) {
    const operation = writes.then(async () => {
      signal?.throwIfAborted()
      const list = await read()
      signal?.throwIfAborted()
      return change(list)
    })
    writes = operation.catch(() => {})
    return operation
  }

  handle('drafts', currentDrafts)
  handle('saveDraft', async (draft, signal) => {
    validate(draft)
    return changeDrafts(signal, async list => {
      // A previous write may have succeeded even if the panel lost its reply.
      const prior = list.find(row => (!draft.id || row.id === draft.id) &&
        row.revision === draft.revision + 1 && isDeepStrictEqual(row.fields, draft.fields) &&
        isDeepStrictEqual(row.selection, draft.selection))
      if (prior) return prior

      const index = list.findIndex(row => row.id === draft.id)
      const existing = list[index]
      if (draft.id && existing?.revision !== draft.revision) throw new Error('conflict')
      const team = teamKey(draft.fields)
      // Old aliases can coexist until their owners resolve them by ID.
      if ((!existing || teamKey(existing.fields) !== team) &&
          list.some(row => !row.type && teamKey(row.fields) === team)) throw new Error('conflict')

      const saved = { ...draft, id: draft.id || randomUUID(), revision: draft.revision + 1 }
      const value = list.slice()
      value[index < 0 ? list.length : index] = saved
      checkList(value)
      await write(value, signal)
      return saved
    })
  })

  handle('deleteDraft', async (input, signal) => {
    if (!record(input) || Object.keys(input).length !== 2) throw new Error('setup')
    const { id, revision } = input
    if (typeof id !== 'string' || !uuid.test(id) ||
        !Number.isSafeInteger(revision) || revision < 1) throw new Error('setup')
    return changeDrafts(signal, async list => {
      const index = list.findIndex(row => row.id === id)
      // The same request can be replayed after deletion, even after restart.
      if (index < 0) return { deleted: true }
      if (list[index].revision !== revision) throw new Error('conflict')
      const value = list.slice()
      value.splice(index, 1)
      await write(value, signal)
      return { deleted: true }
    })
  })
  currentDrafts.selection = (id, signal, operation) => changeDrafts(signal, async list => {
    const index = list.findIndex(row => row.id === id)
    const current = list[index] ?? { type: 'contextual-team', id, revision: 0, profiles: {} }
    async function saveProfile(revision, base, values) {
      contextualProfile(base, values)
      if (current.revision === revision + 1 && isDeepStrictEqual(current.profiles[base.id], values)) return current
      if (current.revision !== revision) throw new Error('conflict')
      const saved = { ...current, revision: revision + 1, profiles: { ...current.profiles, [base.id]: values } }
      const next = list.slice()
      next[index < 0 ? list.length : index] = saved
      checkList(next)
      await write(next, signal)
      return saved
    }
    async function consume() {
      if (index >= 0) await write(list.filter(row => row.id !== id), signal)
    }
    return operation(current, saveProfile, consume)
  })
  return currentDrafts
}
