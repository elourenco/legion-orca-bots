import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executionProjection, jobSummary, performanceOf } from '../plugin/observability.mjs'

const node = (id, type, state, props = {}) => ({ id, type, state, label: id, attempts: [], ...props })
const execution = (props = {}) => ({
  id: 'execution', domainId: 'team', version: 4, state: 'running', createdAt: 100, updatedAt: 150,
  request: { title: 'Integrar duas APIs' }, nodes: [], decisions: [], events: [], ...props,
})

test('a projeção conta tarefas expandidas e decisões, preserva tentativas e explicita etapas reabertas', () => {
  const job = execution({
    nodes: [
      node('inicio', 'start', 'done'),
      node('plano', 'task', 'done', { profileId: 'orchestrator' }),
      node('aceite', 'approval', 'decision'),
      node('implementar--r1', 'task', 'ready', {
        profileId: 'developer', repo: 'api', attempts: [
          { id: 'a1', state: 'done', start: 120, end: 130 },
          { id: 'a2', state: 'failed', start: 140, end: 150 },
        ],
      }),
      node('implementar--r2', 'task', 'running', {
        profileId: 'developer', repo: 'web', attempts: [{ id: 'b1', state: 'running', start: 145 }],
      }),
      node('fim', 'finish', 'pending'),
    ],
    events: [
      { seq: 1, at: 110, kind: 'approve', stepId: 'aceite' },
      { seq: 2, at: 135, kind: 'adjust', stepId: 'aceite' },
      { seq: 2, at: 135, kind: 'adjust', stepId: 'aceite' },
    ],
  })
  const original = structuredClone(job)
  const flow = executionProjection(job, 160)
  assert.deepEqual(flow.progress, { completed: 1, applicable: 4, attempts: 3, retries: 1, reopens: 2 })
  assert.deepEqual(flow.events.map(event => event.seq), [1, 2])
  assert.equal(flow.performance.reopens, 1)
  assert.deepEqual(flow.steps.filter(step => step.repo).map(step => [step.repo, step.latestAttemptId]), [
    ['api', 'a2'], ['web', 'b1'],
  ])
  const developers = flow.roles.find(role => role.id === 'developer')
  assert.equal(developers.active, 1)
  assert.deepEqual(developers.progress, { completed: 0, applicable: 2, attempts: 3, retries: 1, reopens: 1 })
  const row = jobSummary(job)
  assert.deepEqual(row.progress, flow.progress)
  assert.deepEqual(row.steps.map(step => step.id), ['plano', 'aceite', 'implementar--r1', 'implementar--r2'])
  // Sem ondas gravadas, a lista recebe uma lista vazia; com ondas, só as etapas visíveis.
  assert.deepEqual(row.waves, (job.waves ?? []).map(g => g.filter(id => row.steps.some(s => s.id === id))).filter(g => g.length))
  assert.deepEqual(jobSummary({ ...job, waves: [['inicio'], ['plano', 'aceite'], ['sumiu']] }).waves, [['plano', 'aceite']])
  assert.deepEqual(job, original)
})

test('contadores por tentativa deduplicam snapshots, preservam zero e não adicionam cache ao total', () => {
  const job = execution({ nodes: [
    node('lead', 'task', 'done', { profileId: 'orchestrator', attempts: [
      { id: 'lead-1', start: 110, end: 111, state: 'done', metrics: { inputTokens: 100 } },
    ] }),
    node('developer', 'task', 'done', { profileId: 'developer', attempts: [
      { id: 'a1', start: 112, end: 130, state: 'done', provider: 'codex', metrics: {
        inputTokens: 8, cachedInputTokens: 7, outputTokens: 2, toolCalls: 0,
      } },
      { id: 'a1', start: 112, state: 'running', provider: 'codex', metrics: { inputTokens: 5 } },
    ] }),
    node('qa', 'qa', 'done', { profileId: 'qa', attempts: [
      { id: 'b1', start: 140, end: 145, state: 'done', provider: 'gemini', metrics: {
        inputTokens: 4, cacheTokens: 0, outputTokens: -2, totalTokens: 9, toolCalls: 4.5,
      } },
    ] }),
  ] })
  const perf = performanceOf(job, 160)
  assert.equal(perf.steps.length, 3)
  assert.deepEqual(perf.orchestrator, { status: 'unavailable' })
  assert.deepEqual(perf.totals, {
    inputTokens: { value: 12, count: 2, expected: 2, status: 'complete' },
    outputTokens: { value: 2, count: 1, expected: 2, status: 'partial' },
    cacheTokens: { value: 7, count: 2, expected: 2, status: 'complete' },
    totalTokens: { value: 9, count: 1, expected: 2, status: 'partial' },
    toolCalls: { value: 0, count: 1, expected: 2, status: 'partial' },
  })
  assert.deepEqual(perf.providers.codex.totalTokens, { value: null, count: 0, expected: 1, status: 'unavailable' })
  assert.deepEqual(perf.providers.gemini.totalTokens, { value: 9, count: 1, expected: 1, status: 'complete' })
  assert.equal(perf.steps[0].duration, null)
  assert.equal(perf.retries, 0)
})

