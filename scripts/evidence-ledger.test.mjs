import assert from 'node:assert/strict'
import test from 'node:test'
import { appendCheckExecution, checkExecutionSummary, criterionEvidence, commitEvidence } from '../plugin/evidence-ledger.mjs'
import { planRevalidation } from '../plugin/check-policy.mjs'
import { assertReusedRevisions } from '../plugin/revisions.mjs'
import { coverageOf, readProof } from '../plugin/requirements.mjs'
import { checksView, checkHistoryView } from '../plugin/proof-view.mjs'
import { outcomeProjection } from '../plugin/delivery-scene.mjs'
import { criterionView } from '../plugin/criterion-view.mjs'
import { evidenceView } from '../plugin/evidence.mjs'
import { reportFor } from '../plugin/observability.mjs'
import { compactSettings, optionalSettings, setting } from '../plugin/team-options.mjs'

const criterion = { id: 'R1.1', text: 'Reconectar sem duplicar' }
const contract = { requirements: [{ id: 'R1', criteria: [criterion] }], questions: [] }
const proof = (repo, state = 'passed', extra = {}) => ({ id: criterion.id, repo, state, kind: 'suite', executionId: 'suite-reconnect', ...extra })
const result = (revision, criteria, outcome = 'passed') => ({ revision, criteria, outcome, summary: 'Reconexão' })
const qa = (repo, rev = 'rev2', proofs = [proof(repo)]) => {
  const value = result(rev, proofs)
  return { id: 'qa-' + repo, label: 'QA ' + repo, type: 'qa', repo, profileId: 'qa-engineer', state: 'done', result: value,
    attempts: [{ id: 'try-' + repo, revision: rev, start: 1, end: 2, result: value, state: 'done' }] }
}
const job = (nodes = []) => ({ id: 'job', domainId: 'team', state: 'running', request: { repos: ['api', 'app'], title: 'Reconnect', stage: 'entrega' },
  revision: 'rev2', contract, nodes, events: [], decisions: [], artifacts: [], createdAt: 1, updatedAt: 2 })
const testRow = (patch = {}) => ({ results: [{ command: 'test', passed: true, code: 0, tail: '', ms: 5 }], expected: ['test'], complete: true, altered: [], touched: [], ...patch })
const execution = (attemptId, revision = 'rev2', patch = {}) => ({ stepId: 'checks', attemptId, revision, profileId: 'orchestrator', at: 8, start: 3, ms: 5,
  configured: { api: ['test'], app: ['test'] }, repos: { api: testRow(), app: testRow() }, outcome: 'passed', ...patch })

test('I07: histórico é idempotente por tentativa funcional; revisão e execução tardias não substituem a atual', () => {
  const step = { id: 'checks', auto: true, state: 'done', attempts: [{ id: 'failed' }, { id: 'fixed' }], result: { outcome: 'passed' } }
  const value = job([step])
  appendCheckExecution(value, execution('fixed'))
  const current = structuredClone(value.checks)
  appendCheckExecution(value, execution('failed', 'rev1', { outcome: 'rejected', repos: { api: testRow(), app: testRow({ results: [{ command: 'test', passed: false, code: 1, tail: 'duplicado', ms: 5 }] }) } }))
  appendCheckExecution(value, execution('failed', 'rev1'))
  assert.equal(value.checkHistory.length, 2)
  assert.deepEqual(value.checks, current)
  assert.deepEqual(checkExecutionSummary(value).executions.map(row => row.current), [true, false])
  value.revision = 'rev3'
  assert.equal(checkExecutionSummary(value).current, 0)
  assert.match(checksView(value), /vão rodar de novo/)
})

