import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { newDomain } from '../plugin/domains.mjs'
import { Store } from '../plugin/store.mjs'
import { periodStart, queueView } from '../plugin/deliveries.mjs'

const day = 86400000

test('o histórico filtra as encerradas por período e resultado', async () => {
  const store = new Store(':memory:')
  const domain = store.saveDomain(await newDomain({ name: 'Histórico', workspace: '/tmp/legion-fixtures', repos: ['api'] }), randomUUID())
  const now = Date.now()
  const rows = [
    ['a', 'done', now - 2 * day], ['b', 'cancelled', now - 2 * day], ['c', 'done', now - 40 * day], ['d', 'running', now],
  ]
  for (const [id, state, updated] of rows) {
    store.put({ id, domainId: domain.id, domainRevision: domain.revision, state, version: 0, request: { title: id } })
    store.db.prepare('UPDATE jobs SET updated=? WHERE id=?').run(updated, id)
  }
  const ids = options => store.jobs(domain.id, { closed: true, ...options }).map(job => job.id).sort()
  assert.deepEqual(ids({}), ['a', 'b', 'c'])
  assert.deepEqual(ids({ since: now - 7 * day }), ['a', 'b'])
  assert.deepEqual(ids({ since: now - 7 * day, state: 'done' }), ['a'])
  assert.deepEqual(ids({ state: 'cancelled' }), ['b'])
  assert.deepEqual(store.jobs(domain.id).map(job => job.id), ['d'])
  store.close()
})

test('o período começa à meia-noite local', () => {
  const now = new Date(2026, 11, 20, 15, 30).getTime()
  assert.equal(periodStart('day', now), new Date(2026, 11, 20).getTime())
  assert.equal(periodStart('week', now), new Date(2026, 11, 20).getTime() - 7 * day)
  assert.equal(periodStart('all', now), null)
})

const row = (id, state, extra = {}) => ({
  id, title: 'Entrega ' + id, state, route: 'Média', updatedAt: Date.now(), createdAt: Date.now() - 60000, elapsed: 60000,
  decisions: [], steps: [], progress: { completed: 1, applicable: 3 }, item: null, ...extra,
})
const totals = { decisions: 1, running: 1, blocked: 1 }

test('Agora agrupa as abertas pelo que pedem de você', () => {
  const html = queueView({
    items: [row('r', 'running'), row('q', 'queued'), row('x', 'decision', { decisions: ['Aprovar o plano'] }), row('b', 'blocked')],
    totals, done: 0, next: null,
  }, 'all', '', true)
  const order = [...html.matchAll(/data-group="(\w+)"/g)].map(match => match[1])
  assert.deepEqual(order, ['attention', 'running', 'queued'])
  const attention = html.slice(html.indexOf('data-group="attention"'), html.indexOf('data-group="running"'))
  assert.match(attention, /Entrega x/)
  assert.match(attention, /Entrega b/)
  assert.doesNotMatch(html, /id="lg-query"/)
  assert.match(html, /data-act="jump" data-value="attention"/)
})

test('o histórico agrupa por dia e acha pelo número do item', () => {
  const data = {
    items: [row('a', 'done', { item: 42 }), row('b', 'cancelled', { updatedAt: Date.now() - 3 * day })],
    totals, done: 1, next: null,
  }
  const html = queueView(data, 'closed', '', true, '', { period: 'week', result: 'all' })
  assert.match(html, /<h2>Hoje <output>1<\/output>/)
  assert.match(html, /data-act="period" data-value="week" aria-pressed="true"/)
  assert.match(html, /data-act="result" data-value="all" aria-pressed="true"/)
  const found = queueView(data, 'closed', '#42', true)
  assert.match(found, /Entrega a/)
  assert.doesNotMatch(found, /Entrega b/)
})

const profiles = [{ id: 'developer', nome: 'Developer' }, { id: 'qa-engineer', nome: 'QA Engineer' }, { id: 'reviewer', nome: 'Reviewer' }]
const steps = (...list) => list.map(([id, state, profileId = null, type = 'task']) => ({ id, label: id, state, profileId, type }))

