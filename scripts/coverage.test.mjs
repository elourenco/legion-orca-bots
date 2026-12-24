import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, rm, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Store } from '../plugin/store.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { claimStep, createExecution, finishStep, strategy, userAction } from '../plugin/executions.mjs'
import { reconcileEdits, applicationIntent } from '../plugin/revisions.mjs'

async function fixture(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'legion-coverage-home-')))
  t.after(() => rm(home, { recursive: true, force: true }))
  const store = new Store(join(home, '.orca', 'legion'))
  t.after(() => store.close())
  const domain = store.saveDomain(
    await newDomain(
      { name: 'Coverage', workspace: home, repos: ['api', 'app'] },
      { id: 'lead-test', name: 'Lead', agent: 'claude' }
    ),
    randomUUID()
  )
  const { id } = createExecution(store, {
    domainId: domain.id,
    domainRevision: domain.revision,
    source: 'panel',
    requestId: randomUUID(),
    demand: { title: 'Entrega integrada', stage: 'entrega', repos: ['api', 'app'] },
  })
  store.atomic(() => {
    const job = store.job(domain.id, id)
    job.start = {id:randomUUID()}
    job.runId = 'run-test'
    job.chatId = randomUUID()
    job.item = {number:1,uid:randomUUID()}
    store.put(job)
  })
  const get = () => store.job(domain.id, id)
  const complete = (nodeId, outcome = 'passed', override = {}) =>
    store.atomic(() => {
      const job = get(),
        node = job.nodes.find(n => n.id === nodeId)
      node.state = 'running'
      node.attempts.push({
        id: randomUUID(),
        repo: node.repo,
        revision: job.revision,
        state: 'running',
        ...override,
      })
      if (node.type === 'freeze-revision')
        job.repositoryRevisions = { api: { fingerprint: 'a' }, app: { fingerprint: 'b' } }
      finishStep(store, job, node, {
        attempt: node.attempts.at(-1).id,
        outcome,
        summary: 'Conferido',
        ...(node.outputs?.includes('plano') ? {documents:{spec:'Escopo',plan:'Plano'}} : {}),
        revision: job.revision,
        targets: { api: 'a'.repeat(40), app: 'b'.repeat(40) },
        ci: true,
        documentation: true,
      })
    })
  const progress = (stop = () => false) => {
    for (let turns = 0; turns < 200; turns++) {
      const job = get()
      if (stop(job) || job.state === 'done') return job
      const decision = job.decisions.find(d => d.state === 'open')
      if (decision) {
        userAction(store, {
          domainId: domain.id,
          jobId: id,
          version: job.version,
          requestId: randomUUID(),
          type: 'approve',
          source: 'panel',
          confirmed: true,
          stepId: decision.stepId,
          decisionId: decision.id,
          scope: decision.scope,
        })
        continue
      }
      const node = job.nodes.find(n => n.state === 'ready')
      assert.ok(node, 'execução deve progredir')
      complete(node.id)
    }
    throw new Error('execução não terminou')
  }
  return { home, store, domain, id, get, complete, progress }
}

test('E2E multi-repo exige implementações, integração global, QA e Reviewer de ambos', async t => {
  const f = await fixture(t),
    initial = f.get()
  assert.equal(initial.nodes.filter(n => n.outputs?.includes('plano')).length, 1)
  assert.equal(initial.nodes.filter(n => n.type === 'freeze-revision').length, 1)
  assert.equal(new Set(initial.waves.flat()).size, initial.nodes.length)
  assert.ok(initial.nodes.every(n => n.id.length <= 96))
  const final = f.progress()
  assert.equal(final.state, 'done')
  for (const repo of ['api', 'app'])
    for (const type of ['qa', 'review']) {
      const node = final.nodes.find(n => n.type === type && n.repo === repo)
      assert.equal(node.result.repo, repo)
      assert.equal(node.result.revision, final.revision)
      assert.equal(node.result.outcome, 'passed')
    }
  const freeze = final.nodes.find(n => n.type === 'freeze-revision')
  // Uma medição só, depois da implementação dos dois projetos.
  assert.equal(freeze.auto, true)
  for (const repo of ['api', 'app']) assert.ok(freeze.deps.some(id => final.nodes.some(n => n.id === id && n.originId === 'implementar' && n.repo === repo)))
  assert.equal(final.nodes.some(n => n.localFreeze), false)
})

