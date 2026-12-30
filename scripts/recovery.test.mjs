import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startBinding, startRecoveryEvidence, workerStartArgs } from '../plugin/worker-start-recovery.mjs'
import { Store } from '../plugin/store.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { createExecution, claimStep, userAction, finishStep, latest } from '../plugin/executions.mjs'
import { inJob, observeWorker } from '../plugin/runtime.mjs'
import { recoverAttempt, stopAttempt } from '../plugin/recovery.mjs'

async function fixture(t, folder = ':memory:') {
  const store = new Store(folder)
  t.after(() => store.close())
  const base = await newDomain(
    { name: 'Piloto', workspace: '/tmp/fixture', repos: ['app'] },
    { id: 'lead', name: 'Teste', agent: 'claude' }
  )
  base.profiles.find(p => p.id === 'researcher').alternativas = [
    { agente: 'codex', modelo: 'alternativo', esforco: 'medium' },
  ]
  const domain = store.saveDomain(base, randomUUID())
  const { id } = createExecution(store, {
    domainId: domain.id,
    domainRevision: 1,
    requestId: randomUUID(),
    demand: { title: 'Pesquisa', stage: 'consulta', gap: true, repos: ['app'] },
  })
  const get = () => store.job(domain.id, id)
  const mutate = fn =>
    inJob(store, domain.id, id, job =>
      fn(
        job,
        job.nodes.find(n => n.id === 'esclarecer')
      )
    )
  const select = () => claimStep(store, domain.id, id, 'esclarecer', ['/tmp/test'], get().version)
  const action = (type, args = {}) =>
    userAction(store, {
      domainId: domain.id,
      jobId: id,
      version: get().version,
      source: 'panel',
      confirmed: true,
      requestId: randomUUID(),
      type,
      stepId: 'esclarecer',
      ...args,
    })
  mutate(job => {
    job.runId = 'run-a'
    job.state = 'running'
  })
  const { task } = select()
  return { store, get, select, task, mutate, action }
}

test('queda antes do vínculo permite revogar a preparação sem lançar outro agente', async t => {
  const f = await fixture(t)
  f.mutate((job, node) => {
    job.state = node.state = 'unknown'
    Object.assign(latest(node), { phase: 'terminal', contextDir: 'fixture', native: true, taskId: 'task-a' })
  })
  f.action('cancel')
  const events = []
  const lifecycle = {
    cleanupWorker: async () => {
      events.push('closed')
    },
  }
  const call = async args => {
    events.push(args[1])
    if (args[1] === 'task-list')
      return {
        runId: 'run-a',
        tasks: [
          { id: 'task-a', status: 'ready', spec: 'Legion ' + f.task.id + ' · Researcher: esclarecer lacuna' },
        ],
      }
    assert.equal(args[1], 'task-update')
    return {}
  }
  const cancelled = await recoverAttempt(
    f.store,
    f.get(),
    { stepId: 'esclarecer', version: f.get().version },
    call,
    lifecycle
  )
  assert.equal(cancelled.state, 'cancelled')
  assert.deepEqual(events, ['task-list', 'task-update', 'closed'])
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM claims').get().n, 0)
})

test('parada incerta reconcilia o mesmo recibo e não libera a reserva na aceitação', async t => {
  const f = await fixture(t)
  f.mutate((_, node) => {
    node.state = 'running'
    latest(node).dispatchId = 'ctx_test'
  })
  f.action('stop')
  const log = []
  async function call(args) {
    log.push(args)
    if (log.length === 1) throw Object.assign(Error('unknown'), { requestId: 'receipt-a' })
    if (args[1] === 'request-show') return { state: 'completed', requestId: 'receipt-a' }
    assert.deepEqual(args.slice(-2), ['--retry-request', 'receipt-a'])
    return { state: 'stopped', dispatchId: 'ctx_test' }
  }
  const stop = () => {
    const job = f.get(),
      step = job.nodes.find(n => n.id === 'esclarecer')
    return stopAttempt({
      job,
      step,
      task: latest(step),
      dispatch: 'ctx_test',
      call,
      input: { version: job.version },
      update: fn => f.mutate((j, n) => fn(j, n, latest(n))),
    })
  }
  await assert.rejects(stop(), /unknown/)
  await stop()
  await stop()
  assert.deepEqual(
    log.map(row => row[1]),
    ['worker-stop', 'request-show', 'worker-stop']
  )
  assert.equal(f.get().nodes.find(n => n.id === 'esclarecer').state, 'stopping')
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM claims').get().n, 1)
})

