import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../plugin/store.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { createCheckRunner, saveChecks } from '../plugin/checks.mjs'
import { captureRevision } from '../plugin/revisions.mjs'

async function fixture(t, policies = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-real-impact-')))
  const store = new Store(':memory:')
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }) })
  const repos = ['api', 'app', 'docs'], workspaces = {}
  for (const repo of repos) {
    const path = workspaces[repo] = join(root, repo)
    await mkdir(path)
    const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', path, ...args], { stdio: 'pipe' })
    git('init', '-q')
    await writeFile(join(path, 'source.txt'), 'initial\n')
    git('add', '.')
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Initial')
  }
  const domain = store.saveDomain(await newDomain({ name: 'Impact integration', workspace: root, repos },
    { id: 'impact-fixture', name: 'Lead', agent: 'claude' }), randomUUID())
  const job = { id: randomUUID(), domainId: domain.id, domainRevision: domain.revision, version: 0, runId: 'run',
    state: 'running', events: [], decisions: [], artifacts: [], createdAt: 1, updatedAt: 2,
    contract: { requirements: [], questions: [] }, request: { repos, title: 'Update API', stage: 'entrega' }, revision: '', waves: [['checks']], checkRounds: 1,
    deliveryContract: { policies: { dependenciesComplete: true, projectDependencies: { app: ['api'] }, ...policies } },
    branchBindings: Object.fromEntries(repos.map(repo => [repo, { workspace: workspaces[repo] }])),
    nodes: [{ id: 'checks', label: 'Checks', type: 'freeze-revision', profileId: 'orchestrator', auto: true, state: 'ready', attempts: [], deps: [] }] }
  store.put(job)
  saveChecks(store, domain, Object.fromEntries(repos.map(repo => [repo, ['test']])))
  const calls = []
  const snapshots = async () => Object.fromEntries(await Promise.all(repos.map(async repo => [repo, await captureRevision(workspaces[repo])])))
  let mutateDuringRun = false
  const runner = createCheckRunner(() => store, { interval: 3600000, measure: snapshots,
    capture: async () => ({ head: 'fixture', files: {} }),
    run: async (workspace, command) => {
      calls.push(workspace.slice(workspace.lastIndexOf('/') + 1))
      if (mutateDuringRun) { mutateDuringRun = false; await writeFile(join(workspaces.docs, 'source.txt'), 'concurrent edit\n') }
      return { command, passed: true, code: 0, ms: 1, tail: 'ok' }
    } })
  t.after(() => runner.dispose())
  const fresh = () => store.job(domain.id, job.id)
  await runner.tick()
  assert.equal(fresh().checkHistory[0].outcome, 'passed')
  assert.equal(calls.length, 3)
  calls.length = 0
  const correct = async patch => {
    await writeFile(join(workspaces.api, 'source.txt'), 'changed API\n')
    const live = fresh()
    live.nodes[0].state = 'ready'; delete live.nodes[0].result
    live.state = 'running'; live.revision = ''; delete live.repositoryRevisions
    patch?.(live)
    store.put(live)
  }
  return { store, domain, runner, calls, fresh, correct, workspaces, concurrent: () => { mutateDuringRun = true } }
}

test('real runner derives impact from measured repositories after correction and reuses only proven unrelated checks', async t => {
  const f = await fixture(t)
  await f.correct()
  await f.runner.tick()
  const live = f.fresh(), execution = live.checkHistory.at(-1)
  assert.deepEqual(f.calls.sort(), ['api', 'app'])
  assert.equal(execution.outcome, 'passed')
  assert.equal(execution.validation.mode, 'impact')
  assert.deepEqual(execution.validation.reused, ['docs'])
  assert.equal(live.validationImpact.revision, live.revision)
  assert.equal(live.validationImpact.changed[0].repo, 'api')
  assert.equal(live.validationImpact.changed[0].files, undefined)
  assert.match(live.validationImpact.changed[0].snapshot.before, /^[0-9a-f]{64}$/)
  assert.equal(execution.repos.docs.reusedFrom, live.checkHistory[0].attemptId)
  assert.equal(live.nodes[0].attempts.at(-1).validation.mode, 'impact')
})

for (const [name, policies, patch] of [
  ['unattested dependency map', { dependenciesComplete: false }],
  ['high criticality', { checksCriticality: 'high' }],
  ['missing previous target', {}, job => { delete job.checkHistory[0].repositoryRevisions.docs }],
  ['dependency outside delivery targets', { projectDependencies: { app: ['external'] } }],
  ['previous required command failed', {}, job => { job.checkHistory[0].repos.docs.complete = false }],
]) test('real runner conservatively revalidates all for ' + name, async t => {
  const f = await fixture(t, policies)
  await f.correct(patch)
  await f.runner.tick()
  assert.deepEqual(f.calls.sort(), ['api', 'app', 'docs'])
  assert.equal(f.fresh().checkHistory.at(-1).validation.mode, 'full')
})

test('concurrent change to a reused target prevents a green result', async t => {
  const f = await fixture(t)
  await f.correct()
  f.concurrent()
  await f.runner.tick()
  const execution = f.fresh().checkHistory.at(-1)
  assert.equal(execution.validation.mode, 'impact')
  assert.equal(execution.outcome, 'failed')
})

test('a target without commands remains in the impact proof and concurrent drift invalidates the narrowed run', async t => {
  const f = await fixture(t)
  saveChecks(f.store, f.domain, { api: ['test'], app: ['test'] })
  await f.correct()
  f.concurrent()
  await f.runner.tick()
  const execution = f.fresh().checkHistory.at(-1)
  assert.equal(execution.validation.mode, 'impact')
  assert.deepEqual(execution.validation.reused, [])
  assert.deepEqual(execution.validation.impact.targets, ['api', 'app', 'docs'])
  assert.equal(execution.outcome, 'failed')
})