test('relatório de api não pode completar etapa atribuída a app', async t => {
  const f = await fixture(t)
  const node = f.get().nodes.find(n => n.repo === 'app' && n.originId === 'implementar')
  assert.throws(() => f.complete(node.id, 'passed', { repo: 'api' }), /binding/)
  assert.equal(f.get().nodes.find(n => n.id === node.id).state, 'pending')
})

test('freeze e aceite final recusam cobertura incompleta mesmo com SHA e CI declarados', async t => {
  const f = await fixture(t)
  assert.throws(() => f.complete(f.get().nodes.find(n => n.type === 'freeze-revision').id), /changed/)
  f.progress(job => job.nodes.some(n => n.type === 'qa' && n.state === 'ready'))
  const job = f.get()
  for (const n of job.nodes.filter(n => ['qa', 'review'].includes(n.type) && n.repo === 'api')) f.complete(n.id)
  assert.throws(() => f.complete(f.get().nodes.find(n => n.type === 'verify').id), /changed/)
  const qaB = f.get().nodes.find(n => n.type === 'qa' && n.repo === 'app')
  f.complete(qaB.id)
  assert.throws(() => f.complete(f.get().nodes.find(n => n.type === 'verify').id), /changed/)
  assert.equal(f.progress().state, 'done')
})

test('rejeição em app corrige app e invalida todos pareceres da revisão global', async t => {
  const f = await fixture(t)
  f.progress(job => job.nodes.some(n => n.type === 'qa' && n.state === 'ready'))
  const reviewer = f.get().nodes.find(n => n.type === 'review' && n.repo === 'app')
  for (const node of f.get().nodes.filter(n => ['qa', 'review'].includes(n.type)))
    f.complete(node.id, node.id === reviewer.id ? 'rejected' : 'passed')
  const before = f.get()
  userAction(f.store, {
    domainId: f.domain.id,
    jobId: f.id,
    version: before.version,
    requestId: randomUUID(),
    type: 'retry',
    stepId: reviewer.id,
    confirmed: true,
    source: 'panel',
  })
  const after = f.get()
  assert.equal(after.revision, '')
  assert.equal(after.nodes.find(n => n.originId === 'implementar' && n.repo === 'api').state, 'done')
  assert.equal(after.nodes.find(n => n.originId === 'implementar' && n.repo === 'app').state, 'ready')
  assert.ok(after.nodes.filter(n => ['qa', 'review'].includes(n.type)).every(n => !n.result))
  assert.equal(f.progress().state, 'done')
})

