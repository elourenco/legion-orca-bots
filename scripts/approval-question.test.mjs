import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { coordinate } from '../plugin/coordinator.mjs'
import { userAction, editScope } from '../plugin/executions.mjs'
import { leadReport } from '../plugin/runtime.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { Store } from '../plugin/store.mjs'

async function fixture(t, stage = 'entrega') {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const bot = { id: 'local-bot', name: 'Orchestrator da fixture', agent: 'codex' }
  const domain = store.saveDomain(await newDomain({
    name: 'Aprovação descartável', workspace: '/tmp/legion-fixture', repos: ['api'],
  }, bot), randomUUID())
  const chatId = randomUUID()
  const item = { number: 82, uid: 'decision-fixture', owner: { botId: bot.id }, status: 'needs_you',
    chat: { id: chatId, gone: false } }
  const runId = 'run-disposable'
  const title = 'Verificar a revisão de demanda descartável'
  const calls = []
  const openings = []
  const host = { chatId, home: true, hostId: 'local', failOpen: false, run: null }
  const options = {
    call: async args => {
      calls.push(args)
      if (args[0] === 'bot' && args[1] === 'chats') {
        return { chats: [{ id: host.chatId, home: host.home, self: true, hostId: host.hostId }] }
      }
      if (args[0] === 'bot' && args[2] === 'list') return { botId: bot.id }
      if (args[0] === 'bot' && args[2] === 'show') return { item }
      if (args[1] === 'run-create') {
        host.run = { id: runId, objective: args[3], coordinator_handle: chatId }
        return { run: host.run }
      }
      if (args[1] === 'run-show') return { run: host.run }
      throw new Error('Unexpected fixture call')
    },
    openDecision: async (job, decision) => {
      openings.push({ jobId: job.id, questionId: decision.id })
      if (host.failOpen) throw new Error('unknown')
      return { opened: true }
    },
  }
  const bind = (jobId, operation, input) => coordinate(store, domain.id, jobId, operation, input, options)
  const { id } = await bind('-', 'create', { requestId: randomUUID(), demand: { title, stage, repos: ['api'], local: true } })
  await bind(id, 'bind', { number: item.number })
  const fresh = () => store.job(domain.id, id)
  leadReport(store, domain.id, id, {
    version: fresh().version, requestId: randomUUID(), stepId: 'plano', outcome: 'passed',
    summary: 'Plano conferido', documents: { spec: '# Especificação original', plan: '# Plano original' },
  })
  const perform = (operation, input) => bind(id, operation, input)
  const question = (patch = {}) => perform('decision-question', { version: fresh().version, revision: 1, ...patch })
  const intent = (binding, patch = {}) => perform('decision-intent', { ...binding,
    requestId: randomUUID(), choice: 'implement', ...patch })
  return { calls, domain, host, item, openings, store, fresh, question, intent }
}

test('pergunta de entrega oferece as opções com o vínculo atual sem expor os documentos', async t => {
  const f = await fixture(t)
  const current = f.fresh()
  const [decision] = current.decisions
  const result = await f.question()
  assert.deepEqual(result.binding, { questionId: decision.id, scope: decision.scope, version: current.version, revision: 1 })
  assert.deepEqual(result.options.map(entry => entry.label), ['Sim, implementar', 'Pedir ajustes', 'Agora não'])
  assert.match(result.delivery, /encerre o turno\. Não use AskUserQuestion/)
  assert.deepEqual(await f.question(), result)
  for (const hash of Object.values(decision.documentHashes)) assert.ok(!JSON.stringify(result).includes(hash))
  assert.deepEqual(f.fresh(), current)
})

test('planejamento sem entrega termina em leitura sem oferecer uma decisão', async t => {
  const f = await fixture(t, 'plano')
  assert.equal(f.fresh().state, 'done')
  assert.deepEqual(f.fresh().decisions, [])
  await assert.rejects(f.question(), /permission/)
  assert.deepEqual(f.openings, [])
})

