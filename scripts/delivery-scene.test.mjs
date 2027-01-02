import assert from 'node:assert/strict'
import test from 'node:test'
import { sceneView, shortNames, outcomeProjection } from '../plugin/delivery-scene.mjs'
import { criterionView } from '../plugin/criterion-view.mjs'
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
  // O movimento fica na etapa em curso: um brilho só, na parte dela, e nada que dê a volta no anel.
  assert.deepEqual(values(html, 'class="ds-live" data-key'), ['live-implementar'])
  assert.equal(html.match(/data-key="part-implementar" data-state="running" d="([^"]+)"/)[1], html.match(/data-key="live-implementar" pathLength="1" d="([^"]+)"/)[1])
  assert.doesNotMatch(html, /ds-comet/)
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
    assert.doesNotMatch(html, /class="ds-beam"|class="ds-live"/)
  }
  const html = view(job([node('dev', 'developer', 'running', { attempts: [{ state: 'running', start: 2000 }] })]))
  assert.match(html, /data-active="true"/)
  assert.match(html, /class="ds-beam"/)
  assert.match(html, /class="ds-live" data-key="live-dev"/)
})

test('órbita: com muitas etapas, o brilho cobre só o trecho em curso do arco', () => {
  const nodes = Array.from({ length: 20 }, (_, i) => node('e' + i, 'developer', i < 5 ? 'done' : i === 5 ? 'running' : 'pending',
    i === 5 ? { attempts: [{ state: 'running', start: 2000 }] } : {}))
  const html = view(job(nodes))
  assert.match(html, /data-key="part-total"/)
  // 5 de 20 prontas: o trecho começa a um quarto da volta (à direita do centro) e cobre uma etapa.
  assert.match(html, /class="ds-live" data-key="live-total" pathLength="1" d="M242 150A82 82 0 0 1 /)
  assert.doesNotMatch(view(job(nodes.map(row => ({ ...row, state: row.state === 'running' ? 'pending' : row.state, attempts: [] })))), /ds-live/)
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
  // Na lista, cada critério é um botão que abre a própria tela; nada das provas é montado ali.
  const list = pactView(coverageOf(value), { open: true })
  assert.deepEqual(values(list, 'data-act="outcome" data-value'), ['R1.1', 'R1.2'])
  assert.doesNotMatch(list, /aria-expanded="(?:true|false)" aria-controls="sp-proof|src\/id.ts|Reenvio validado<\/p>/)
  // A tela do critério: posição, estado, ações no topo e, abaixo, a prova, quem trabalhou e os arquivos.
  const screen = criterionView(value, 'R1.1', { actions: step => `<button data-step="${step.id}">x</button>` })
  assert.match(screen, /data-key="criterion" data-state="ok"/)
  assert.match(screen, /1 de 2/)
  assert.match(screen, /<small class="cr-req"><code>R1<\/code>Reconexão<\/small>/)
  assert.match(screen, /data-key="cr-prev" data-act="outcome" data-value="" aria-label="Critério anterior" title="Critério anterior" disabled/)
  assert.match(screen, /data-act="outcome" data-value="R1.2" aria-label="Próximo critério"/)
  assert.match(screen, /data-act="documents" data-value="R1.1"/)
  assert.deepEqual(values(screen, 'data-key="cr-group-[^"]*" aria-label'), ['Desenvolvedor', 'Analista de QA'])
  assert.deepEqual(values(screen, '<button data-step'), ['dev', 'qa'])
  // As ações vêm antes de qualquer bloco de leitura.
  assert.ok(screen.indexOf('data-key="cr-bar"') < screen.indexOf('data-key="cr-proof"'))
  assert.match(screen, /class="cr-evidence"><div class="lg-prose"><p>Reenvio validado<\/p>/)
  assert.match(screen, /<li><code>src\/id.ts<\/code><\/li>/)
  assert.deepEqual(values(screen, 'class="cr-step" data-key'), ['cr-step-dev', 'cr-step-qa'])
  assert.match(screen, /class="cr-said" data-state="passed"><b>Passou<\/b>/)
  // Sem registro de ninguém, a tela diz isso e só oferece a especificação.
  const empty = criterionView(value, 'R1.2', { actions: () => '' })
  assert.match(empty, /2 de 2/)
  assert.match(empty, /Ninguém registrou trabalho neste critério ainda\./)
  assert.doesNotMatch(empty, /cr-group|cr-files|cr-history/)
  assert.equal(criterionView(value, 'R9.9'), '')
})

test('tela do critério: “Quando…, então…” ganha uma linha por metade e caminhos viram código', () => {
  const value = job([node('dev', 'developer', 'running', { repo: 'api', access: 'write', attempts: [{ id: 'a', state: 'running', start: 2000 }] })], {
    request: { stage: 'entrega', title: 'x', repos: ['api'] },
    contract: { requirements: [{ id: 'R1', title: 'Documentos', criteria: [
      { id: 'R1.1', text: 'Quando se listar docs/features/, então haverá somente template.md.' }, { id: 'R1.2', text: 'O total diminui na hora.' }] }], questions: [] },
  })
  const live = { dev: [{ id: 'R1.1', state: 'done', files: ['docs/features/template.md'] }] }
  const screen = criterionView(value, 'R1.1', { live })
  assert.match(screen, /<dt>Quando<\/dt><dd>se listar <code>docs\/features\/<\/code><\/dd>/)
  assert.match(screen, /<dt>Então<\/dt><dd>haverá somente <code>template.md<\/code>\.<\/dd>/)
  // O relatório parcial de quem ainda trabalha já aparece, com o estado do critério.
  assert.match(screen, /data-state="half"/)
  assert.match(screen, /Código pronto, falta provar/)
  assert.match(screen, /class="cr-said" data-state="done"><b>Código pronto<\/b>/)
  assert.match(criterionView(value, 'R1.2', { live }), /<p class="cr-text">O total diminui na hora\.<\/p>/)
})

test('resultados: sem especificação aprovada não há critérios, e a tela do critério escapa dados', () => {
  const value = job([node('dev', 'developer', 'starting', { outputs: ['Identificar <envio>'] })])
  assert.deepEqual(outcomeProjection(value), [])
  assert.equal(pactView(coverageOf(value)), '')
  assert.equal(criterionView(value, 'R1.1'), '')
  const unsafe = job([node('qa', 'qa-engineer', 'done', { type: 'qa', repo: '<api>', label: '<i>aceite</i>', result: { summary: '<script>x</script>',
    criteria: [{ id: 'R1.1', state: 'passed', evidence: '<b>x</b>', files: ['<a>.ts'] }] } })], {
    request: { stage: 'entrega', title: 'x', repos: ['<api>'] },
    contract: { requirements: [{ id: 'R1', title: '<u>t</u>', criteria: [{ id: 'R1.1', text: 'Quando <img>, então <b>y</b>' }] }], questions: [] } })
  const html = criterionView(unsafe, 'R1.1')
  assert.doesNotMatch(html, /<b>x|<api>|<a>|<img>|<b>y|<u>|<i>aceite|<script>/)
  assert.match(html, /&lt;api&gt; · Comprovado/)
})
