import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { registerDrafts } from '../plugin/drafts.mjs'

function memory() {
  const data = new Map()
  const host = {
    async call(method, { key, value }) {
      if (method === 'storage.get') return { value: structuredClone(data.get(key) ?? null) }
      assert.equal(method, 'storage.set')
      if (host.fail) return { ok: false }
      data.set(key, structuredClone(value))
      return { ok: true }
    },
  }
  function restart() {
    const handlers = {}
    registerDrafts({ host }, (name, fn) => { handlers[name] = fn })
    return handlers
  }
  return { host, data, restart, ...restart() }
}

function team(grupo) {
  return {
    id: '', revision: 0,
    fields: { scope: 'group', grupo, workspace: '~/Workspace', ui: 'web', repos: 'api, app' },
    selection: { orchestrator: 'lead-' + grupo },
  }
}

test('three concurrent teams survive restart with one Lead and 23 pending roles in total', async () => {
  const { saveDraft, drafts, restart } = memory()
  assert.deepEqual(await drafts(), [])
  const input = ['A', 'B', 'C'].map(team)
  const config = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8'))
  for (const row of input) {
    row.selection = Object.fromEntries(config.bots.map(role => [role.chave, null]))
  }
  input[0].selection.orchestrator = 'lead-A'
  const saves = input.map(draft => saveDraft(draft))
  const pendingRead = drafts()
  const saved = await Promise.all(saves)
  assert.equal(new Set(saved.map(row => row.id)).size, 3)
  assert.deepEqual(await pendingRead, saved)
  const resumed = await restart().drafts()
  assert.deepEqual(resumed, saved)
  const assignments = resumed.flatMap(row => Object.values(row.selection))
  assert.deepEqual(assignments.filter(Boolean), ['lead-A'])
  assert.equal(assignments.filter(id => id === null).length, 23)
  resumed.forEach((row, i) => {
    assert.match(row.id, /^[0-9a-f-]{36}$/)
    assert.deepEqual(row, { ...input[i], id: row.id, revision: 1 })
  })
})

test('concurrent duplicates, stale updates and unknown IDs conflict without overwriting', async () => {
  const { saveDraft, drafts } = memory()
  const first = saveDraft(team('A'))
  const duplicate = team(' a ')
  duplicate.fields.workspace += '/'
  await assert.rejects(saveDraft(duplicate), /^Error: conflict$/)
  const a = await first
  const b = await saveDraft(team('B'))
  await assert.rejects(saveDraft({ ...b, fields: a.fields }), /conflict/)
  await assert.rejects(saveDraft({ ...a, id: randomUUID() }), /conflict/)
  const winner = saveDraft({ ...a, selection: { developer: null } })
  await assert.rejects(saveDraft(a), /conflict/)
  assert.deepEqual(await winner, { ...a, revision: 2, selection: { developer: null } })
  assert.deepEqual(await drafts(), [await winner, b])
})

test('workspace aliases identify one team while distinct workspaces remain independent', async () => {
  const { saveDraft, drafts } = memory()
  const home = homedir()
  const a = team('A')
  const saved = await saveDraft(a)
  for (const workspace of [
    home + '/Workspace', '~/./Workspace//', ' ' + home + '//Workspace/./ ',
  ]) {
    const alias = team(' a ')
    alias.fields.workspace = workspace
    await assert.rejects(saveDraft(alias), /^Error: conflict$/)
  }

  const aliasFields = { ...a.fields, workspace: home + '/Workspace/' }
  const edited = await saveDraft({ ...saved, fields: aliasFields })
  assert.equal(edited.id, saved.id)
  assert.deepEqual(edited.fields, aliasFields)
  const distinct = await saveDraft({ ...a, fields: { ...a.fields, workspace: '~/Other' } })
  assert.deepEqual(await drafts(), [edited, distinct])
})