test('modelo alternativo exige escolha autorizada e fica restrito à nova tentativa', async t => {
  const f = await fixture(t)
  const job = f.get()
  const node = job.nodes.find(n => n.id === 'esclarecer')
  f.store.atomic(() =>
    finishStep(f.store, job, node, { attempt: f.task.id, outcome: 'failed', summary: 'Provedor fora do ar' })
  )
  assert.throws(() => f.action('retry', { alternative: 12 }), /permission/)
  f.action('retry', { alternative: 0 })
  const next = f.select()
  assert.equal(next.profile.modelo, 'alternativo')
  assert.equal(next.task.provider, 'codex')
  assert.equal(next.snapshot.profiles.find(p => p.id === 'researcher').agente, 'antigravity')
  assert.equal(node.attempts[0].provider, 'antigravity')
})


async function unsentFixture(t, { disposition = 'not_sent', recoveryBlocked = false, target = 'local', folder } = {}) {
  const f = await fixture(t, folder)
  f.mutate((job, node) => {
    job.state = node.state = 'unknown'
    job.item = { number: 19, uid: 'item-a' }
    const attempt = latest(node)
    Object.assign(attempt, { phase: 'dispatch', native: true, taskId: 'task-a', workspace: '/tmp/test' })
    const snapshot = f.store.domain(job.domainId, job.domainRevision)
    const args = workerStartArgs(job, attempt, snapshot.profiles.find(row => row.id === node.profileId), snapshot)
    attempt.startRequest = { environment: 'local', args, binding: startBinding(job, node, attempt, snapshot), state: 'unknown',
      recovery: startRecoveryEvidence({ orchestrationRequestId: 'request-a', server: target,
        recovery: { orchestrationRequestId: 'request-a', disposition, recoveryBlocked,
          retryCommand: ['orca', ...args, '--environment', 'local', '--json', '--retry-request', 'request-a'] } }, args) }
    attempt.receipt = 'request-a'
  })
  const log = []
  const call = async args => {
    assert.equal(f.store.db.isTransaction, false, 'CLI must run outside Store.atomic')
    log.push(args)
    if (args[1] === 'task-list') return { runId: 'run-a', tasks: [{ id: 'task-a', status: 'ready', spec: 'Legion ' + f.task.id + ' · Researcher: esclarecer lacuna' }] }
    if (args[1] === 'request-show') return { requestId: 'request-a', state: 'absent' }
    if (args[1] === 'worker-start') return { runId: 'run-a', taskId: 'task-a', dispatchId: 'dispatch-a', state: 'ready' }
    if (args[1] === 'worker-show') return { dispatch: { id: 'dispatch-a', runId: 'run-a', taskId: 'task-a', assigneeHandle: 'terminal-a', processIncarnation: 'process-a', status: 'running' } }
    assert.fail('Unexpected command ' + args[1])
  }
  const recover = (handler = call, store = f.store) => {
    const job = store.job(f.get().domainId, f.get().id)
    return recoverAttempt(store, job, { stepId: 'esclarecer', version: job.version }, handler, {})
  }
  return { ...f, call, recover, log }
}

test('not_sent reserva uma repetição com argumentos e identidade originais, sem nova tentativa', async t => {
  const f = await unsentFixture(t)
  const before = f.get(), attempt = latest(before.nodes.find(row => row.id === 'esclarecer'))
  const recovered = await f.recover()
  const step = recovered.nodes.find(row => row.id === 'esclarecer')
  assert.equal(step.state, 'running')
  assert.equal(step.attempts.length, 1)
  assert.equal(latest(step).id, attempt.id)
  assert.equal(latest(step).startRequest.retry.requestId, 'request-a')
  assert.equal(latest(step).startRequest.state, 'accepted')
  assert.deepEqual(f.log.find(args => args[1] === 'worker-start'), [...attempt.startRequest.args, '--retry-request', 'request-a'])
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM claims').get().n, 1)
})

test('resultado desconhecido, bloqueio ou destino diferente consultam sem reenviar nem liberar reserva', async t => {
  for (const options of [{ disposition: 'in_progress' }, { disposition: 'outcome_unknown' }, { recoveryBlocked: true }, { target: 'remote' }]) {
    const f = await unsentFixture(t, options)
    await f.recover()
    assert.deepEqual(f.log.map(args => args[1]), options.target === 'remote' ? ['task-list'] : ['task-list', 'request-show'])
    const attempt = latest(f.get().nodes.find(row => row.id === 'esclarecer'))
    assert.equal(attempt.startRequest.state, 'verifying')
    assert.equal(attempt.startRequest.retry, undefined)
    assert.equal(f.store.db.prepare('SELECT count(*) n FROM claims').get().n, 1)
  }
})

test('cancelamento, revisão e argumentos alterados impedem repetição', async t => {
  for (const change of [
    (job, node) => { job.state = 'cancelling'; node.state = 'stopping' },
    job => { job.revision = 'changed-revision' },
    (_, node) => { latest(node).workspace = '/tmp/another' },
    (_, node) => { latest(node).startRequest.args.push('--on', 'remote') },
  ]) {
    const f = await unsentFixture(t)
    f.mutate(change)
    await assert.rejects(f.recover(), /revoked|changed/)
    assert.equal(f.log.some(args => args[1] === 'worker-start'), false)
    assert.equal(f.store.db.prepare('SELECT count(*) n FROM claims').get().n, 1)
  }
})

