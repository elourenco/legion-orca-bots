import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { test } from 'node:test'
import { newDomain, updateDomain, validSettings } from '../plugin/domains.mjs'
import { advance, claimStep, createExecution, finishStep, strategy } from '../plugin/executions.mjs'
import { inJob } from '../plugin/runtime.mjs'
import { Store } from '../plugin/store.mjs'

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'legion-capacity-'))
  const store = new Store(folder)
  t.after(async () => {
    store.close()
    await rm(folder, { recursive: true, force: true })
  })
  return { folder, store }
}

async function team(store, name, settings = {}) {
  return store.saveDomain(await newDomain(
    { name, workspace: '/tmp/legion-capacity', repos: ['repo'], settings },
    { id: name, name, agent: 'claude' }
  ), randomUUID())
}

const demand = extra => ({ title: 'Integrar', stage: 'entrega', repos: ['repo'], integration: true, ...extra })

function ready(store, domain, extra, stepId = 'plano') {
  const { id } = createExecution(store, {
    domainId: domain.id, domainRevision: domain.revision, requestId: randomUUID(), demand: demand(extra),
  })
  const job = inJob(store, domain.id, id, row => {
    row.runId = 'run-' + id
    advance(row)
  })
  return { domainId: domain.id, jobId: id, stepId, workspaces: ['/tmp/legion-capacity/' + id], version: job.version }
}

const claim = (store, input) =>
  claimStep(store, input.domainId, input.jobId, input.stepId, input.workspaces, input.version)

const workerScript = `
  const { workerData, parentPort } = require('node:worker_threads')
  Promise.all([import(workerData.storeModule), import(workerData.executionModule)]).then(([{ Store }, { claimStep }]) => {
    const store = new Store(workerData.folder)
    const gate = new Int32Array(workerData.gate)
    parentPort.postMessage({ ready: true })
    Atomics.wait(gate, 0, 0, 10000)
    const result = workerData.candidates.map(input => {
      const { domainId, jobId, stepId, workspaces, version } = input
      try {
        return { ...input, attempt: claimStep(store, domainId, jobId, stepId, workspaces, version).task.id }
      } catch (error) {
        return { ...input, error: error.message }
      }
    })
    parentPort.postMessage({ result })
    Atomics.wait(gate, 0, 1, 10000)
    store.close()
  })
`

async function compete(folder, candidates) {
  const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  const pair = [0, 1].map(index => {
    const worker = new Worker(workerScript, { eval: true, workerData: {
      folder,
      gate: gate.buffer,
      candidates: candidates.filter((_, position) => position % 2 === index),
      storeModule: new URL('../plugin/store.mjs', import.meta.url).href,
      executionModule: new URL('../plugin/executions.mjs', import.meta.url).href,
    } })
    const ready = new Promise((resolve, reject) => {
      worker.once('error', reject)
      worker.once('message', message => resolve(message.ready))
    })
    const result = new Promise((resolve, reject) => {
      worker.once('error', reject)
      worker.once('exit', code => reject(new Error('Worker saiu antes de confirmar as reservas: ' + code)))
      worker.on('message', message => {
        if (message.result) resolve(message.result)
      })
    })
    return { worker, ready, result }
  })
  try {
    const start = Promise.all(pair.map(entry => entry.ready)).then(() => {
      Atomics.store(gate, 0, 1)
      Atomics.notify(gate, 0)
    })
    const [, results] = await Promise.all([start, Promise.all(pair.map(entry => entry.result))])
    return results.flat()
  } finally {
    // Encerra os escritores depois do commit, sem passar por Store.close().
    await Promise.all(pair.map(entry => entry.worker.terminate()))
  }
}

function settle(store, entry) {
  store.atomic(() => {
    const job = store.job(entry.domainId, entry.jobId)
    finishStep(store, job, job.nodes.find(step => step.id === entry.stepId),
      { attempt: entry.attempt, outcome: 'failed', summary: 'Falha confirmada na sessão de teste' })
  })
}

test('validação preserva os limites de nível e o planejador usa o menor teto aplicável', async t => {
  const { store } = await fixture(t)
  const domain = await team(store, 'Atlas')
  for (const parallel of [1, 3, 4, 10]) {
    assert.equal(validSettings({ ...domain.settings, parallel }), true)
  }
  for (const parallel of [0, 11, 3.5, '4']) {
    assert.equal(validSettings({ ...domain.settings, parallel }), false)
    assert.throws(() => store.saveDomain({ ...domain, settings: { ...domain.settings, parallel } }, randomUUID()), /setup/)
  }
  assert.deepEqual(domain.settings.limits, [1, 2, 2, 3, 3])
  assert.equal(validSettings({ ...domain.settings, limits: [1, 2, 2, 3, 4] }), false)

  const ample = updateDomain(domain, { settings: { ...domain.settings, parallel: 10 } })
  const stages = [
    [{ stage: 'consulta' }, 1], [{ integration: false, local: true }, 2], [{ integration: false }, 2],
    [{}, 3], [{ critical: true }, 3], [{ critical: true, gap: true }, 1],
  ]
  for (const [input, expected] of stages) {
    const plan = strategy(ample, demand(input), 16)
    assert.equal(plan.limit, expected)
    assert.ok(plan.waves.every(wave => wave.length <= expected))
    assert.deepEqual(plan.limitFactors, ['level', 'route'])
  }
  const hostLimited = strategy(ample, demand({ docs: true }), 1)
  assert.equal(hostLimited.limit, 1)
  assert.deepEqual(hostLimited.limitFactors, ['host'])
  assert.ok(!hostLimited.nodes.some(step => step.id === 'planejar-qa'))
  assert.ok(hostLimited.nodes.some(step => step.id === 'aceite'))
  const route = ample.routes.find(item => item.id === 'complexa')
  route.maxParallel = 2
  const routeLimited = strategy(ample, demand({ docs: true }), 16)
  assert.deepEqual(routeLimited.limitFactors, ['route'])
  assert.ok(routeLimited.nodes.some(step => step.id === 'planejar-qa'))
  assert.ok(!routeLimited.nodes.some(step => step.id === 'ler-docs'))
})