test('escolhas concorrentes na mesma solicitação recuperam o recibo sem criar autorização', async t => {
  const f = await fixture(t)
  const current = f.fresh()
  const { binding } = await f.question()
  const requestId = randomUUID()
  const submissions = await Promise.all([f.intent(binding, { requestId }), f.intent(binding, { requestId })])
  assert.deepEqual(submissions.map(({ recorded, confirmation }) => ({ recorded, confirmation })), [
    { recorded: true, confirmation: 'panel' }, { recorded: true, confirmation: 'panel' },
  ])
  assert.equal(submissions.filter(entry => entry.opened).length, 1)
  assert.deepEqual(f.openings, [{ jobId: current.id, questionId: binding.questionId }])
  const receipt = f.store.flag('implementation-intent:' + current.id + ':' + binding.questionId)
  assert.equal(receipt.source, 'unverified-chat')
  assert.equal(receipt.version, current.version)
  await assert.rejects(f.intent(binding, { requestId, choice: 'defer' }), /conflict/)
  assert.deepEqual(f.fresh(), current)
  assert.equal(f.calls.some(args => args[1] === 'task-create' || args[1] === 'worker-start'), false)
})

test('ajustes e adiamento ficam como intenções; pular e texto ambíguo não criam decisão', async t => {
  const f = await fixture(t)
  const current = f.fresh()
  const { binding } = await f.question()
  for (const choice of [undefined, '', 'skip', 'expired', 'fechar', 'sim, talvez', 'aprovado']) {
    await assert.rejects(f.intent(binding, { choice }), /setup/)
  }
  const key = 'implementation-intent:' + current.id + ':' + binding.questionId
  assert.equal(f.store.flag(key), undefined)
  assert.equal((await f.intent(binding, { choice: 'changes', note: 'Manter a consulta sob leitura.' })).confirmation, 'none')
  assert.equal(f.store.flag(key).note, 'Manter a consulta sob leitura.')
  assert.equal((await f.intent(binding, { choice: 'defer' })).confirmation, 'none')
  assert.equal(f.store.flag(key).choice, 'defer')
  assert.deepEqual(f.openings, [])
  assert.deepEqual(f.fresh(), current)
})

test('a intenção exige a pergunta, o escopo e a versão exatos no Home local da demanda', async t => {
  const f = await fixture(t)
  const current = f.fresh()
  const { binding } = await f.question()
  await assert.rejects(f.question({ revision: 2 }), /changed/)
  for (const patch of [{ version: binding.version - 1 }, { scope: randomUUID() }, { questionId: randomUUID() }]) {
    await assert.rejects(f.intent(binding, patch), /changed/)
  }
  for (const patch of [{ source: 'panel' }, { verified: true }, { confirmed: true }, { role: 'user' }]) {
    await assert.rejects(f.intent(binding, patch), /setup/)
  }
  f.host.home = false
  await assert.rejects(f.intent(binding), /binding/)
  f.host.home = true
  f.host.chatId = randomUUID()
  await assert.rejects(f.intent(binding), /binding/)
  f.host.chatId = current.chatId
  f.host.hostId = 'remote'
  await assert.rejects(f.intent(binding), /binding/)
  f.host.hostId = 'local'
  f.item.uid = 'other-item'
  await assert.rejects(f.intent(binding), /binding/)
  f.item.uid = current.item.uid
  f.host.run.id = 'other-run'
  await assert.rejects(f.intent(binding), /binding/)
  assert.deepEqual(f.openings, [])
  assert.deepEqual(f.fresh(), current)
})

test('resposta incerta do painel mantém a intenção recuperável sem reabrir automaticamente', async t => {
  const f = await fixture(t)
  const current = f.fresh()
  const { binding } = await f.question()
  const requestId = randomUUID()
  f.host.failOpen = true
  const before = await f.intent(binding, { requestId })
  assert.deepEqual(before, { recorded: true, confirmation: 'panel', opened: false, choice: 'implement', questionId: binding.questionId })
  f.host.failOpen = false
  assert.deepEqual(await f.intent(binding, { requestId }), before)
  assert.equal(f.openings.length, 1)
  assert.deepEqual(f.fresh(), current)
})

