import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { newDomain } from '../plugin/domains.mjs'
import { approvedDocuments, claimStep, createExecution, legacyApproval, strategy, userAction } from '../plugin/executions.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { Store } from '../plugin/store.mjs'

const requestId = () => randomUUID()
const step = (job, id) => job.nodes.find(node => node.id === id)
const demand = extra => ({ title: 'Integrar processamento', stage: 'entrega', repos: ['repo'], ...extra })

async function makeDomain(store, key = '1', patch) {
  const profile = { id: 'lead-' + key, name: 'Orchestrator ' + key, agent: 'claude' }
  const domain = await newDomain({ name: 'Legion ' + key, workspace: '/tmp/legion-test', repos: ['repo'] }, profile)
  patch?.(domain)
  return store.saveDomain(domain, requestId())
}

function setup(store, domain, input) {
  const { id } = createExecution(store, {
    domainId: domain.id, domainRevision: domain.revision, source: 'panel', requestId: requestId(),
    demand: input,
  })
  return inJob(store, domain.id, id, job => { job.start = {id:randomUUID()}; job.runId = 'run-' + id; job.chatId = randomUUID(); job.item = {number:1,uid:randomUUID()} })
}

function decide(store, domain, job, override = {}) {
  const decision = job.decisions.at(-1)
  const action = {
    domainId: domain.id, jobId: job.id, version: job.version, stepId: decision.stepId,
    decisionId: decision.id, scope: decision.scope, confirmed: true,
    source: 'panel', type: 'approve', requestId: requestId(), ...override,
  }
  return { action, reply: userAction(store, action) }
}

function approveSimple(store, domain, input = demand({ local: true })) {
  const start = setup(store, domain, input)
  leadReport(store, domain.id, start.id, {
    version: start.version, stepId: 'plano', documents:{spec:'Escopo', plan:'Plano'}, outcome: 'passed', summary: 'Plano revisado',
    requestId: requestId(),
  })
  const job = store.job(domain.id, start.id)
  decide(store, domain, job)
  return store.job(domain.id, start.id)
}

test('classificação escolhe consulta e investigação em leitura e rejeita rascunhos ou nível insuficiente', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = await makeDomain(store)
  const query = strategy(domain, demand({ stage: 'consulta' }))
  assert.deepEqual(query.nodes.map(node => node.id), ['inicio', 'responder', 'fim'])
  assert.ok(query.nodes.every(node => node.access !== 'write'))
  const research = strategy(domain, demand({ gap: true }))
  assert.equal(research.reclassify, true)
  assert.equal(step(research, 'esclarecer').profileId, 'researcher')
  assert.throws(() => strategy(domain, demand({ critical: true, routeId: 'media' })), /route/)
  const draft = { ...domain.routes[2], id: 'nova', version: 0 }
  domain.routes.push(draft)
  assert.throws(() => strategy(domain, demand({ routeId: draft.id })), /route/)
})

test('perfil fora da equipe não derruba o pedido: outra pessoa da rota assume e o aviso registra a troca', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const absent = ['researcher', 'product-designer', 'technical-writer']
  const domain = await makeDomain(store, '1', next => {
    for (const profile of next.profiles) if (absent.includes(profile.id)) profile.enabled = false
  })
  const plan = strategy(domain, demand({ local: true, ux: true, docs: true, designReview: true, gap: true }))
  assert.equal(plan.reclassify, false)
  // O risco continua o do pedido: a decisão de experiência ainda pede o plano do Planner.
  assert.equal(plan.level, 2)
  assert.equal(step(plan, 'plano').profileId, 'planner')
  assert.ok(!plan.nodes.some(node => absent.includes(node.profileId)))
  assert.deepEqual([plan.request.ux, plan.request.docs, plan.request.designReview, plan.request.gap], [false, false, false, false])
  for (const text of [/A investigação fica com quem planeja/, /A proposta de experiência fica com quem planeja/,
    /A documentação fica com quem implementa/, /Não haverá parecer visual/]) {
    assert.match(plan.warnings.join('\n'), text)
    assert.match(plan.request.criteria, text)
  }
  const query = strategy(domain, demand({ stage: 'consulta', gap: true }))
  assert.deepEqual(query.nodes.map(node => node.id), ['inicio', 'responder', 'fim'])
  // Com a equipe completa, nada muda.
  const full = strategy(await makeDomain(store, '2'), demand({ docs: true, designReview: true }))
  assert.ok(['documentar', 'revisar-design'].every(id => step(full, id)))
  assert.ok(!full.warnings.some(text => /fora da equipe/.test(text)))
})

test('escrita aguarda aprovação da pessoa no painel, vinculada à versão e idempotente', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = await makeDomain(store)
  const start = setup(store, domain, demand({ local: true }))
  assert.equal(step(start, 'plano').state, 'ready')
  assert.equal(step(start, 'implementar').state, 'pending')
  assert.throws(() => claimStep(store, domain.id, start.id, 'implementar', ['/tmp/wt'], start.version), /conflict/)
  leadReport(store, domain.id, start.id, {
    version: start.version, stepId: 'plano', documents:{spec:'Escopo', plan:'Plano'}, outcome: 'passed', summary: 'Plano pronto',
    requestId: requestId(),
  })
  const job = store.job(domain.id, start.id)
  assert.equal(job.state, 'decision')
  assert.throws(() => decide(store, domain, job, { source: 'chat' }), /permission/)
  assert.throws(() => decide(store, domain, job, { confirmed: false }), /conflict/)
  assert.throws(() => decide(store, domain, job, { scope: 'outro-escopo' }), /conflict/)
  assert.throws(() => decide(store, domain, job, { version: start.version }), /conflict/)
  const { action, reply } = decide(store, domain, job)
  assert.deepEqual(userAction(store, action), reply)
  assert.throws(() => userAction(store, { ...action, note: 'conteúdo diferente' }), /conflict/)
  const accepted = store.job(domain.id, start.id)
  assert.equal(accepted.approval, job.decisions.at(-1).scope)
  assert.equal(step(accepted, 'implementar').state, 'ready')
  assert.equal(accepted.decisions.filter(item => item.state === 'approved').length, 1)
})

