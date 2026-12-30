import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { newDomain } from '../plugin/domains.mjs'
import { Store } from '../plugin/store.mjs'
import { periodStart, queueView, readyView } from '../plugin/deliveries.mjs'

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
  assert.deepEqual([...new Set(order)], ['attention', 'running', 'queued'])
  const attention = html.slice(html.indexOf('data-group="attention"'), html.indexOf('data-group="running"'))
  assert.match(attention, /Entrega x/)
  assert.match(attention, /Entrega b/)
  assert.doesNotMatch(html, /id="lg-query"/)
  // Uma etapa que falhou também pede a pessoa, mesmo com outros projetos andando. Grupo vazio não aparece.
  const failed = queueView({ items: [row('f', 'running', { blocked: 1 })], totals, done: 0, next: null }, 'all', '', true)
  assert.deepEqual([...failed.matchAll(/data-group="(\w+)"/g)].map(match => match[1]), ['attention', 'attention'])
  assert.doesNotMatch(html, /lg-totals|Aguardando uma nova demanda/)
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

test('o cartão mostra o progresso, quem trabalha e quem espera sessão', () => {
  const card = row('p', 'running', {
    stage: 'entrega', repos: ['api', 'web'], since: Date.now() - 65_000, worker: { provider: 'codex', model: 'gpt-6.2-sol' }, progress: { completed: 2, applicable: 5 },
    steps: steps(['plano', 'done', null, 'approval'], ['dev', 'done', 'developer'], ['qa', 'running', 'qa-engineer'], ['rv', 'ready', 'reviewer'], ['extra', 'pending', 'developer']),
  })
  const sessions = { limit: 1, used: 1, team: 1, teamLimit: 3 }
  const html = queueView({ items: [card], totals, done: 0, next: null, sessions }, 'all', '', true, '', { profiles })
  assert.match(html, /Analista de QA testando · Revisor aguarda sessão/)
  // O destaque conta só etapas concluídas. Os cartões compactos mantêm o anel em curso.
  assert.match(html, /--steps:5;--complete:40%/)
  assert.match(html, /2 de 5 etapas/)
  assert.match(html, /flow-satellite.*>QA<\/text>/)
  assert.doesNotMatch(html, />RV<\/text>/)
  const compact = queueView({ items: [card], done: 0 }, 'all', '', true, '', { profiles, feature: false })
  assert.match(compact, /data-share="48" data-live="true"/)
  assert.match(html, /data-dl-since="\d+">01:05</)
  assert.match(html, /data-stage="entrega">Entrega<.*title="api, web">2 projetos<.*data-agent="codex"[^>]*>gpt-6\.2-sol</s)
  assert.match(html, /1 de 1 em uso · no limite/)
  assert.match(html, /data-key="slot-p-qa" data-busy="true">\s*<b>QA<\/b>/)
})

test('o mesmo especialista em dois projetos aparece uma vez, com a contagem', () => {
  const both = row('m', 'running', { repos: ['api', 'web'], steps: steps(['d1', 'running', 'developer'], ['d2', 'running', 'developer']) })
  assert.match(queueView({ items: [both], totals, done: 0, next: null }, 'all', '', true, '', { profiles }), /Desenvolvedor implementando em 2 projetos/)
})