test('tempo de parede considera trabalho e espera concorrentes e congela após cancelamento', () => {
  const job = execution({
    state: 'cancelled', updatedAt: 200,
    nodes: [
      node('dev', 'task', 'done', { attempts: [{ id: 'a', start: 120, end: 150, queued: 5, state: 'done' }] }),
      node('qa', 'qa', 'cancelled', { attempts: [{ id: 'b', start: 140, end: 200, queued: 5, state: 'cancelled' }] }),
    ],
    decisions: [
      { at: 105, atResolution: 117, state: 'approved' },
      { at: 130, atResolution: 165, state: 'approved' },
      { at: 150, state: 'obsolete' },
      { at: 170, atResolution: 200, state: 'cancelled' },
    ],
    events: [{ seq: 1, at: 150, kind: 'completed', stepId: 'dev' }],
  })
  const perf = performanceOf(job, 5000)
  assert.equal(perf.elapsed, 100)
  assert.equal(perf.first, 50)
  assert.equal(perf.work, 80)
  assert.equal(perf.waiting, 15)
  assert.equal(perf.decisionWaiting, 77)
  assert.equal(perf.unclassified, 5)
  assert.equal(perf.steps.reduce((sum, attempt) => sum + attempt.duration, 0), 90)
})

test('esperas abertas e legado sem consumo distinguem ausência de zero observado', () => {
  const job = execution({
    nodes: [
      node('qa', 'qa', 'ready', { readyAt: 110 }),
      node('dev', 'task', 'running', { attempts: [{ start: 120, state: 'running' }] }),
    ],
    decisions: [{ at: 115, state: 'open' }],
    events: [{ seq: 1, at: 116, kind: 'approve', stepId: 'dev' }],
  })
  const flow = executionProjection(job, 140)
  assert.equal(flow.progress.reopens, 0)
  assert.equal(flow.performance.work, 20)
  assert.equal(flow.performance.waiting, 10)
  assert.equal(flow.performance.decisionWaiting, 25)
  assert.deepEqual(flow.performance.totals.outputTokens, { value: null, count: 0, expected: 1, status: 'unavailable' })
  assert.equal(flow.steps[1].latestAttemptId, executionProjection(job, 200).steps[1].latestAttemptId)
})

test('tentativa sem recibo de término em estado incerto não vira trabalho observado', () => {
  const job = execution({
    state: 'paused',
    nodes: [node('dev', 'task', 'unknown', { attempts: [{ id: 'a', start: 110, state: 'unknown' }] })],
    events: [{ seq: 1, at: 120, kind: 'pause' }],
  })
  const perf = performanceOf(job, 150)
  assert.equal(perf.work, 0)
  assert.equal(perf.waiting, 30)
  assert.equal(perf.unclassified, 20)
  assert.equal(perf.steps[0].duration, null)
  assert.equal(perf.simultaneous, 0)
})

test('a decisão revisada aponta ao par vigente sem apresentar o resumo anterior como atual', async () => {
  const { decisionDetails } = await import('../plugin/monitor.mjs')
  const plan = [{ id: 'plano', summary: 'Escopo antigo' }]
  assert.match(decisionDetails({ plan }), /Escopo antigo/)
  assert.match(decisionDetails({ plan, documentRevision: 1 }), /Escopo antigo/)
  const revised = decisionDetails({ plan, documentRevision: 2 })
  assert.match(revised, /Documentos · v2/)
  assert.doesNotMatch(revised, /Escopo antigo/)
})
