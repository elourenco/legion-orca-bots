import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { newDomain } from '../plugin/domains.mjs'
import { Store } from '../plugin/store.mjs'

async function fixture(t) {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const bot = { id: 'orq', name: 'Orquestrador', agent: 'grok' }
  const domain = store.saveDomain(await newDomain({
    name: 'Equipe descartável', workspace: '/tmp/legion-delete', repos: ['api'],
  }, bot), randomUUID())
  return { store, bot, domain }
}

test('excluir equipe: some da lista, libera o bot e guarda a última revisão', async t => {
  const { store, bot, domain } = await fixture(t)
  const result = store.deleteDomain({ id: domain.id, revision: domain.revision, requestId: randomUUID() })
  assert.deepEqual(result, { id: domain.id, revision: domain.revision + 1, deleted: true })
  assert.deepEqual(store.list(), [])
  const last = store.domain(domain.id)
  assert.equal(last.botId, '')
  assert.equal(last.botName, '')
  assert.equal(store.history(domain.id).length, 2)
  // O bot fica livre para outra equipe, inclusive com o mesmo nome e workspace.
  const next = store.saveDomain(await newDomain({
    name: 'Equipe descartável', workspace: '/tmp/legion-delete', repos: ['api'],
  }, bot), randomUUID())
  assert.equal(next.botId, bot.id)
  assert.deepEqual(store.list().map(row => row.id), [next.id])
})

test('excluir equipe: confere a revisão, repete pelo recibo e recusa reescrever', async t => {
  const { store, domain } = await fixture(t)
  assert.throws(() => store.deleteDomain({ id: domain.id, revision: domain.revision + 5, requestId: randomUUID() }), /conflict/)
  const requestId = randomUUID()
  const first = store.deleteDomain({ id: domain.id, revision: domain.revision, requestId })
  assert.deepEqual(store.deleteDomain({ id: domain.id, revision: domain.revision, requestId }), first)
  assert.throws(() => store.deleteDomain({ id: domain.id, revision: first.revision, requestId: randomUUID() }), /conflict/)
  const deleted = store.domain(domain.id)
  assert.throws(() => store.saveDomain({ ...deleted, name: 'Outra' }, randomUUID()), /conflict/)
})

test('excluir equipe: recusa com entrega em andamento ou sessão reservada', async t => {
  const { store, domain } = await fixture(t)
  const job = { id: randomUUID(), domainId: domain.id, domainRevision: domain.revision, state: 'running', version: 0, nodes: [] }
  store.atomic(() => store.put(job))
  assert.throws(() => store.deleteDomain({ id: domain.id, revision: domain.revision, requestId: randomUUID() }), /busy/)
  job.state = 'done'
  store.atomic(() => store.put(job))
  store.atomic(() => store.reserve(job, 'attempt-1', [], 3))
  assert.throws(() => store.deleteDomain({ id: domain.id, revision: domain.revision, requestId: randomUUID() }), /busy/)
  store.release('attempt-1')
  assert.equal(store.deleteDomain({ id: domain.id, revision: domain.revision, requestId: randomUUID() }).deleted, true)
})