test('I07: todos os alvos precisam de prova vigente; ausente, obsoleta, dispensada e interrompida não aprovam', () => {
  assert.equal(coverageOf(job([qa('api')])).proven, 0)
  assert.equal(coverageOf(job([qa('api'), qa('app', 'rev1')])).proven, 0)
  const waived = qa('app'); waived.result.outcome = 'waived'
  assert.equal(coverageOf(job([qa('api'), waived])).proven, 0)
  const cancelled = qa('app'); cancelled.state = 'cancelled'
  assert.equal(coverageOf(job([qa('api'), cancelled])).proven, 0)
  assert.equal(coverageOf(job([qa('api'), qa('app')])).proven, 1)
  const shared = qa('api', 'rev2', [{ id: criterion.id, state: 'passed', targets: ['api', 'app'], kind: 'suite', executionId: 'shared' }])
  assert.equal(coverageOf(job([shared])).proven, 1)
  assert.equal(criterionEvidence(job([shared])).length, 1)
  // An unscoped multi-project claim has no proof for either required target.
  delete shared.repo; delete shared.result.criteria[0].targets
  assert.equal(coverageOf(job([shared])).proven, 0)
})

test('I07: a revisão corrigida mantém a falha e o parecer anterior, sem contaminar a prova corrente', () => {
  const app = qa('app'), previous = result('rev1', [proof('app', 'failed', { evidence: 'Duplicado', files: ['src/reconnect.ts'] })], 'rejected')
  app.attempts.unshift({ id: 'old-app', revision: 'rev1', state: 'blocked', result: previous })
  const value = job([qa('api'), app]), rows = criterionEvidence(value)
  assert.deepEqual(rows.filter(row => row.targets.includes('app')).map(row => row.current), [false, true])
  assert.equal(coverageOf(value).proven, 1)
  const outcome = outcomeProjection(value)[0]
  assert.equal(outcome.history.length, 3)
  const html = criterionView(value, outcome.id)
  assert.match(html, /old-app/)
  assert.match(html, /Duplicado/)
  assert.match(html, /data-current="false"/)
})

test('I07: uma suíte compartilhada não duplica contagem e relatório preserva tipo, alvo e identidade', () => {
  const value = job([{ id: 'checks', state: 'done', attempts: [{ id: 'shared' }], result: { outcome: 'passed' } }])
  const shared = testRow({ results: [{ command: 'test', executionId: 'shared-suite', passed: true, code: 0, tail: '', ms: 5 }] })
  appendCheckExecution(value, execution('shared', 'rev2', { repos: { api: shared, app: shared } }))
  assert.equal(checkExecutionSummary(value).suites, 1)
  const rows = readProof([proof('api'), proof('app'), proof('api')], contract)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].kind, 'suite')
  assert.equal(rows[1].repo, 'app')
})

test('I07: política fixada amplia validação e o recorte exige impacto e dependências com evidência', () => {
  const configured = { api: ['test'], app: ['test'], docs: ['test'] }
  const value = job()
  assert.equal(planRevalidation(value, configured).mode, 'full')
  value.validationImpact = { revision: 'rev2', verified: true, dependenciesComplete: true,
    changed: [{ repo: 'api', files: ['src/reconnect.ts'], evidence: 'diff medido' }],
    dependencies: [{ repo: 'app', dependsOn: 'api', evidence: 'contrato importado' }] }
  value.repositoryRevisions = { docs: { fingerprint: 'same' } }
  value.checkHistory = [execution('previous', 'rev1', { repos: { docs: testRow() }, repositoryRevisions: { docs: { fingerprint: 'same' } } })]
  const planned = planRevalidation(value, configured)
  assert.deepEqual(planned.repos, ['api', 'app'])
  assert.deepEqual(planned.reused, ['docs'])
  assert.throws(() => assertReusedRevisions(planned, value.repositoryRevisions, { docs: { fingerprint: 'changed' } }), /changed/)
  assert.doesNotThrow(() => assertReusedRevisions(planned, value.repositoryRevisions, value.repositoryRevisions))
  value.deliveryContract = { policies: { checksCriticality: 'high' } }
  assert.equal(planRevalidation(value, configured, { settings: { checksCriticality: 'standard' } }).reason, 'team-policy')
  value.deliveryContract.policies = { checksScope: 'full' }
  assert.equal(planRevalidation(value, configured).mode, 'full')
  delete value.deliveryContract
  value.validationImpact.dependenciesComplete = false
  assert.equal(planRevalidation(value, configured).reason, 'impact-uncertain')
  value.validationImpact.dependenciesComplete = true
  value.checkHistory[0].repos.docs.expected = ['another-test']
  assert.equal(planRevalidation(value, configured).reason, 'unproven-unaffected-target')
})