test('o cartão desenha uma coluna por onda e marca quem espera sessão', () => {
  const card = row('p', 'running', {
    waves: [['plano'], ['dev'], ['qa', 'rv']],
    steps: steps(['plano', 'done', null, 'approval'], ['dev', 'done', 'developer'], ['qa', 'running', 'qa-engineer'], ['rv', 'ready', 'reviewer'], ['extra', 'pending', 'developer']),
  })
  const sessions = { limit: 1, used: 1, team: 1, teamLimit: 3 }
  const html = queueView({ items: [card], totals, done: 0, next: null, sessions }, 'all', '', true, '', { profiles })
  assert.equal([...html.matchAll(/class="lg-wave"/g)].length, 4, 'três ondas e a etapa fora das ondas')
  assert.match(html, /data-key="chip-qa" data-state="running"/)
  assert.match(html, /data-key="chip-rv" data-state="waiting"/)
  assert.match(html, /data-key="chip-dev" data-state="done"/)
  assert.match(html, /<b>QA Engineer<\/b> testando · Reviewer aguarda sessão/)
  assert.match(html, /data-flow="live"/)
  assert.match(html, /1 de 1 em uso · no limite/)
  assert.match(html, /data-key="slot-p-qa" data-busy="true">\s*<b>QA<\/b>/)
})

test('decisão e bloqueio trazem a frase e a ação do cartão; outras equipes ocupam vagas', () => {
  const items = [
    row('d', 'decision', { decisions: ['Aprovar o plano v1'], waves: [['ap']], steps: steps(['ap', 'decision', null, 'approval']) }),
    row('b', 'blocked', { waves: [['rv']], steps: steps(['rv', 'blocked', 'reviewer']) }),
  ]
  const sessions = { limit: 3, used: 2, team: 0, teamLimit: 3 }
  const html = queueView({ items, totals, done: 0, next: null, sessions }, 'all', '', true, '', { profiles })
  assert.match(html, /<b>Aprovar o plano v1<\/b> · sua decisão/)
  assert.match(html, /data-act="open" data-value="d">Revisar</)
  assert.match(html, /<b>Bloqueio<\/b> · Reviewer: rv/)
  assert.match(html, /Ver bloqueio →/)
  assert.equal([...html.matchAll(/data-busy="other"/g)].length, 2)
  assert.match(html, /data-key="slot-free-0"/)
  assert.match(html, /2 de 3 em uso<\/small>/)
})

test('histórico identifica origem, projeto e duração sem inventar tags para registros antigos', () => {
  const data = { items: [
    row('chat', 'done', { source: 'chat', repos: ['app<demo>', 'api'], item: 52 }),
    row('form', 'cancelled', { source: 'panel', repos: ['admin'] }),
    row('old', 'done'),
  ], totals, done: 2, next: null }
  const html = queueView(data, 'closed')
  assert.match(html, /app&lt;demo&gt;, api/)
  assert.match(html, /\+1<\/span>/)
  assert.match(html, /#52/)
  assert.match(html, /Conversa/)
  assert.match(html, /Painel/)
  assert.equal(html.match(/class="lg-delivery-origin"/g).length, 2)
  assert.equal(html.match(/class="lg-history-duration"/g).length, 3)
  assert.equal(html.match(/class="lg-delivery-route"/g).length, 3)
})

test('Agora compartilha as tags do Histórico e mantém o progresso e a ação da entrega', () => {
  const items = [row('active', 'running', { source: 'chat', item: 72, repos: ['api<main>', 'web'] }),
    row('gate', 'decision', { source: 'panel', decisions: ['Conferir plano'] }),
    row('old', 'queued')]
  const html = queueView({ items, totals, done: 0 }, 'all')
  assert.match(html, /lg-delivery-id">#72</)
  assert.match(html, /api&lt;main&gt;, web/)
  assert.match(html, /\+1<\/span>/)
  assert.equal(html.match(/class="lg-delivery-route"/g).length, 3)
  assert.equal(html.match(/class="lg-delivery-origin"/g).length, 2)
  assert.match(html, /Conversa/)
  assert.match(html, /Painel/)
  assert.match(html, /aria-valuenow="1"/)
  assert.match(html, />1\/3<\/span>/)
  assert.match(html, /data-value="gate">Revisar/)
  assert.doesNotMatch(html, /lg-history-duration/)
})