test('receipt privado e hashes recuperam crash após publicação antes de applyFinished', async t => {
  const f = await fixture(t),
    workspace = join(f.home, 'api'),
    backup = join(f.home, 'recovery')
  await mkdir(workspace)
  await mkdir(backup, { mode: 0o700 })
  await writeFile(join(workspace, 'code.txt'), 'new')
  const application = applicationIntent(
    workspace,
    [{ path: 'code.txt', beforeHash: null, content: 'new' }],
    { write: true, paths: ['.'] },
    'scope'
  )
  await writeFile(
    join(backup, 'intent.json'),
    JSON.stringify({ version: 1, workspace, files: application.files }),
    { mode: 0o600 }
  )
  let stepId
  f.store.atomic(() => {
    const job = f.get(),
      node = job.nodes.find(n => n.originId === 'implementar')
    stepId = node.id
    node.state = 'running'
    node.attempts.push({ id: 'attempt', repo: node.repo, applying: true, application, recoveryDir: backup })
    f.store.put(job)
  })
  const recover = () => reconcileEdits(f.store, f.domain.id, f.id, { stepId, version: f.get().version })
  assert.equal((await recover()).recoverable, false)
  await writeFile(join(backup, 'receipt.json'), JSON.stringify({ ok: true, files: [] }), { mode: 0o600 })
  assert.equal((await recover()).recoverable, false)
  await writeFile(join(backup, 'receipt.json'), JSON.stringify({ ok: true, files: application.files }), {
    mode: 0o600,
  })
  const result = await recover()
  assert.equal(result.state, 'applied')
  assert.equal(result.recoverable, true)
  assert.equal(
    f
      .get()
      .nodes.find(n => n.id === stepId)
      .attempts.at(-1).applying,
    false
  )
})

const step = (job, origin, repo) => job.nodes.find(n => n.originId === origin && n.repo === repo)
const claim = (f, origin, repo, workspace = '/w/' + repo) => {
  const job = f.get()
  return claimStep(f.store, f.domain.id, f.id, step(job, origin, repo).id, [workspace], job.version)
}

test('projetos diferentes são implementados ao mesmo tempo, com uma escrita por projeto', async t => {
  const f = await fixture(t)
  const ready = f.progress(job => step(job, 'implementar', 'api').state === 'ready')
  assert.equal(step(ready, 'implementar', 'app').state, 'ready')
  assert.ok(ready.waves.some(wave => ['api', 'app'].every(repo => wave.includes(step(ready, 'implementar', repo).id))))
  claim(f, 'implementar', 'api')
  // O mesmo checkout, ou um dentro do outro, continua com um escritor só.
  assert.throws(() => claim(f, 'implementar', 'app', '/w/api'), /busySessions/)
  assert.throws(() => claim(f, 'implementar', 'app', '/w/api/app'), /busySessions/)
  claim(f, 'implementar', 'app')
  const active = f.get()
  assert.deepEqual(['api', 'app'].map(repo => step(active, 'implementar', repo).state), ['starting', 'starting'])
  // A integração só começa depois dos dois.
  assert.equal(active.nodes.find(n => n.globalFreeze).state, 'pending')
})

test('a integração global e um escritor de projeto nunca dividem o tempo', async t => {
  const f = await fixture(t)
  const job = f.get()
  const global = job.nodes.find(n => n.globalFreeze)
  assert.deepEqual(global.writes, ['workspace'])
  assert.deepEqual(step(job, 'implementar', 'api').writes, ['workspace:api'])
  assert.deepEqual(job.waves.find(wave => wave.includes(global.id)), [global.id])
})

test('sequence faz um projeto esperar o outro e não prende os demais', async t => {
  const f = await fixture(t)
  const domain = { ...f.store.domain(f.domain.id), repos: ['api', 'app', 'site'] }
  const demand = { title: 'Contrato novo', stage: 'entrega', repos: ['app', 'api', 'site'] }
  const plan = strategy(domain, { ...demand, sequence: ['api', 'app'] })
  assert.ok(step(plan, 'implementar', 'app').deps.includes(step(plan, 'implementar', 'api').id))
  assert.deepEqual(step(plan, 'implementar', 'site').deps, step(plan, 'implementar', 'api').deps)
  const wave = plan.waves.find(ids => ids.includes(step(plan, 'implementar', 'api').id))
  assert.ok(wave.includes(step(plan, 'implementar', 'site').id) && !wave.includes(step(plan, 'implementar', 'app').id))
  assert.equal(strategy(domain, demand).request.sequence, undefined)
  for (const sequence of [['api'], ['api', 'api'], ['api', 'fora'], 'api'])
    assert.throws(() => strategy(domain, { ...demand, sequence }), /setup/)
})