test('decisão e bloqueio trazem a frase do cartão; as vagas só aparecem no limite', () => {
  const items = [
    row('d', 'decision', { decisions: ['Aprovar o plano v1'], steps: steps(['ap', 'decision', null, 'approval']) }),
    row('b', 'blocked', { steps: steps(['rv', 'blocked', 'reviewer']) }),
  ]
  const view = sessions => queueView({ items, totals, done: 0, next: null, sessions }, 'all', '', true, '', { profiles })
  const html = view({ limit: 3, used: 2, team: 0, teamLimit: 3 })
  assert.match(html, /<span class="dl-now">Aprovar o plano v1</)
  assert.match(html, /<span class="dl-now">Revisor: Bloqueada</)
  assert.match(html, /ds-tag-you">Bloqueio</)
  assert.doesNotMatch(html, /lg-sessions/)
  const crowded = view({ limit: 2, used: 2, team: 0, teamLimit: 3 })
  assert.equal([...crowded.matchAll(/data-busy="other"/g)].length, 2)
  assert.match(crowded, /2 de 2 em uso · no limite/)
})

test('as concluídas de hoje fecham a lista, com o Histórico a um toque', () => {
  const recent = [row('c', 'done', { stage: 'consulta', repos: ['api'], elapsed: 22_000 }), row('e', 'done', { stage: 'entrega', repos: ['api'], prs: 2 })]
  const html = queueView({ items: [], recent, totals, done: 2, next: null }, 'all', '', true, '<convite>')
  assert.ok(html.indexOf('<convite>') < html.indexOf('Concluídas hoje'))
  assert.match(html, /00:22.*Respondida no chat/s)
  assert.match(html, /Entrega concluída.*2 PRs abertos/s)
  assert.match(html, /data-act="filter" data-value="closed"|data-value="closed">Histórico/)
  // Sem nada aberto nem concluído hoje, ficam só o convite e o caminho para o Histórico.
  const quiet = queueView({ items: [], recent: [], totals, done: 0, next: null, past: true }, 'all', '', true, '<convite>')
  assert.doesNotMatch(quiet, /lg-empty|lg-group/)
  assert.match(quiet, /<convite>.*Histórico/s)
  assert.doesNotMatch(queueView({ items: [], recent: [], totals, done: 0, next: null, past: false }, 'all', '', true, '<convite>'), /Histórico/)
})

test('o convite não simula atividade sem mensagem e expõe ações por resultado', () => {
  const team = { botName: 'Equipe <teste>' }
  const idle = readyView(team)
  assert.match(idle, /data-kind="idle".*Equipe &lt;teste&gt;.*Abrir chat/s)
  assert.doesNotMatch(idle, /Esperando seu pedido|Voltar ao chat|ask-cancel|<teste>/)
  assert.match(readyView(team, { opening: true }), /disabled aria-busy="true".*Abrindo…/s)
  assert.match(readyView(team, { failure: 'uncertain' }), /Abertura do chat a confirmar.*Tentar novamente/s)
  const seen = { chatId: 'test', state: 'unconfirmed', text: '<img onerror="alert()">' }
  const waiting = readyView(team, { seen })
  assert.match(waiting, /Registro da entrega a confirmar.*radar-chat.*radar-dismiss/s)
  assert.doesNotMatch(waiting, /<img|radar-create/)
  const answered = { ...seen, state: 'answered', originHome: true }
  assert.match(readyView(team, { seen: answered }), /radar-create.*radar-chat.*radar-dismiss/s)
  for (const patch of [{ originHome: false }, { originHome: undefined }, { shortened: true }]) {
    const result = readyView(team, { seen: { ...answered, ...patch } })
    assert.doesNotMatch(result, /radar-create/)
    assert.match(result, /radar-chat.*radar-dismiss/s)
  }
})

test('há um único destaque e o símbolo corresponde ao estado da entrega', () => {
  for (const state of ['queued', 'running', 'paused', 'decision', 'blocked', 'unknown', 'cancelling', 'done']) {
    const item = row('first', state)
    const data = state === 'done' ? { items: [], recent: [item] } : { items: [item, row('next', 'queued')] }
    const html = queueView(data, 'all')
    assert.equal(html.match(/class="flow-picture"/g)?.length, 1)
    assert.ok(html.includes('data-key="flow-art-' + state + '"'), state)
    assert.match(html, /data-act="open" data-value="first"/)
  }
  assert.match(queueView({ items: [row('pr', 'running', { follow: 'checking' })] }, 'all'), /flow-art-pr/)
  assert.match(queueView({ items: [row('closed', 'cancelled')] }, 'closed'), /data-status="cancelled".*Cancelada/s)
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
