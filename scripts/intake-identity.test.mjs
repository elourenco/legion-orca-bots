import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { coordinate, intakeIdentity } from '../plugin/coordinator.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { Store } from '../plugin/store.mjs'

async function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'legion-intake-identity-'))
  const connections = [new Store(folder), new Store(folder)]
  t.after(() => { for (const store of connections) store.close(); rmSync(folder, { recursive: true, force: true }) })
  const domain = connections[0].saveDomain(await newDomain({ name: 'Intake', workspace: '/tmp/legion-identity', repos: ['api'] },
    { id: 'identity-lead', name: 'Lead', agent: 'claude' }), randomUUID())
  const items = new Map(), runs = new Map()
  let adds = 0, runCalls = 0, failRun = false
  const demand = { title: 'Resolver conflito do PR 42', stage: 'entrega', repos: ['api'], source: 'https://github.com/example/api/pull/42' }
  const options = (store, chatId) => ({ call: async args => {
    const op = args.slice(0, 3).join(' ')
    if (op === 'bot item list') return { botId: domain.botId }
    if (args.join(' ') === 'bot chats') return { chats: [{ id: chatId, self: true, home: true }] }
    if (args[0] === 'agent') return { kind: 'chat', source: 'chat', orcaSessionId: chatId,
      entries: [{ kind: 'message', role: 'user', text: demand.title }] }
    if (op === 'bot item add') {
      const reservation = store.flag('intake-intent:' + domain.id + ':' + intakeIdentity(domain, demand).key)
      // A durable fence exists before the first host mutation.
      assert.equal(reservation.status, 'reserved')
      adds++
      const item = { number: adds, uid: 'uid-' + adds, owner: { botId: domain.botId }, status: 'in_progress', chat: { id: chatId } }
      items.set(adds, item)
      return { item }
    }
    if (op === 'bot item show') return { item: items.get(Number(args[3])) }
    if (op === 'orchestration run-create --objective') {
      runCalls++
      const id = 'run-' + runCalls, run = { id, objective: args[3], coordinator_handle: chatId }
      runs.set(id, run)
      if (failRun) throw Object.assign(new Error('unknown'), { requestId: 'lost-run-receipt' })
      return { run }
    }
    if (op === 'orchestration run-show --id') return { run: runs.get(args[3]) }
    assert.fail(args.join(' '))
  } })
  const receive = (store = connections[0], chatId = 'home-one', patch = {}) => coordinate(store, domain.id, '-', 'intake',
    { newItem: true, demand: { ...demand, ...patch } }, options(store, chatId))
  return { connections, domain, demand, items, runs, receive, options, counts: () => ({ adds, runCalls }), setFailRun: value => { failRun = value } }
}

test('duas conexões e conversas elegem uma entrega, Item responsável e Run', async t => {
  const f = await fixture(t)
  const results = await Promise.allSettled([f.receive(f.connections[0], 'home-one'), f.receive(f.connections[1], 'home-two')])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.match(results.find(result => result.status === 'rejected').reason.message, /unknown/)
  const original = results.find(result => result.status === 'fulfilled').value
  const observed = await f.receive(f.connections[1], 'home-two')
  assert.equal(observed.id, original.id)
  assert.deepEqual(observed, { id: original.id, state: original.state, shared: true, origin: { chatId: 'home-one' } })
  assert.equal(f.connections[0].job(f.domain.id, observed.id).chatId, 'home-one')
  assert.deepEqual(f.counts(), { adds: 1, runCalls: 1 })
  assert.equal(f.connections[0].jobs(f.domain.id).length, 1)
})

test('dois Items já existentes não criam duas Runs para o mesmo pedido', async t => {
  const f = await fixture(t)
  for (const number of [41, 42]) f.items.set(number, { number, uid: 'existing-' + number, owner: { botId: f.domain.botId },
    status: 'in_progress', chat: { id: 'home-one' } })
  const receive = (store, number) => coordinate(store, f.domain.id, '-', 'intake', { number, demand: f.demand }, f.options(store, 'home-one'))
  await Promise.allSettled([receive(f.connections[0], 41), receive(f.connections[1], 42)])
  const one = await receive(f.connections[0], 41), two = await receive(f.connections[1], 42)
  assert.equal(one.id, two.id)
  assert.deepEqual(f.counts(), { adds: 0, runCalls: 1 })
})

