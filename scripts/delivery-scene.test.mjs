import assert from 'node:assert/strict'
import test from 'node:test'
import { sceneView, shortNames, outcomeProjection, proofDrawer } from '../plugin/delivery-scene.mjs'
import { pactView } from '../plugin/proof-view.mjs'
import { coverageOf } from '../plugin/requirements.mjs'
import { monitor, verdicts } from '../plugin/monitor.mjs'

const node = (id, profileId, state, extra = {}) => ({ id, type: 'task', label: id, profileId, state, deps: [], attempts: [], ...extra })
const job = (nodes, extra = {}) => ({ id: 'e', state: 'running', createdAt: 1000, updatedAt: 23000, hasChat: true, version: 1,
  request: { stage: 'entrega', title: 'x', repos: ['loja-bff'] }, waves: [], events: [], decisions: [],
  nodes: [node('inicio', null, 'done', { type: 'start' }), ...nodes, node('fim', null, 'pending', { type: 'finish' })], ...extra })
const view = (value, { card = '', open = false } = {}) => monitor(value, '', card, step => `[${step.id}]`, () => '', open)
const values = (html, name) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map(match => match[1])

test('cena: só quem participa aparece, e o elmo enche com as etapas concluídas', () => {
  const html = view(job([node('plano', 'planner', 'done'), node('aprovacao', null, 'done', { type: 'approval' }),
    node('implementar', 'developer', 'running', { attempts: [{ id: 'a', profileId: 'developer', provider: 'codex', model: 'gpt-6.2-sol', state: 'running', start: 2000 }] }),
    node('aceite', 'qa-engineer', 'pending')]))
  assert.match(html, /data-tone="live"/)
  assert.deepEqual([...html.matchAll(/data-key="node-([\w-]+)" data-act="role"/g)].map(m => m[1]), ['planner', 'developer', 'qa-engineer'])
  assert.equal(html.match(/class="ds-beam"/g).length, 1)
  assert.match(html, /Desenvolvedor implementando/)
  // Duas etapas prontas e uma em curso, de quatro: 2,4 ÷ 4 = 60%.
  assert.match(html, /translateY\(25\.6px\)/)
  assert.match(html, /<b>Você<\/b>/)
  assert.match(html, /data-agent="codex">Codex/)
})

test('cena: a consulta respondida no chat conta como trabalho e termina com o resultado', () => {
  const request = { stage: 'consulta', title: 'x', repos: ['loja-admin'] }
  const working = view(job([node('responder', 'orchestrator', 'ready')], { request }))
  assert.match(working, /Lendo o projeto para responder/)
  assert.doesNotMatch(working, /Etapas da entrega|0 de 1/)
  const done = view(job([node('responder', 'orchestrator', 'done', { result: { summary: 'React & Vite', outcome: 'passed' } })], { request, state: 'done' }))
  assert.match(done, /data-tone="done"/)
  assert.match(done, /Respondida em 22 s<\/b> · loja-admin/)
  assert.doesNotMatch(done, /ds-numbers|ds-now/)
  assert.match(done, /React &amp; Vite/)
  assert.match(done, /data-act="job-chat">Continuar no chat/)
  assert.doesNotMatch(done, /data-ds-clock/)
})

test('cena: com mais de um projeto, os projetos entram no lugar dos especialistas', () => {
  const step = (repo, id, profileId, state, extra) => node(`${id}--${repo}`, profileId, state, { repo, ...extra })
  const repos = ['loja-bff', 'loja-admin', 'loja-app']
  const nodes = [node('plano', 'planner', 'done'), step('loja-bff', 'implementar', 'developer', 'done'), step('loja-bff', 'aceite', 'qa-engineer', 'pending'),
    step('loja-admin', 'implementar', 'developer', 'running', { attempts: [{ id: 'observed', state: 'running', start: 2000 }] }), step('loja-app', 'implementar', 'developer', 'failed')]
  const html = view(job(nodes, { request: { stage: 'entrega', title: 'x', repos } }))
  assert.deepEqual(values(html, 'data-value').filter(value => value.startsWith('repo:')).slice(0, 3), repos.map(repo => 'repo:' + repo))
  assert.match(html, /data-key="token-loja-admin-developer-0"/)
  assert.match(html, /<b>loja-bff<\/b><small>Esperando a vez/)
  assert.match(html, /<b>loja-admin<\/b><small>Desenvolvedor implementando/)
  assert.match(html, /<b>loja-app<\/b><small>Desenvolvedor: Falhou/)
  assert.match(html, /data-tone="halt"/)
  // Abrir um projeto mostra só as etapas dele.
  const detail = view(job(nodes, { request: { stage: 'entrega', title: 'x', repos } }), { card: 'repo:loja-bff' }).split('data-key="extra"')[1].split('data-key="tasks"')[0]
  assert.match(detail, /aceite--loja-bff/)
  assert.doesNotMatch(detail, /loja-admin/)
})