test('entrega anterior aos documentos versionados ainda aprova e libera a escrita', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = await makeDomain(store)
  const start = setup(store, domain, demand({ local: true }))
  leadReport(store, domain.id, start.id, {
    version: start.version, stepId: 'plano', outcome: 'passed', summary: 'Plano legado', requestId: requestId(),
  })
  const job = store.job(domain.id, start.id)
  assert.equal(legacyApproval(job), true)
  assert.equal(job.decisions.at(-1).documentRevision, undefined)
  decide(store, domain, job)
  const approved = store.job(domain.id, start.id)
  assert.equal(approved.approval, job.decisions.at(-1).scope)
  assert.equal(approvedDocuments(store, approved), undefined)
  const claimed = claimStep(store, domain.id, start.id, 'implementar', ['/tmp/wt'], approved.version)
  assert.equal(claimed.step.state, 'starting')
})

test('reservas persistem após reinício e duas sessões disputam o mesmo worktree sem duplicar claims', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'legion-exec-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  let a = new Store(directory)
  const b = new Store(directory)
  t.after(() => { a?.close(); b.close() })
  const domain = await makeDomain(a)
  const job1 = approveSimple(a, domain)
  const job2 = approveSimple(b, domain)
  const reserved = claimStep(a, domain.id, job1.id, 'implementar', ['/tmp/wt'], job1.version)
  assert.equal(reserved.step.state, 'starting')
  a.close()
  a = null
  assert.throws(() => claimStep(b, domain.id, job1.id, 'implementar', ['/tmp/wt'], job1.version), /conflict/)
  assert.throws(() => claimStep(b, domain.id, job2.id, 'implementar', ['/tmp/wt'], job2.version), /busy/)
  assert.equal(step(b.job(domain.id, job2.id), 'implementar').attempts.length, 0)
  a = new Store(directory)
  assert.deepEqual(step(a.job(domain.id, job1.id), 'implementar').attempts.map(item => item.id), [reserved.task.id])
  assert.equal(a.integrity(), true)
})

test('versões de domínio são imutáveis e não permitem outra sessão alterar contexto fixado', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'legion-domain-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const a = new Store(directory)
  const b = new Store(directory)
  t.after(() => { a.close(); b.close() })
  const first = await makeDomain(a)
  const other = await makeDomain(b, '2')
  const checked = b.domain(first.id)
  const job = approveSimple(a, first)
  assert.throws(() => a.job(other.id, job.id), /context/)
  assert.throws(() => a.saveDomain({ ...other, botId: first.botId }, requestId()), /binding/)
  const next = structuredClone(first)
  next.settings.network = true
  const current = a.saveDomain(next, requestId())
  assert.equal(current.revision, first.revision + 1)
  assert.equal(a.domain(first.id, job.domainRevision).settings.network, false)
  assert.throws(() => b.saveDomain({ ...checked, name: 'Edição atrasada' }, requestId()), /conflict/)
  assert.throws(() => claimStep(b, first.id, job.id, 'implementar', ['/tmp/wt'], job.version), /revoked/)
  assert.deepEqual(b.history(first.id).map(item => item.revision), [current.revision, first.revision])
})

test('recursos lógicos respeitam leitura e escrita entre execuções e domínios sem bloquear leituras independentes', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const configure = (domain, access) => {
    const route = domain.routes.find(item => item.id === 'complexa')
    step(route, 'implementar').writes = access === 'writer' ? ['db'] : ['workspace']
    step(route, 'planejar-qa').reads = ['db:aceite']
  }
  const writer = await makeDomain(store, '1', domain => configure(domain, 'writer'))
  const reader = await makeDomain(store, '2', domain => configure(domain, 'reader'))
  const launched = domain => {
    const prepared = setup(store, domain, demand({ integration: true }))
    const result = inJob(store, domain.id, prepared.id, job => {
      // Fixture de plano já conferido, sem chamar um provedor.
      step(job, 'plano').profileId = 'orchestrator'
    })
    leadReport(store, domain.id, result.id, {
      version: result.version, stepId: 'plano', documents:{spec:'Escopo', plan:'Plano'}, outcome: 'passed', summary: 'Plano revisado', requestId: requestId(),
    })
    decide(store, domain, store.job(domain.id, result.id))
    return store.job(domain.id, result.id)
  }
  const a = launched(writer)
  const b = launched(reader)
  assert.deepEqual(a.conflicts[0].resources, ['db'])
  const lock = claimStep(store, writer.id, a.id, 'implementar', ['/tmp/writer'], a.version)
  assert.throws(() => claimStep(store, reader.id, b.id, 'planejar-qa', ['/tmp/reader'], b.version), /busy/)
  assert.equal(step(store.job(reader.id, b.id), 'planejar-qa').state, 'ready')
  store.release(lock.task.id)
  const one = store.job(writer.id, a.id)
  const read1 = claimStep(store, writer.id, a.id, 'planejar-qa', ['/tmp/writer'], one.version)
  const read2 = claimStep(store, reader.id, b.id, 'planejar-qa', ['/tmp/reader'], b.version)
  assert.equal(read1.step.state, 'starting')
  assert.equal(read2.step.state, 'starting')
})