test('dois escritores reservam até dez entregas por equipe, compartilham o host e preservam reservas após queda', { timeout: 15000 }, async t => {
  const { folder, store } = await fixture(t)
  const atlas = await team(store, 'Atlas', { parallel: 10 })
  const north = await team(store, 'Norte', { parallel: 10 })
  store.setFlag('hostLimit', 16)
  const atlasCandidates = Array.from({ length: 11 }, () => ready(store, atlas))
  const reserved = await compete(folder, atlasCandidates)
  const winners = reserved.filter(entry => entry.attempt)
  assert.equal(winners.length, 10)
  assert.equal(new Set(winners.map(entry => entry.jobId)).size, 10)
  const [waiting] = reserved.filter(entry => !entry.attempt)
  assert.equal(waiting.error, 'busySessions')
  assert.equal(store.job(atlas.id, waiting.jobId).nodes.find(step => step.id === waiting.stepId).attempts.length, 0)
  assert.equal(store.sessionUsage().byTeam.get(atlas.id), 10)

  const northCandidates = Array.from({ length: 7 }, () => ready(store, north))
  const northResult = await compete(folder, northCandidates)
  assert.equal(northResult.filter(entry => entry.attempt).length, 6)
  assert.deepEqual(northResult.filter(entry => !entry.attempt).map(entry => entry.error), ['busySessions'])
  assert.equal(store.sessionUsage().used, 16)

  const lower = updateDomain(atlas, { settings: { ...atlas.settings, parallel: 3 } })
  store.saveDomain(lower, randomUUID())
  store.setFlag('hostLimit', 9)
  const reopened = new Store(folder)
  t.after(() => reopened.close())
  assert.equal(reopened.sessionUsage().used, 16)
  for (const entry of winners) {
    const node = reopened.job(atlas.id, entry.jobId).nodes.find(step => step.id === entry.stepId)
    assert.equal(node.state, 'starting')
    assert.equal(node.attempts[0].id, entry.attempt)
  }
  for (const entry of winners.slice(0, 7)) settle(reopened, entry)
  assert.equal(reopened.sessionUsage().used, 9)
  const [northWaiting] = northResult.filter(entry => entry.error)
  assert.throws(() => claim(reopened, northWaiting), /busySessions/)
  store.setFlag('hostLimit', 16)
  assert.throws(() => claim(reopened, waiting), /busySessions/)
  settle(reopened, winners[7])
  assert.equal(claim(reopened, waiting).step.state, 'starting')
  assert.equal(reopened.integrity(), true)
})

test('mesma entrega e lock de recurso bloqueiam novas reservas e falha na gravação reverte a vaga', { timeout: 15000 }, async t => {
  const { folder, store } = await fixture(t)
  store.setFlag('hostLimit', 16)
  const atlas = await team(store, 'Atlas', { parallel: 10, limits: [1, 2, 2, 1, 3] })
  const plan = ready(store, atlas, { ux: true }, 'viabilidade')
  const proposal = { ...plan, stepId: 'proposta-ux' }
  const first = claim(store, plan)
  assert.throws(() => claim(store, { ...proposal, version: first.job.version }), /busySessions/)
  settle(store, { ...plan, attempt: first.task.id })

  const west = await team(store, 'Oeste', { parallel: 10, resources: ['db'] })
  const east = await team(store, 'Leste', { parallel: 10, resources: ['db'] })
  const lockResults = await compete(folder, [ready(store, west), ready(store, east)])
  assert.equal(lockResults.filter(entry => entry.attempt).length, 1)
  assert.deepEqual(lockResults.filter(entry => entry.error).map(entry => entry.error), ['busySessions'])
  const [lock] = lockResults.filter(entry => entry.attempt)
  settle(store, lock)
  const [pending] = lockResults.filter(entry => entry.error)
  store.db.exec("CREATE TRIGGER fixture_fail_claim BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT,'fixture'); END")
  assert.throws(() => claim(store, pending), /fixture/)
  assert.equal(store.sessionUsage().used, 0)
  assert.equal(store.job(pending.domainId, pending.jobId).version, pending.version)
  store.db.exec('DROP TRIGGER fixture_fail_claim')
  assert.equal(claim(store, pending).step.state, 'starting')
})
