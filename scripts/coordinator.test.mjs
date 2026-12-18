import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { coordinate } from '../plugin/coordinator.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { createExecution, userAction } from '../plugin/executions.mjs'
import { Store } from '../plugin/store.mjs'

const sha = '0a'.repeat(20)
const altSha = '1b'.repeat(20)
const option = (args, key) => args[args.indexOf(key) + 1]
const task = (job, id) => job.nodes.find(step => step.id === id)
const attempt = (job, id) => task(job, id).attempts.at(-1)
const demand = patch => ({ title: 'Processar eventos', stage: 'entrega', repos: ['api'], ...patch })

async function fixture(t, configure) {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const base = await newDomain({ name: 'Legion Teste', workspace: '/tmp/legion-fixtures', repos: ['api'] },
    { id: 'lead-fixture', name: 'Orchestrator de Teste', agent: 'claude' })
  configure?.(base)
  const domain = store.saveDomain(base, randomUUID())
  const host = {
    chatId: 'chat-fixture', home: true, botId: domain.botId, calls: [], preparations: [], armed: [], cleaned: [],
    dispatches: [], reports: new Map(), runs: new Map(), failStart: false, failRun: false, failSend: false, revision: sha,
  }
  const typed = prefix => prefix + '-' + host.calls.length
  const item = () => ({
    number: 41, uid: 'item-fixture', owner: { botId: host.botId }, status: 'in_progress',
    chat: { id: 'chat:' + host.chatId, gone: false },
  })
  const call = async args => {
    host.calls.push(args)
    switch (args.slice(0, 3).join(' ')) {
      case 'bot item list': return { botId: host.botId, items: [item()] }
      case 'bot item show': return { item: item() }
      case 'orchestration run-create --objective': {
        const run = { id: typed('run'), objective: option(args, '--objective') }
        host.runs.set(run.id, run)
        if (host.failRun) throw Object.assign(new Error('unknown'), { requestId: 'run-receipt' })
        return { run }
      }
      case 'orchestration run-show --id': return { run: host.runs.get(option(args, '--id')) }
      case 'orchestration task-create --run': return { task: { id: typed('task') } }
      case 'terminal create --worktree': return { terminal: { handle: typed('terminal') } }
      case 'orchestration worker-start --run': {
        const id = typed('dispatch')
        const taskId = option(args, '--task')
        const runId = option(args, '--run')
        const terminal = option(args, '--terminal')
        host.dispatches.push({ id, taskId, runId, terminal, status: 'working' })
        if (host.failStart) throw Object.assign(new Error('unknown'), { requestId: 'worker-receipt' })
        return { dispatchId: id, taskId, runId, state: 'ready' }
      }
      case 'orchestration worker-show --dispatch': {
        const dispatch = host.dispatches.find(entry => entry.id === option(args, '--dispatch'))
        if (!dispatch) throw new Error('unknown')
        return { dispatch, worker: { agentTerminalHandle: dispatch.terminal } }
      }
      case 'orchestration worker-stop --dispatch': return { state: 'stopped' }
      case 'orchestration send --run':
        if (host.failSend) throw new Error('unknown')
        return { accepted: true }
    }
    if (args.join(' ') === 'bot chats') {
      return { chats: [{ id: 'chat:' + host.chatId, self: true, closed: false, home: host.home, homeOf: 'owner' }] }
    }
    throw new Error('Fake Orca recebeu comando inesperado: ' + args.join(' '))
  }
  const options = {
    call,
    revisions: {
      capture: async workspace => ({workspace,common:'fixture',head:host.revision,fingerprint:host.revision}),
      verify: async expected => { assert.equal(expected.fingerprint,host.revision) },
    },
    resolve: async (profile, repo, workspace) => workspace ?? '/tmp/legion-fixtures/' + repo,
    prepare: async specification => {
      host.preparations.push(specification)
      const contextDir = '/tmp/legion-fixture-' + host.preparations.length
      return {
        contextDir, command: 'fixture-only',
        arm: async receipt => { host.armed.push({ ...receipt, contextDir }) },
        cleanup: async () => { host.cleaned.push(contextDir) },
      }
    },
    readResult: async contextDir => host.reports.get(contextDir),
    cleanup: async contextDir => { host.cleaned.push(contextDir) },
  }
  const perform = (id, operation, input) => coordinate(store, domain.id, id, operation, input, options)
  const fresh = id => store.job(domain.id, id)
  const create = (patch = {}) => perform('-', 'create', { demand: demand(patch), requestId: randomUUID() })
  const begin = async (patch = {}) => {
    const { id } = await create(patch)
    await perform(id, 'bind', { number: item().number })
    return id
  }
  const start = (id, stepId) => perform(id, 'start', { stepId, version: fresh(id).version, workspace: '/tmp/worker-api' })
  const identify = (id, stepId, status) => {
    const row = attempt(fresh(id), stepId)
    const dispatch = host.dispatches.find(value => value.id === row.dispatchId || value.taskId === row.taskId)
    dispatch.status = status
    return { row, dispatch }
  }
  const observe = async (id, stepId, patch = {}) => {
    const { row, dispatch } = identify(id, stepId, patch.status ?? 'completed')
    host.reports.set(row.contextDir, {
      taskId: dispatch.taskId, dispatchId: dispatch.id, summary: 'Evidência verificada',
      usage: { inputTokens: 8, outputTokens: 1, toolCalls: 0 }, ...patch.report,
    })
    return perform(id, 'observe', {
      stepId, version: fresh(id).version, dispatchId: dispatch.id,
      outcome: 'passed', ...patch.input,
    })
  }
  const complete = async (id, stepId, patch = {}) => {
    await start(id, stepId)
    return observe(id, stepId, patch)
  }
  const report = (id, stepId, patch = {}) => perform(id, 'report', {
    stepId, version: fresh(id).version, requestId: randomUUID(), outcome: 'passed', summary: 'Conferido', ...patch,
  })
  const action = (id, type, patch = {}) => userAction(store, {
    type, source: 'panel', jobId: id, domainId: domain.id, version: fresh(id).version,
    requestId: randomUUID(), confirmed: true, ...patch,
  })
  const approve = (id, patch = {}) => {
    const decision = fresh(id).decisions.at(-1)
    return action(id, 'approve', { stepId: decision.stepId, decisionId: decision.id, scope: decision.scope, ...patch })
  }
  const throughFreeze = async (id, target = sha) => {
    host.revision=target
    await complete(id, 'implementar')
    await complete(id, 'impacto-docs')
    await complete(id, 'fixar-revisao', { input: { targets: { api: target } } })
  }
  return { store, domain, host, options, perform, fresh, create, begin, start, observe, complete, report, action, approve, throughFreeze }
}