test('cena: nomes curtos sem o prefixo comum, e no máximo seis lugares em volta', () => {
  assert.deepEqual([...shortNames(['loja-bff', 'loja-admin']).values()], ['bff', 'admin'])
  assert.deepEqual([...shortNames(['api', 'web']).values()], ['api', 'web'])
  assert.deepEqual([...shortNames(['loja-bff', 'site']).values()], ['loja-b', 'site'])
  const projects = Array.from({ length: 9 }, (_, i) => ({ name: 'p-' + i, state: 'pending', text: '', progress: 0, tokens: i === 8 ? [{ id: 'developer', name: 'Dev' }] : [] }))
  const html = sceneView({ tone: 'live', fill: 0, tasks: [{ state: 'running', repo: 'p-8', profileId: 'developer', attempts: [{ state: 'running' }] }], people: [], projects, pressed: '', label: 'x', orchestrator: false })
  assert.equal(html.match(/data-value="repo:/g).length, 5)
  assert.match(html, /data-value="repo:p-8"/)
  assert.match(html, /\+4/)
})

test('etiquetas de parecer só aparecem quando todos daquele tipo passaram', () => {
  const passed = { state: 'done', result: { outcome: 'passed' } }
  const nodes = [{ type: 'qa', ...passed }, { type: 'qa', ...passed }, { type: 'review', ...passed }]
  assert.deepEqual(verdicts({ nodes }), ['Testes aprovados', 'Revisão aprovada'])
  assert.deepEqual(verdicts({ nodes: [...nodes, { type: 'review', state: 'done', result: { outcome: 'rejected' } }] }), ['Testes aprovados'])
  assert.deepEqual(verdicts({ nodes: [] }), [])
})


test('órbita: reserva e início incerto não produzem atividade observada', () => {
  for (const state of ['starting', 'unknown', 'ready', 'running']) {
    const html = view(job([node('dev', 'developer', state)]))
    assert.match(html, /data-active="false"/)
    assert.doesNotMatch(html, /class="ds-beam"/)
  }
  const html = view(job([node('dev', 'developer', 'running', { attempts: [{ state: 'running', start: 2000 }] })]))
  assert.match(html, /data-active="true"/)
  assert.match(html, /class="ds-beam"/)
})

test('resultados: critérios mantêm identidade, prova e arquivos sem inferir vínculos', () => {
  const value = job([node('dev', 'developer', 'done', { repo: 'api', access: 'write', result: {
    criteria: [{ id: 'R1.1', state: 'done', files: ['src/id.ts'] }] } }),
  node('qa', 'qa-engineer', 'done', { type: 'qa', repo: 'api', result: {
    criteria: [{ id: 'R1.1', state: 'passed', evidence: 'Reenvio validado' }] } })], {
    request: { stage: 'entrega', title: 'x', repos: ['api'] },
    contract: { requirements: [{ id: 'R1', title: 'Reconexão', criteria: [
      { id: 'R1.1', text: 'Identificar cada envio' }, { id: 'R1.2', text: 'Preservar recibos' }] }], questions: [] },
  })
  const rows = outcomeProjection(value)
  assert.equal(rows[0].id, 'R1.1')
  assert.equal(rows[0].state, 'ok')
  assert.deepEqual(rows[0].files, ['src/id.ts'])
  assert.deepEqual(rows[0].steps.map(step => step.id), ['dev', 'qa'])
  assert.equal(rows[1].steps.length, 0)
  // As provas moram no painel de escudos: só o critério aberto é montado.
  let reads = 0
  const detail = () => { reads++; return '<p>etapa</p>' }
  const drawer = row => proofDrawer(rows.find(item => item.id === row.id), value, detail)
  const closed = pactView(coverageOf(value), { open: true, drawer })
  assert.equal(reads, 0)
  assert.equal(closed.match(/data-act="outcome"[^>]*aria-expanded="false"/g).length, 2)
  assert.doesNotMatch(closed, /src\/id.ts|<p>Reenvio validado/)
  const open = pactView(coverageOf(value), { open: true, expanded: new Set(['R1.1']), drawer })
  assert.equal(reads, 2)
  assert.match(open, /data-act="outcome" data-value="R1.1" aria-expanded="true"/)
  assert.match(open, /<p>Reenvio validado<\/p>/)
  assert.match(open, /src\/id.ts/)
  assert.match(open, /data-key="proof-R1.1"/)
  assert.match(open, /data-act="documents" data-value="R1.1"/)
})

test('resultados: sem especificação aprovada não há critérios, e a gaveta escapa dados', () => {
  const value = job([node('dev', 'developer', 'starting', { outputs: ['Identificar <envio>'] })])
  assert.deepEqual(outcomeProjection(value), [])
  assert.equal(pactView(coverageOf(value)), '')
  assert.equal(proofDrawer(undefined, value), '')
  const html = proofDrawer({ id: 'R1.1', evidence: '<b>x</b>', targets: [{ repo: '<api>', state: 'ok' }], history: [], commits: [], files: ['<a>.ts'], steps: [] }, value)
  assert.doesNotMatch(html, /<b>x|<api>|<a>/)
  assert.match(html, /&lt;api&gt; · Comprovado/)
})
