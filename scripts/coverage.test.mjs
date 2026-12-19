import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, rm, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Store } from '../plugin/store.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { createExecution, finishStep, userAction } from '../plugin/executions.mjs'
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
  assert.equal(freeze.deps.length, 2)
  assert.ok(freeze.deps.every(id => final.nodes.find(n => n.id === id).localFreeze))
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