test('legacy duplicate teams remain readable and individually editable and removable', async () => {
  const { data, saveDraft, deleteDraft, drafts, restart } = memory()
  const a = await saveDraft(team('A'))
  const [key] = data.keys()
  const alias = { ...a, id: randomUUID(), fields: { ...a.fields, workspace: homedir() + '/Workspace' },
    selection: { orchestrator: 'legacy-lead' } }
  data.set(key, [a, alias])
  assert.deepEqual(await restart().drafts(), [a, alias])
  const b = await saveDraft(team('B'))
  await assert.rejects(saveDraft({ ...team('A'), selection: {} }), /^Error: conflict$/)
  await assert.rejects(saveDraft({ ...b, fields: a.fields }), /^Error: conflict$/)

  const edited = await saveDraft({ ...alias, selection: { ...alias.selection, developer: null } })
  assert.deepEqual(await drafts(), [a, edited, b])
  assert.deepEqual(await deleteDraft({ id: a.id, revision: a.revision }), { deleted: true })
  assert.deepEqual(await restart().drafts(), [edited, b])
})

test('invalid fields, revisions, oversized selections and duplicate bots never persist', async () => {
  const { saveDraft, data } = memory()
  const draft = team('A')
  for (const patch of [
    { revision: 1 }, { revision: 0.5 }, { id: 'x' }, { fields: [] },
    ...[{ scope: 'x' }, { grupo: ' ' }, { workspace: 1 }, { ui: 'x'.repeat(257) }, { extra: '' }]
      .map(fields => ({ fields: { ...draft.fields, ...fields } })),
    { selection: { developer: 'one', reviewer: 'one' } }, { selection: { developer: false } },
    { selection: Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['role-' + i, null])) },
  ]) await assert.rejects(saveDraft({ ...draft, ...patch }), /setup/)
  assert.equal(data.size, 0)
})

test('failed writes and corrupt reads preserve storage and release the queue', async () => {
  const { host, data, saveDraft, drafts } = memory()
  const saved = await saveDraft(team('A'))
  host.fail = true
  await assert.rejects(saveDraft(saved), /unavailable/)
  host.fail = false
  assert.deepEqual(await drafts(), [saved])
  const [key] = data.keys()
  data.set(key, [null])
  await assert.rejects(saveDraft(team('B')), /setup/)
  assert.deepEqual(data.get(key), [null])
  data.set(key, [saved])
  assert.equal((await saveDraft(saved)).revision, 2)
})

test('at capacity an existing draft remains editable and deletion frees only its slot', async () => {
  const { saveDraft, deleteDraft, drafts } = memory()
  const rows = await Promise.all(Array.from({ length: 64 }, (_, i) => saveDraft(team(String(i)))))
  await assert.rejects(saveDraft(team('overflow')), /capacity/)
  const updated = await saveDraft(rows[0])
  assert.equal(updated.revision, 2)
  const { id, revision } = rows[1]
  await deleteDraft({ id, revision })
  assert.deepEqual(await drafts(), [updated, ...rows.slice(2)])
  const added = await saveDraft(team('overflow'))
  assert.deepEqual(await drafts(), [updated, ...rows.slice(2), added])
})

test('capacity uses serialized UTF-8 bytes and refuses the write before the host does', async () => {
  const { host, saveDraft, drafts } = memory()
  const call = host.call
  let writes = 0
  host.call = async (method, params) => {
    if (method === 'storage.set') {
      assert.ok(Buffer.byteLength(JSON.stringify(params.value)) <= 256 * 1024)
      writes++
    }
    return call(method, params)
  }
  for (let i = 0; i < 64; i++) {
    const draft = team(String(i))
    for (const name of ['projeto', 'organizacao', 'ui', 'automacao', 'repos', 'pessoa', 'prefixo']) {
      draft.fields[name] = '界'.repeat(256)
    }
    try {
      await saveDraft(draft)
    } catch (error) {
      assert.equal(error.message, 'capacity')
      break
    }
  }
  const list = await drafts()
  assert.ok(writes > 0 && writes < 64)
  assert.equal(list.length, writes)
  assert.ok(JSON.stringify(list).length < 256 * 1024)
})

test('canceling during a read or in the write queue prevents storage changes', async () => {
  const { host, saveDraft, data } = memory()
  const first = new AbortController()
  const queued = new AbortController()
  const call = host.call
  let reads = 0
  host.call = async (method, params) => {
    if (method === 'storage.get') {
      reads++
      first.abort()
      queued.abort()
    }
    return call(method, params)
  }
  const writes = [saveDraft(team('A'), first.signal), saveDraft(team('B'), queued.signal)]
  await Promise.all(writes.map(write => assert.rejects(write, { name: 'AbortError' })))
  assert.equal(reads, 1)
  assert.equal(data.size, 0)
  host.call = call
  assert.equal((await saveDraft(team('A'))).revision, 1)
})