test('I07: testes incompletos ficam sem verde e histórico mostra comandos que faltam com saída escapada', () => {
  const value = job([{ id: 'checks', auto: true, state: 'blocked', attempts: [{ id: 'partial' }], result: { outcome: 'rejected' } }])
  appendCheckExecution(value, execution('partial', 'rev2', { outcome: 'rejected', configured: { app: ['test', 'lint'] },
    repos: { app: testRow({ expected: ['test', 'lint'], complete: false, results: [{ command: 'test', passed: false, stopped: 'cancelled', code: null, tail: '<img src=x>', ms: 2 }] }) } }))
  const html = checksView(value)
  assert.match(html, /data-state="bad"/)
  assert.match(html, /Comandos não executados/)
  assert.match(checkHistoryView(value), /lint/)
  assert.doesNotMatch(html, /<img/)
  const report = JSON.parse(reportFor(value, 'json'))
  assert.equal(report.checkHistory[0].attemptId, 'partial')
  assert.equal(report.checkHistory[0].repos.app.results[0].stopped, 'cancelled')
})

test('I07: a Órbita distingue prévia de commits reais e relaciona recibos a critérios explicitamente', () => {
  const api = qa('api', 'rev2', [proof('api', 'passed', { files: ['src/reconnect.ts'] })])
  const value = job([api, qa('app')])
  value.publication = { revision: 'rev2', repos: [{ repo: 'api', commitPlan: [{ message: 'Reconnect', paths: ['src/reconnect.ts'], tree: 't', parents: ['p'] }] }] }
  assert.equal(commitEvidence(value)[0].state, 'planned')
  assert.match(criterionView(value, outcomeProjection(value)[0].id), /Prévia/)
  value.publication.repos[0].committed = { receipts: [{ message: 'Reconnect', paths: ['src/reconnect.ts'], sha: 'commit-sha', tree: 't', parents: ['p'] }] }
  assert.equal(outcomeProjection(value)[0].commits[0].sha, 'commit-sha')
  assert.match(evidenceView(value), /commit-sha/)
  assert.equal(JSON.parse(reportFor(value, 'json')).commits[0].state, 'committed')
})

test('I07: novas políticas preservam formato legado quando usam o padrão e rejeitam valores desconhecidos', () => {
  assert.equal(setting({}, 'checksScope'), 'impact')
  assert.deepEqual(compactSettings({ checksScope: 'impact', checksCriticality: 'standard', completionPolicy: 'merge', ticketSync: 'controlled', gitPreparation: 'automatic' }), {})
  for (const key of ['checksScope', 'checksCriticality', 'completionPolicy', 'ticketSync', 'gitPreparation']) assert.equal(optionalSettings[key].valid('invalid'), false)
})

// An in-memory SQLite database exercises the actual atomic persistence boundary.
import { randomUUID } from 'node:crypto'
import { Store } from '../plugin/store.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { createCheckRunner, saveChecks } from '../plugin/checks.mjs'

