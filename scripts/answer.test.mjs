import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { answerText, readAnswer } from '../plugin/answer.mjs'
import { answerView } from '../plugin/answer-view.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { createExecution } from '../plugin/executions.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { createView } from '../plugin/deliveries.mjs'
import { Store } from '../plugin/store.mjs'

const answer = { sections: [{ title: 'Onde fica', rows: [{ label: 'Telas', text: '`src/pages`' }] }],
  attention: [{ text: 'As telas de modelos não têm rota em `App.tsx`.', request: 'Criar a rota das telas de modelos' }] }

async function consult(t) {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = store.saveDomain(await newDomain({ name: 'Equipe', workspace: '/tmp/legion-consulta', repos: ['app', 'api'] },
    { id: 'lead', name: 'Lead', agent: 'claude' }), randomUUID())
  const { id } = createExecution(store, { domainId: domain.id, domainRevision: domain.revision, requestId: randomUUID(), source: 'chat', chatId: randomUUID(),
    demand: { stage: 'consulta', title: 'Como o app está organizado?', repos: ['app'] } })
  const job = inJob(store, domain.id, id, row => { row.runId = 'run'; row.state = 'running' })
  const report = extra => leadReport(store, domain.id, id, { stepId: job.nodes.find(n => n.profileId === 'orchestrator').id, version: job.version,
    requestId: randomUUID(), outcome: 'passed', summary: 'É uma SPA React.', ...extra })
  return { report, domain, read: () => store.job(domain.id, id) }
}

test('a resposta em partes é gravada com a consulta e aparece escapada', async t => {
  const f = await consult(t)
  f.report({ answer: { ...answer, sections: [...answer.sections, { title: '<img src=x>', rows: [{ label: 'a', text: '<b>' }] }] } })
  const job = f.read()
  assert.equal(job.state, 'done')
  assert.deepEqual(job.nodes.find(n => n.result).result.answer.attention, answer.attention)
  const html = answerView({ ...job, hasChat: true })
  assert.match(html, /<dt>Telas<\/dt><dd><code>src\/pages<\/code><\/dd>/)
  assert.match(html, /data-act="answer-delivery" data-value="0"/)
  assert.doesNotMatch(html, /<img|<b>/)
  assert.equal(answerText(job, 'Vale atenção').split('\n\n')[2], 'Onde fica\n- Telas: src/pages')
})

test('sem partes, ou com partes que não servem, fica só o resumo', async t => {
  for (const value of [undefined, null, 'texto', [], {}, { sections: 'x' }, { sections: [{ title: 'Vazia', rows: [] }], attention: [{ text: ' ' }] }])
    assert.equal(readAnswer(value), undefined)
  const many = readAnswer({ sections: Array(9).fill({ title: 'T', rows: Array(20).fill({ label: 'l'.repeat(200), text: 'x'.repeat(900) }) }) })
  assert.deepEqual([many.sections.length, many.sections[0].rows.length, many.sections[0].rows[0].label.length, many.sections[0].rows[0].text.length], [4, 8, 80, 400])
  const f = await consult(t)
  f.report({ answer: 'texto' })
  const html = answerView(f.read())
  assert.match(html, /É uma SPA React\./)
  assert.doesNotMatch(html, /<section|job-chat/)
})

test('uma credencial nas partes recusa o relatório inteiro', async t => {
  const f = await consult(t)
  assert.throws(() => f.report({ answer: { sections: [{ title: 'Chave', rows: [{ label: 'env', text: 'password="' + 'a'.repeat(16) + '"' }] }] } }), /secret/)
  assert.equal(f.read().state, 'running')
})

test('criar entrega abre o formulário com o achado, o projeto e a origem', async t => {
  const { domain } = await consult(t)
  const html = createView(domain, { stage: 'entrega', title: 'Criar a rota', repos: ['api'], description: 'Sem rota.', source: 'Consulta “x”' })
  assert.match(html, /value="entrega" checked/)
  assert.match(html, /value="api" checked/)
  assert.doesNotMatch(html, /value="app" checked/)
  assert.match(html, /<p class="hint">Consulta “x” · Sem rota\.<\/p>/)
  assert.match(html, />Sem rota\.<\/textarea>/)
  assert.match(html, /value="Consulta “x”"/)
  assert.match(createView(domain), /value="app" checked/)
})