test('consulta trivial fica com o Lead e investigação usa somente um Researcher em leitura', async t => {
  // Cada execução possui seu próprio item e Run na fonte Orca.
  const trivial = await fixture(t)
  const consulta = await trivial.begin({ stage: 'consulta' })
  await trivial.report(consulta, 'responder', { summary: 'Conclusão consultiva' })
  assert.equal(trivial.fresh(consulta).state, 'done')
  assert.equal(trivial.host.preparations.length, 0)
  const investigation = await fixture(t)
  const lacuna = await investigation.begin({ gap: true })
  await investigation.complete(lacuna, 'esclarecer')
  assert.equal(investigation.fresh(lacuna).state, 'done')
  assert.equal(investigation.fresh(lacuna).reclassify, true)
  assert.equal(investigation.host.preparations[0].profile.id, 'researcher')
  assert.equal(investigation.host.preparations[0].profile.permissions.write, false)
  assert.equal(investigation.host.preparations.length, 1)
})

test('entrega aguarda decisão humana, encerra com QA e Reviewer independentes e verifica CI da mesma revisão', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await assert.rejects(f.start(id, 'implementar'), /conflict/)
  await f.report(id, 'plano')
  assert.equal(f.fresh(id).state, 'decision')
  assert.throws(() => f.approve(id, { source: 'chat' }), /permission/)
  f.approve(id)
  await f.throughFreeze(id)
  const base = f.fresh(id)
  assert.equal(base.targets.api, sha)
  assert.ok(base.revision)
  assert.equal(task(base, 'aceite').state, 'ready')
  assert.equal(task(base, 'revisao').state, 'ready')
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  assert.equal(task(f.fresh(id), 'aceite').state, 'running')
  assert.equal(task(f.fresh(id), 'revisao').state, 'running')
  assert.notEqual(attempt(f.fresh(id), 'aceite').dispatchId, attempt(f.fresh(id), 'revisao').dispatchId)
  await assert.rejects(f.observe(id, 'revisao', { input: { revision: altSha } }), /changed/)
  await f.observe(id, 'aceite', { input: { revision: base.revision } })
  assert.equal(task(f.fresh(id), 'verificar').state, 'pending')
  await f.observe(id, 'revisao', { input: { revision: base.revision } })
  await assert.rejects(f.report(id, 'verificar', { revision: base.revision, ci: false, documentation: true }), /changed/)
  assert.equal(task(f.fresh(id), 'verificar').attempts.length, 0)
  await f.report(id, 'verificar', { revision: base.revision, ci: true, documentation: true })
  const finished = f.fresh(id)
  assert.equal(finished.state, 'done')
  assert.equal(task(finished, 'aceite').result.revision, finished.revision)
  assert.equal(task(finished, 'revisao').result.revision, finished.revision)
  assert.equal(f.host.armed.length, 5)
  assert.equal(f.host.cleaned.length, 5)
})