test('retries reconcile lost replies for creation and update without repeating a write', async () => {
  const { host, saveDraft, drafts } = memory()
  const call = host.call
  let writes = 0
  host.call = async (method, params) => {
    const result = await call(method, params)
    if (method === 'storage.set') {
      writes++
      throw new Error('response lost')
    }
    return result
  }
  const input = team('A')
  await assert.rejects(saveDraft(input), /response lost/)
  const created = await saveDraft(input)
  const edit = { ...created, selection: { developer: null } }
  await assert.rejects(saveDraft(edit), /response lost/)
  const saved = await saveDraft(edit)
  assert.equal(saved.id, created.id)
  assert.equal(saved.revision, 2)
  assert.equal(writes, 2)
  assert.deepEqual(await drafts(), [saved])
  await assert.rejects(saveDraft(created), /conflict/)
})

test('deleting a draft requires a valid ID and the current revision after queued saves', async () => {
  const { saveDraft, deleteDraft, drafts } = memory()
  const original = await saveDraft(team('A'))
  const { id, revision } = original
  for (const input of [
    null, { id }, { id: '', revision }, { id, revision: 0 },
    { id, revision: 1.5 }, { id, revision, selection: {} },
  ]) await assert.rejects(deleteDraft(input), /^Error: setup$/)

  const updated = saveDraft({ ...original, selection: { developer: null } })
  await assert.rejects(deleteDraft({ id, revision }), /^Error: conflict$/)
  const winner = await updated
  assert.deepEqual(await drafts(), [winner])
  const deletion = deleteDraft({ id, revision: winner.revision })
  await assert.rejects(saveDraft(winner), /^Error: conflict$/)
  assert.deepEqual(await deletion, { deleted: true })
  assert.deepEqual(await drafts(), [])
})

test('canceling queued deletion or during storage read preserves the draft', async () => {
  const { host, saveDraft, deleteDraft, drafts } = memory()
  const saved = await saveDraft(team('A'))
  const input = { id: saved.id, revision: saved.revision }
  const first = new AbortController()
  const queued = new AbortController()
  const call = host.call
  let reads = 0
  host.call = async (method, params) => {
    assert.equal(method, 'storage.get')
    reads++
    const result = await call(method, params)
    first.abort()
    queued.abort()
    return result
  }
  const operations = [deleteDraft(input, first.signal), deleteDraft(input, queued.signal)]
  await Promise.all(operations.map(operation => assert.rejects(operation, { name: 'AbortError' })))
  assert.equal(reads, 1)
  host.call = call
  assert.deepEqual(await drafts(), [saved])
  host.fail = true
  await assert.rejects(deleteDraft(input), /^Error: unavailable$/)
  host.fail = false
  assert.deepEqual(await drafts(), [saved])
  assert.deepEqual(await deleteDraft(input), { deleted: true })
})

test('replaying deletion after a lost reply and restart preserves a replacement with a new ID', async () => {
  const { host, data, saveDraft, deleteDraft, restart } = memory()
  const saved = await saveDraft(team('A'))
  const untouched = await saveDraft(team('B'))
  data.set('other-plugin-data', { preference: true })
  const call = host.call
  let writes = 0
  host.call = async (method, params) => {
    const result = await call(method, params)
    if (method === 'storage.set' && ++writes === 1) throw new Error('response lost')
    return result
  }

  const input = { id: saved.id, revision: saved.revision }
  await assert.rejects(deleteDraft(input), /response lost/)
  const restarted = restart()
  assert.deepEqual(await restarted.deleteDraft(input), { deleted: true })
  const replacement = await restarted.saveDraft(team('A'))
  assert.notEqual(replacement.id, saved.id)
  assert.deepEqual(await restarted.deleteDraft(input), { deleted: true })
  assert.deepEqual(await restarted.drafts(), [untouched, replacement])
  assert.deepEqual(data.get('other-plugin-data'), { preference: true })
  assert.equal(writes, 2)
})