test('uma mudança concorrente da versão encerra o vínculo da pergunta antiga', async t => {
  const f = await fixture(t)
  const { binding } = await f.question()
  const updated = f.fresh()
  f.store.atomic(() => {
    updated.state = 'paused'
    f.store.put(updated)
  })
  await assert.rejects(f.intent(binding), /changed/)
  await assert.rejects(f.question(), /permission/)
  assert.equal(f.store.flag('implementation-intent:' + updated.id + ':' + binding.questionId), undefined)
  assert.deepEqual(f.fresh(), updated)
  assert.deepEqual(f.openings, [])
})

test('a aprovação recusa mudança de geração, rota, alvos, hashes e plano legado sem par', async t => {
  const f = await fixture(t)
  const job = f.fresh(), d = job.decisions.at(-1)
  const approval = {type:'approve',source:'panel',confirmed:true,domainId:job.domainId,jobId:job.id,
    decisionId:d.id,scope:d.scope,stepId:d.stepId,requestId:randomUUID()}
  for (const mutate of [
    j=>{j.start.id=randomUUID()}, j=>{j.chatId=randomUUID()}, j=>{j.routeVersion++},
    j=>{j.repositoryBindings=[{alias:'outro'}]}, j=>{j.decisions.at(-1).documentHashes.spec='x'},
    j=>{j.request.stage='plano'}, j=>{delete j.documents; delete j.versionedPlanning},
    j=>{j.decisions.at(-1).plan[0].summary='alterado'},
  ]) {
    const copy = structuredClone(job)
    mutate(copy)
    f.store.atomic(()=>f.store.put(copy))
    assert.throws(()=>userAction(f.store,{...approval,version:copy.version}),/binding|changed|permission/)
    assert.equal(f.fresh().approval,undefined)
  }
})

test('aprovação do plano não consome proposta, e troca de tentativa, checkout, bytes ou pré-imagem muda o escopo', async t => {
  const f = await fixture(t)
  const job = f.fresh(), d = job.decisions.at(-1)
  const action = {domainId:job.domainId,jobId:job.id,type:'approve',source:'panel',confirmed:true,
    stepId:d.stepId,decisionId:d.id,version:job.version,scope:d.scope,requestId:randomUUID()}
  userAction(f.store,action)
  const live = f.fresh()
  const step = live.nodes.find(n=>n.access==='write')
  const task = {id:randomUUID(),repo:'api',workspace:'/tmp/checkout',state:'running'}
  const edit = {path:'app.ts',content:'novo',beforeHash:'a'.repeat(64)}
  const scope = editScope(live,task,[edit])
  assert.notEqual(scope,live.approval)
  for (const patch of [{id:randomUUID()},{workspace:'/tmp/other'},{repo:'other'}])
    assert.notEqual(editScope(live,{...task,...patch},[edit]),scope)
  for (const patch of [{beforeHash:null},{content:'outro'},{path:'b.ts'}])
    assert.notEqual(editScope(live,task,[{...edit,...patch}]),scope)
  step.state = 'running'
  step.attempts.push(task)
  const proposal = {id:randomUUID(),stepId:step.id,type:'edits',attemptId:task.id,
    scope,parentScope:live.approval,state:'open'}
  live.decisions.push(proposal)
  f.store.atomic(()=>f.store.put(live))
  const confirm = {...action,version:live.version,stepId:step.id,decisionId:proposal.id,requestId:randomUUID()}
  assert.throws(()=>userAction(f.store,confirm),/conflict/)
  assert.equal(f.fresh().decisions.at(-1).state,'open')
  userAction(f.store,{...confirm,scope})
  assert.equal(f.fresh().decisions.at(-1).state,'approved')
  assert.equal(f.fresh().approval,d.scope)
})