test('parecer negativo só permite correção após o par estabilizar e invalida a revisão e os pareceres afetados', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.throughFreeze(id)
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  const previous = f.fresh(id).revision
  await f.observe(id, 'revisao', { input: { outcome: 'rejected', revision: previous } })
  assert.equal(f.fresh(id).state, 'blocked')
  assert.throws(() => f.action(id, 'retry', { stepId: 'revisao' }), /busy/)
  await f.observe(id, 'aceite', { input: { revision: previous } })
  f.action(id, 'retry', { stepId: 'revisao' })
  const invalidated = f.fresh(id)
  assert.equal(invalidated.revision, '')
  assert.equal(task(invalidated, 'aceite').result, undefined)
  assert.equal(task(invalidated, 'revisao').result, undefined)
  assert.equal(task(invalidated, 'implementar').state, 'ready')
  assert.ok(invalidated.approval)
  await f.throughFreeze(id, altSha)
  const corrected = f.fresh(id)
  assert.notEqual(corrected.revision, previous)
  assert.equal(task(corrected, 'aceite').state, 'ready')
  assert.equal(task(corrected, 'verificar').state, 'pending')
})

test('timeout de Run exige conciliar recibo, e timeout de dispatch conserva a reserva até cancelamento comprovado', async t => {
  const f = await fixture(t)
  const { id } = await f.create({ gap: true })
  f.host.failRun = true
  await assert.rejects(f.perform(id, 'bind', { number: 41 }), /unknown/)
  assert.equal(f.fresh(id).state, 'unknown')
  assert.equal(f.fresh(id).start.receipt, 'run-receipt')
  await assert.rejects(f.perform(id, 'bind', { number: 41 }), /conflict/)
  const [runId] = f.host.runs.keys()
  await f.perform(id, 'recover', { runId })
  assert.equal(f.fresh(id).runId, runId)
  assert.equal(f.host.runs.size, 1)
  f.host.failStart = true
  await assert.rejects(f.start(id, 'esclarecer'), /unknown/)
  assert.equal(task(f.fresh(id), 'esclarecer').state, 'unknown')
  assert.equal(attempt(f.fresh(id), 'esclarecer').receipt, 'worker-receipt')
  assert.equal(f.host.armed.length, 0)
  assert.equal(f.host.cleaned.length, 0)
  await assert.rejects(f.start(id, 'esclarecer'), /conflict/)
  f.action(id, 'cancel')
  assert.equal(f.fresh(id).state, 'cancelling')
  await f.observe(id, 'esclarecer', { status: 'working' })
  await f.observe(id, 'esclarecer', { status: 'working' })
  assert.equal(f.host.calls.filter(args => args[1] === 'worker-stop').length, 1)
  assert.equal(f.fresh(id).state, 'cancelling')
  await f.observe(id, 'esclarecer', { status: 'completed' })
  assert.equal(f.fresh(id).state, 'cancelled')
  assert.equal(task(f.fresh(id), 'esclarecer').state, 'cancelled')
  assert.equal(f.host.cleaned.length, 1)
})