test('recibo perdido mantém reserva compartilhada e nunca reenvia run-create', async t => {
  const f = await fixture(t)
  f.setFailRun(true)
  await assert.rejects(f.receive(), /unknown/)
  const recovered = await f.receive(f.connections[1], 'home-two')
  assert.equal(recovered.state, 'unknown')
  assert.deepEqual(Object.keys(recovered).sort(), ['id', 'origin', 'shared', 'state'])
  assert.deepEqual(f.counts(), { adds: 1, runCalls: 1 })
})

test('identidade inclui ambiente, bot, escopo, modalidade, corpo e alvo completo', () => {
  const domain = { id: 'one', botId: 'lead' }
  const demand = { title: 'Revisar PR 42', body: 'Revisar somente o código', stage: 'consulta', repos: ['api'], source: 'https://github.com/a/api/pull/42' }
  const key = intakeIdentity(domain, demand).key
  for (const patch of [{ source: 'https://github.com/b/api/pull/42' }, { source: 'https://gitlab.com/a/api/pull/42' },
    { stage: 'entrega' }, { body: 'Revisar código e atualizar a documentação' }, { repos: ['web'] }]) {
    assert.notEqual(intakeIdentity(domain, { ...demand, ...patch }).key, key)
  }
  assert.notEqual(intakeIdentity({ ...domain, botId: 'another' }, demand).key, key)
  assert.notEqual(intakeIdentity({ ...domain, id: 'another' }, demand).key, key)
  const noTarget = { ...demand, source: '' }
  assert.notEqual(intakeIdentity(domain, noTarget, { chatId: 'one' }).key, intakeIdentity(domain, noTarget, { chatId: 'two' }).key)
})

test('160, 161 e 2000 caracteres preservam o pedido e fixam contrato de políticas', async t => {
  for (const size of [160, 161, 2000]) {
    const f = await fixture(t)
    // Existing Item avoids a transcript fixture unrelated to this boundary.
    f.items.set(41, { number: 41, uid: 'long', owner: { botId: f.domain.botId }, status: 'in_progress', chat: { id: 'home-one' } })
    const body = 'x'.repeat(size)
    const result = await coordinate(f.connections[0], f.domain.id, '-', 'intake', {
      number: 41, demand: { ...f.demand, title: body, body } }, f.options(f.connections[0], 'home-one'))
    const job = f.connections[0].job(f.domain.id, result.id)
    assert.equal(job.request.title.length, Math.min(size, 160))
    assert.equal(job.request.body, body)
    assert.equal(job.deliveryContract.version, 1)
    assert.deepEqual(job.deliveryContract.policies, f.domain.settings)
  }
})

test('um Item apresentado durante a criação não substitui a reserva em trânsito', async t => {
  const f = await fixture(t)
  const [a,b] = f.connections
  const home = 'home-one'
  const { call } = f.options(a, home)
  f.items.set(90, { number: 90, uid: 'other', owner: { botId: f.domain.botId }, status: 'in_progress', chat: { id: home } })
  const competing = () => coordinate(b, f.domain.id, '-', 'intake', { number: 90, demand: f.demand }, f.options(b, home))
  let checked = false
  const job = await coordinate(a, f.domain.id, '-', 'intake', { newItem: true, demand: f.demand }, {
    call: async args => {
      if (args.slice(0, 3).join(' ') === 'bot item add') {
        await assert.rejects(competing(), /unknown/)
        checked = true
      }
      return call(args)
    }
  })
  assert.ok(checked)
  assert.equal((await competing()).id, job.id)
  assert.deepEqual(f.counts(), { adds: 1, runCalls: 1 })
})