test('concorrência reserva apenas um reenvio; coordenador concorrente só consulta', async t => {
  const f = await unsentFixture(t)
  let resolveStart
  const pending = new Promise(resolve => { resolveStart = resolve })
  let started
  const sent = new Promise(resolve => { started = resolve })
  const first = f.recover(async args => {
    if (args[1] === 'worker-start') { started(); await pending }
    return f.call(args)
  })
  await sent
  await f.recover()
  resolveStart()
  // A competing read does not mutate a retry that is already verifying.
  await first
  assert.equal(f.log.filter(args => args[1] === 'worker-start').length, 1)
})

test('falha após reserva persiste limite após reabrir banco e registra uma única pendência', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'legion-retry-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const f = await unsentFixture(t, { folder })
  await assert.rejects(f.recover(async args => {
    if (args[1] === 'worker-start') { f.log.push(args); throw Error('unknown') }
    return f.call(args)
  }), /unknown/)
  const reopened = new Store(folder)
  t.after(() => reopened.close())
  await f.recover(f.call, reopened)
  await f.recover(f.call, reopened)
  const job = reopened.job(f.get().domainId, f.get().id)
  const attempt = latest(job.nodes.find(row => row.id === 'esclarecer'))
  assert.equal(attempt.startRequest.needsDecision, true)
  assert.equal(f.log.filter(args => args[1] === 'worker-start').length, 1)
  assert.equal(job.events.filter(row => row.message?.includes('decisão na conversa original')).length, 1)
})

test('recibo completed reconcilia o mesmo worker sem iniciar nem parar outro', async t => {
  const f = await unsentFixture(t, { disposition: 'outcome_unknown' })
  const job = await f.recover(async args => args[1] === 'request-show'
    ? { requestId: 'request-a', state: 'completed', method: 'orchestration.workerStart',
      receipt: { runId: 'run-a', taskId: 'task-a', dispatchId: 'dispatch-a', state: 'ready' } }
    : f.call(args))
  assert.equal(job.nodes.find(row => row.id === 'esclarecer').state, 'running')
  assert.equal(f.log.some(args => ['worker-start', 'worker-stop'].includes(args[1])), false)
})


test('revogação do perfil atual bloqueia o reenvio da tentativa fixada', async t => {
  const f = await unsentFixture(t)
  const domain = f.store.domain(f.get().domainId)
  domain.profiles.find(row => row.id === 'researcher').enabled = false
  f.store.saveDomain(domain, randomUUID())
  await assert.rejects(f.recover(), /revoked/)
  assert.equal(f.log.some(args => args[1] === 'worker-start'), false)
})

test('agentWait ausente preserva atenção como indisponível; null confirma que a espera terminou', async t => {
  const f = await unsentFixture(t)
  f.mutate((job, node) => {
    job.state = node.state = 'running'
    Object.assign(latest(node), { terminal: 'terminal-a', dispatchId: 'dispatch-a', armed: true, attention: true })
  })
  let observation
  const call = async args => {
    if (args[0] === 'bot' && args[1] === 'item') return { botId: f.get().botId }
    if (args[0] === 'bot' && args[1] === 'chats') return { chats: [{ id: 'chat-a', self: true, home: true, homeOf: 'owner' }] }
    if (args[1] === 'worker-show') return { ...(await f.call(args)), ...(observation ? { observation } : {}) }
    assert.fail('Unexpected command ' + args.join(' '))
  }
  const observe = () => observeWorker(f.store, f.get().domainId, f.get().id, { stepId: 'esclarecer', version: f.get().version }, { call })
  await observe()
  let attempt = latest(f.get().nodes.find(row => row.id === 'esclarecer'))
  assert.equal(attempt.attention, true)
  assert.equal(attempt.waitUnavailable, true)
  observation = { agentWait: { reason: 'approval' } }
  await observe()
  attempt = latest(f.get().nodes.find(row => row.id === 'esclarecer'))
  assert.equal(attempt.attention, true)
  assert.equal(attempt.waitUnavailable, undefined)
  observation = { agentWait: null }
  await observe()
  attempt = latest(f.get().nodes.find(row => row.id === 'esclarecer'))
  assert.equal(attempt.attention, undefined)
  assert.equal(attempt.waitUnavailable, undefined)
})

test('continue reconcilia o início desconhecido sem exigir comando manual nem outra Task', async t => {
  const f = await unsentFixture(t)
  const { runTurn } = await import('../plugin/turn.mjs')
  const { domainId, id } = f.get()
  const result = await runTurn(f.store, domainId, id, { call: f.call })
  assert.deepEqual(result.started, ['esclarecer'])
  assert.equal(f.log.filter(args => args[1] === 'worker-start').length, 1)
  assert.equal(f.get().nodes.find(n => n.id === 'esclarecer').attempts.length, 1)
})