test('cartão de execução exige o chat confirmado e entrega só projeção da consulta', async t => {
  const f = await fixture(t)
  const { id } = await f.create({ stage: 'consulta', description: 'descrição particular' })
  const snapshot = await f.perform(id, 'card')
  assert.equal(snapshot.execution.id, id)
  assert.equal(snapshot.execution.state, 'queued')
  assert.doesNotMatch(JSON.stringify(snapshot), /chat-fixture|lead-fixture|descrição particular|tmp/)
  f.host.home = false
  f.host.chatId = 'outro-chat'
  await assert.rejects(f.perform(id, 'show'), /binding/)
  await assert.rejects(f.perform(id, 'card'), /binding/)
  assert.deepEqual(await f.perform('-', 'queue'), [])
  const panel = createExecution(f.store, {
    domainId: f.domain.id, domainRevision: f.domain.revision, requestId: randomUUID(),
    source: 'panel', demand: demand({ stage: 'consulta' }),
  })
  await assert.rejects(f.perform(panel.id, 'card'), /binding/)
  f.host.home = true
  await assert.rejects(f.perform(panel.id, 'card'), /binding/)
  f.host.chatId = 'chat-fixture'
  f.host.botId = 'outro-lead'
  await assert.rejects(f.perform(id, 'card'), /binding/)
})

test('perguntas entre especialistas respeitam concessão e limite; envio incerto não repete mensagem', async t => {
  const f = await fixture(t, domain => {
    domain.profiles.find(profile => profile.id === 'qa-engineer').communication = ['reviewer']
  })
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.throughFreeze(id)
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  const ask = (fromStep, stepId) => f.perform(id, 'ask', {
    fromStep, stepId, version: f.fresh(id).version, requestId: randomUUID(), note: 'Confirme o caso limítrofe.',
  })
  await assert.rejects(ask('revisao', 'aceite'), /permission/)
  const { messageId } = await ask('aceite', 'revisao')
  const queued = f.fresh(id).messages[0]
  assert.equal(queued.from, attempt(f.fresh(id), 'aceite').dispatchId)
  assert.equal(queued.to, attempt(f.fresh(id), 'revisao').dispatchId)
  assert.equal(queued.revision, f.fresh(id).revision)
  f.host.failSend = true
  await assert.rejects(f.perform(id, 'guide', { messageId }), /unknown/)
  assert.equal(f.fresh(id).messages[0].state, 'unknown')
  await assert.rejects(f.perform(id, 'guide', { messageId }), /conflict/)
  assert.equal(f.host.calls.filter(args => args[1] === 'send').length, 1)
  const accepted = await ask('aceite', 'revisao')
  await assert.rejects(ask('aceite', 'revisao'), /limit/)
  f.host.failSend = false
  await f.perform(id, 'guide', accepted)
  assert.equal(f.fresh(id).messages[1].state, 'sent')
})

test('revogar comunicação da origem invalida pergunta já enfileirada', async t => {
  const f=await fixture(t,d=>{d.profiles.find(p=>p.id==='qa-engineer').communication=['reviewer']})
  const id=await f.begin({local:true})
  await f.report(id,'plano'); f.approve(id); await f.throughFreeze(id)
  await f.start(id,'aceite'); await f.start(id,'revisao')
  const message=await f.perform(id,'ask',{fromStep:'aceite',stepId:'revisao',version:f.fresh(id).version,
    requestId:randomUUID(),note:'Confira o contrato.'})
  const domain=f.store.domain(f.domain.id)
  domain.profiles.find(p=>p.id==='qa-engineer').communication=[]
  f.store.saveDomain(domain,randomUUID())
  await assert.rejects(f.perform(id,'guide',message),/revoked/)
  assert.equal(f.host.calls.filter(args=>args[1]==='send').length,0)
})

test('parecer usa checkout fixado e mudança posterior impede aceitar seu resultado',async t=>{
  const f=await fixture(t)
  const id=await f.begin({local:true})
  await f.report(id,'plano'); f.approve(id); await f.throughFreeze(id)
  await assert.rejects(f.perform(id,'start',{stepId:'revisao',version:f.fresh(id).version,workspace:'/tmp/outro-checkout'}),/changed/)
  await f.perform(id,'start',{stepId:'revisao',version:f.fresh(id).version})
  assert.equal(attempt(f.fresh(id),'revisao').workspace,'/tmp/worker-api')
  f.host.revision=altSha
  await assert.rejects(f.observe(id,'revisao',{input:{revision:f.fresh(id).revision}}))
  assert.equal(task(f.fresh(id),'revisao').state,'running')
  f.host.revision=sha
  await f.observe(id,'revisao',{input:{revision:f.fresh(id).revision}})
  assert.equal(task(f.fresh(id),'revisao').state,'done')
})
