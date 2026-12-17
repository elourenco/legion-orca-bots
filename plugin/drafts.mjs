import { randomUUID } from 'node:crypto'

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

function checkList(list) {
  // Leave room for the panel response envelope and bound each read-modify-write.
  if (!Array.isArray(list) || list.length > 64 ||
      Buffer.byteLength(JSON.stringify(list)) > 512 * 1024) throw new Error('setup')
  const ids = new Set()
  const teams = new Set()
  for (const draft of list) {
    validate(draft)
    const { grupo, workspace } = draft.fields
    const team = JSON.stringify([grupo.trim().toLowerCase(), workspace.trim().replace(/\/+$/, '')])
    if (!draft.id || ids.has(draft.id) || teams.has(team)) throw new Error('conflict')
    ids.add(draft.id)
    teams.add(team)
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

  handle('drafts', async () => {
    await writes
    return read()
  })
  handle('saveDraft', async draft => {
    validate(draft)
    const save = writes.then(async () => {
      const list = await read()
      const index = list.findIndex(row => row.id === draft.id)
      if (draft.id && list[index]?.revision !== draft.revision) throw new Error('conflict')
      const saved = { ...draft, id: draft.id || randomUUID(), revision: draft.revision + 1 }
      const value = list.slice()
      value[index < 0 ? list.length : index] = saved
      const result = await orca.host.call('storage.set', { key, value: checkList(value) })
      if (result?.ok !== true) throw new Error('unavailable')
      return saved
    })
    writes = save.catch(() => {})
    return save
  })
}
