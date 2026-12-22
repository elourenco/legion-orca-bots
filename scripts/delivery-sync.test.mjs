import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { promisify } from 'node:util'
import test from 'node:test'
import { panelSync } from '../plugin/panel-sync.mjs'
import { deliveryInvalidations } from '../plugin/platform.mjs'
import { Store } from '../plugin/store.mjs'

const create = (store, name) =>
  store.saveDomain({ revision: 0, name, workspace: '/fixture', settings: { parallel: 3 } }, randomUUID())

test('o sinal de entrega acompanha commits de dois processos e não avança no rollback', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'legion-delivery-sync-'))
  const reader = new Store(folder)
  t.after(async () => {
    reader.close()
    await rm(folder, { recursive: true, force: true })
  })
  const a = create(reader, 'Equipe A')
  const b = create(reader, 'Equipe B')
  const start = reader.deliveryChanges(0).sequence
  const program = `
    import { Store } from ${JSON.stringify(new URL('../plugin/store.mjs', import.meta.url).href)}
    const [folder, domainId, outcome] = process.argv.slice(1)
    const store = new Store(folder)
    const job = { id: domainId, domainId, domainRevision: 1, version: 0, state: 'queued', events: [] }
    try {
      store.atomic(() => {
        job.events.push({ seq: 1, kind: 'queued' })
        store.put(job)
        job.events.push({ seq: 2, kind: 'running' })
        store.put(job)
        if (outcome === 'rollback') throw new Error('rollback')
      })
    } catch (error) {
      if (error.message !== 'rollback') throw error
    } finally {
      store.close()
    }
  `
  const write = (team, outcome) => promisify(execFile)(process.execPath, [
    '--input-type=module', '-e', program, folder, team.id, outcome,
  ])
  await write(a, 'rollback')
  assert.deepEqual(reader.deliveryChanges(start), { sequence: start, domains: [], latestJob: null })
  await Promise.all([write(a, 'commit'), write(b, 'commit')])
  const frame = reader.deliveryChanges(start)
  assert.equal(frame.sequence, start + 4)
  assert.deepEqual(frame.domains.sort(), [a.id, b.id].sort())
  assert.deepEqual(reader.deliveryChanges(frame.sequence).domains, [])
  for (const team of [a, b]) {
    const job = reader.job(team.id, team.id)
    assert.equal(job.version, 2)
    assert.deepEqual(job.events.map(e => e.seq), [1, 2])
  }
  const restarted = new Store(folder)
  try {
    assert.equal(restarted.deliveryChanges(start).sequence, frame.sequence)
  } finally {
    restarted.close()
  }
})

test('o publicador preserva a lacuna se o envio falha e agrega commits enquanto envia', async t => {
  const store = new Store(':memory:')
  const sent = []
  let latch = Promise.withResolvers()
  const publisher = deliveryInvalidations(() => store, async (name, frame) => {
    assert.equal(name, 'changed')
    sent.push(frame)
    if (latch) {
      const pending = latch
      latch = null
      await pending.promise
    }
  })
  t.after(() => {
    publisher.dispose()
    store.close()
  })
  const a = create(store, 'Equipe A')
  const first = latch
  const failed = publisher.changed()
  const b = create(store, 'Equipe B')
  await publisher.changed()
  first.reject(new Error('bridge'))
  await failed
  assert.deepEqual(sent, [{ from: 0, sequence: 1, domains: [a.id] }])

  latch = Promise.withResolvers()
  const second = latch
  const successful = publisher.changed()
  const c = create(store, 'Equipe C')
  await publisher.changed()
  second.resolve()
  await successful
  assert.deepEqual(sent.slice(1), [
    { from: 0, sequence: 2, domains: [a.id, b.id] },
    { from: 2, sequence: 3, domains: [c.id] },
  ])
  store.setFlag('latestJob', { id: 'legacy', version: 1 })
  await publisher.changed()
  assert.deepEqual(sent.at(-1), { from: 3, sequence: 3, domains: null })
})

test('o que outro processo grava chega ao painel em menos de dois segundos', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'legion-delivery-live-'))
  const store = new Store(folder)
  const arrived = Promise.withResolvers()
  const publisher = deliveryInvalidations(() => store, async (_, frame) => arrived.resolve(frame))
  const keep = setInterval(() => {}, 1000)
  t.after(async () => {
    clearInterval(keep)
    publisher.dispose()
    store.close()
    await rm(folder, { recursive: true, force: true })
  })
  const chat = new Store(folder)
  const started = Date.now()
  const team = create(chat, 'Equipe do chat')
  chat.close()
  assert.deepEqual((await arrived.promise).domains, [team.id])
  assert.ok(Date.now() - started < 2000)
})

test('o ciclo agrega eventos durante a leitura, pausa e reconcilia ao retomar', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  let enabled = true
  const sync = panelSync({
    enabled: () => enabled,
    interval: () => 1000,
    read(signal) {
      const read = Promise.withResolvers()
      signal.addEventListener('abort', () => read.reject(signal.reason), { once: true })
      calls.push({ ...read, signal })
      return read.promise
    },
    failed: assert.fail,
  })
  sync.resume()
  t.mock.timers.tick(39)
  sync.update()
  assert.equal(calls.length, 0)
  t.mock.timers.tick(1)
  assert.equal(calls.length, 1)
  sync.update()
  sync.update()
  t.mock.timers.tick(1000)
  assert.equal(calls.length, 1)
  calls[0].resolve()
  await setImmediate()
  t.mock.timers.tick(40)
  assert.equal(calls.length, 2)

  enabled = false
  sync.pause()
  assert.equal(calls[1].signal.aborted, true)
  await setImmediate()
  sync.update()
  t.mock.timers.tick(4000)
  assert.equal(calls.length, 2)
  enabled = true
  sync.resume()
  t.mock.timers.tick(40)
  assert.equal(calls.length, 3)
  calls[2].resolve()
  await setImmediate()
  t.mock.timers.tick(1000)
  assert.equal(calls.length, 4)
  sync.pause()
})

test('uma sequência de invalidações não fura o recuo após erro', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  const errors = []
  const sync = panelSync({
    enabled: () => true,
    interval: () => 100,
    async read() {
      if (++calls === 1) throw new Error('indisponível')
    },
    failed: error => errors.push(error.message),
  })
  sync.resume()
  t.mock.timers.tick(40)
  await setImmediate()
  sync.update()
  t.mock.timers.tick(199)
  assert.equal(calls, 1)
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(calls, 2)
  assert.deepEqual(errors, ['indisponível'])
  t.mock.timers.tick(100)
  assert.equal(calls, 3)
  sync.pause()
})