async function runnerFixture(t, patch = {}) {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = store.saveDomain(await newDomain({ name: 'I07', workspace: '/tmp', repos: ['api'] },
    { id: 'test-lead', name: 'Test', agent: 'claude' }), randomUUID())
  const value = { ...job(), id: randomUUID(), domainId: domain.id, domainRevision: domain.revision, version: 0, runId: 'run',
    request: { repos: ['api'], title: 'Reconnect', stage: 'entrega' }, revision: '', waves: [['checks']], checkRounds: 1,
    branchBindings: { api: { workspace: '/tmp' } }, nodes: [{ id: 'checks', label: 'Checks', profileId: 'orchestrator',
      type: 'freeze-revision', auto: true, state: 'ready', attempts: [], deps: [] }], ...patch }
  store.put(value)
  saveChecks(store, domain, { api: ['test', 'lint'] })
  const options = { interval: 3600000, capture: async () => ({ head: 'h', files: {} }),
    run: async (cwd, command) => ({ command, passed: true, code: 0, tail: 'ok', ms: 2 }),
    measure: async () => ({ api: { head: 'ab'.repeat(20), fingerprint: 'tree' } }) }
  return { store, value, options, fresh: () => store.job(domain.id, value.id) }
}

test('I07: runner persiste resumo e histórico juntos; duas instâncias não executam a mesma tentativa', async t => {
  const f = await runnerFixture(t)
  let started, release, calls = 0
  const observed = new Promise(resolve => { started = resolve })
  const gate = new Promise(resolve => { release = resolve })
  const run = async (cwd, command) => { calls++; started(); await gate; return { command, passed: true, code: 0, tail: 'ok', ms: 2 } }
  const first = createCheckRunner(() => f.store, { ...f.options, run })
  const second = createCheckRunner(() => f.store, { ...f.options, run })
  t.after(() => { first.dispose(); second.dispose() })
  const pending = first.tick()
  await observed
  await second.tick()
  assert.equal(calls, 1)
  assert.equal(f.fresh().nodes[0].attempts.length, 1)
  release()
  await pending
  const value = f.fresh()
  assert.equal(calls, 2)
  assert.equal(value.checkHistory.length, 1)
  assert.equal(value.checks.attemptId, value.checkHistory[0].attemptId)
  assert.equal(value.checkHistory[0].revision, value.revision)
  assert.equal(value.checkHistory[0].repos.api.results.length, 2)
  assert.equal(value.state, 'done')
})

test('I07: falha, correção e sucesso sobrevivem à releitura do banco sem duplicar o histórico', async t => {
  const f = await runnerFixture(t)
  let code = 1
  const runner = createCheckRunner(() => f.store, { ...f.options,
    run: async (cwd, command) => ({ command, passed: code === 0, code, ms: 2, tail: code ? 'Duplicado' : 'ok' }) })
  t.after(() => runner.dispose())
  await runner.tick()
  let value = f.fresh()
  assert.equal(value.checkHistory[0].outcome, 'rejected')
  assert.equal(value.checkHistory[0].repos.api.results.length, 1)
  value.nodes[0].state = 'ready'; value.state = 'running'; value.revision = 'corrected'; code = 0
  f.store.put(value)
  await runner.tick()
  value = f.fresh()
  assert.equal(value.checkHistory.length, 2)
  assert.deepEqual(value.checkHistory.map(row => row.outcome), ['rejected', 'passed'])
  assert.equal(value.checks.attemptId, value.checkHistory[1].attemptId)
  assert.equal(checkExecutionSummary(value).current, 1)
})

test('I07: a chegada tardia após recuperação conserva saída sem criar nova tentativa funcional', () => {
  const step = { id: 'checks', state: 'done', attempts: [{ id: 'old' }, { id: 'new' }], result: { outcome: 'passed' } }
  const value = job([step])
  appendCheckExecution(value, execution('new'))
  const current = structuredClone(value.checks)
  appendCheckExecution(value, execution('old', 'rev1', { outcome: 'cancelled', repos: {}, observation: 'interrupted' }))
  appendCheckExecution(value, execution('old', 'rev1', { outcome: 'superseded' }))
  appendCheckExecution(value, execution('old', 'rev1', { outcome: 'superseded' }))
  assert.equal(value.checkHistory.length, 3)
  assert.deepEqual(value.checks, current)
  assert.equal(new Set(value.checkHistory.map(row => row.attemptId)).size, 2)
  assert.equal(checkExecutionSummary(value).total, 2)
  assert.equal(value.checkHistory[2].repos.app.results[0].command, 'test')
})
